import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ReplyInfo } from "../src/services/events.js";
import type { BusMessage, HistoryItem, ReplySpeed, SavedReply, SavedSession } from "./shared.js";
import { median } from "./review.js";

const lifetime = 30 * 24 * 60 * 60 * 1000;
const validId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

interface Protection {
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
}

// Defense in depth for secrets accidentally pasted into a question or echoed by a model.
function redact(text: string): string {
  return text.replace(/\b(?:sk-|sky_|AIza|Bearer\s+)[\w.-]{10,}/gi, "[redacted]")
    .replace(/data:image\/[\w+.-]+;base64,[\w+/=]+/gi, "[image omitted]");
}

function diagnostic(message: string): string {
  if (message.startsWith("Transcription failed")) return "Local speech transcription failed.";
  return redact(message).slice(0, 300);
}

function summarize(session: SavedSession, current: boolean): HistoryItem {
  const title = session.replies.find(r => r.question)?.question || session.notes.at(-1) ||
    session.transcript[0]?.text || (session.replies.length ? "Screenshot" : "Session issue");
  return {
    id: session.id, startedAt: session.startedAt, updatedAt: session.updatedAt, current,
    title: title.replace(/\s+/g, " ").slice(0, 140),
    count: session.replies.length,
    issues: session.errors.length + session.replies.filter(r => r.state === "failed" || r.state === "interrupted").length,
    firstMs: median(session.replies, "firstMs"),
  };
}

// Saved logs are never read back into prompts. Live follow-ups use a separate
// in-memory buffer. Only its count is recorded here alongside the usual reply.
export class SessionHistory {
  private current?: SavedSession;
  private pending = new Map<number, SavedReply>();
  private writeTimer?: NodeJS.Timeout;
  private dirty = false;
  private warning = "";
  private autoDelete = false;
  private cleaning?: Promise<void>;
  private cache = new Map<string, HistoryItem>();
  private model = "";
  private speed: ReplySpeed = "balanced";

  constructor(
    private readonly dir: string,
    private readonly protection: Protection | null,
    private readonly now = Date.now,
  ) {
    if (!protection) this.warning = "History is unavailable because Windows protection is off.";
  }

  configure(model: string, speed: ReplySpeed, autoDelete: boolean) {
    this.model = model || "Saykite Cloud";
    this.speed = speed;
    this.autoDelete = autoDelete === true;
    if (this.autoDelete) void this.clean();
  }

  private touch(): SavedSession {
    const at = this.now();
    this.current ??= {
      id: randomUUID(), startedAt: at, updatedAt: at, notes: [], replies: [], transcript: [], errors: [],
    };
    this.current.updatedAt = at;
    this.dirty = true;
    // Batch streaming tokens. Never write synchronously on the first token path.
    this.schedule(1500);
    return this.current;
  }

  private schedule(delay: number) {
    if (this.writeTimer && delay > 0) return;
    clearTimeout(this.writeTimer);
    this.writeTimer = setTimeout(() => this.flush(), delay).unref();
  }

  setContext(text: string) {
    if (!this.protection || (!text && !this.current)) return;
    const session = this.touch();
    const value = redact(text);
    if (session.notes.at(-1) !== value) session.notes.push(value);
    this.schedule(0);
  }

  begin(id: number, info: ReplyInfo) {
    if (!this.protection) return;
    const session = this.touch();
    const notes = redact(info.notes);
    let noteIndex = notes ? session.notes.lastIndexOf(notes) : -1;
    if (notes && noteIndex < 0) noteIndex = session.notes.push(notes) - 1;
    session.startedAt = Math.min(session.startedAt, info.startedAt);
    const reply: SavedReply = {
      source: info.source, question: redact(info.question), cvIncluded: info.cvIncluded,
      noteIndex: noteIndex < 0 ? null : noteIndex, model: this.model, speed: this.speed,
      ...(info.priorTurns ? { priorTurns: info.priorTurns } : {}),
      startedAt: info.startedAt, preparationMs: Math.max(0, session.updatedAt - info.startedAt),
      firstMs: null, totalMs: null, state: "pending", answer: "", error: "",
    };
    session.replies.push(reply);
    this.pending.set(id, reply);
  }

  setReplyModel(id: number, model: string, route?: string) {
    const reply = this.pending.get(id);
    if (!reply) return;
    reply.model = model;
    if (route) reply.route = route;
  }

  screenFailure(question: string, startedAt: number, content: string) {
    // Capture failed before a provider stream (whose IDs begin at 1) could start.
    this.begin(0, { source: "screen", question, startedAt, cvIncluded: false, notes: "" });
    this.record({ type: "error", id: 0, content });
  }

  record(message: BusMessage) {
    if (!this.protection) return;
    if (message.type === "transcript" || (message.type === "error" && message.id === undefined)) {
      const session = this.touch();
      if (message.type === "transcript") {
        session.transcript.push({ at: session.updatedAt, text: redact(message.content) });
      } else {
        session.errors.push({ at: session.updatedAt, text: diagnostic(message.content) });
      }
      return;
    }
    if (message.type !== "ai-chunk" && message.type !== "ai-done" && message.type !== "error") return;
    const reply = this.pending.get(message.id!);
    if (!reply) return;
    const elapsed = Math.max(0, this.touch().updatedAt - reply.startedAt);
    if (message.type === "ai-chunk") {
      if (message.content.trim()) reply.firstMs ??= elapsed;
      reply.answer += message.content;
      return;
    }
    if (message.type === "error") reply.error = diagnostic(message.content);
    else if (!reply.answer.trim()) reply.error = "No answer received.";
    reply.totalMs = elapsed;
    reply.answer = redact(reply.answer);
    reply.state = reply.error ? "failed" : "complete";
    this.pending.delete(message.id!);
    this.schedule(0);
  }

  finish() {
    for (const reply of this.pending.values()) {
      reply.state = "interrupted";
      reply.totalMs = Math.max(0, this.touch().updatedAt - reply.startedAt);
      reply.answer = redact(reply.answer);
    }
    this.pending.clear();
    this.flush();
    this.current = undefined;
  }

  private file(id: string) {
    if (typeof id !== "string" || !validId.test(id)) throw new Error("Invalid session.");
    return path.join(this.dir, id + ".sklog");
  }

  private flush() {
    clearTimeout(this.writeTimer);
    this.writeTimer = undefined;
    if (!this.current || !this.protection || !this.dirty) return;
    const file = this.file(this.current.id);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const data = JSON.stringify(this.current, (key, value) => key === "answer" ? redact(value) : value);
      fs.writeFileSync(file + ".tmp", this.protection.encryptString(data), { flag: "wx", mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
      this.dirty = false;
    } catch {
      try { fs.unlinkSync(file + ".tmp"); } catch { /* No partial file to remove. */ }
      this.warning = "Some history could not be saved. Check disk space and Windows protection.";
    }
  }

  private async read(id: string): Promise<SavedSession> {
    if (!this.protection) throw new Error("Windows protection unavailable.");
    if (this.current?.id === id) {
      const session = this.current;
      return { ...session, replies: session.replies.map(r =>
        r.state === "pending" ? { ...r, answer: redact(r.answer) } : r) };
    }
    const file = this.file(id);
    if (!(await fs.promises.lstat(file)).isFile()) throw new Error("Session unavailable.");
    const bytes = await fs.promises.readFile(file);
    const session: SavedSession = JSON.parse(this.protection.decryptString(bytes));
    if (session.id !== id || !Number.isFinite(session.updatedAt)) throw new Error("Invalid session.");
    // A previous process may have been killed while it was streaming.
    for (const reply of session.replies) if (reply.state === "pending") reply.state = "interrupted";
    return session;
  }

  async get(id: string) {
    try { return await this.read(id); }
    catch { throw new Error("Could not open this session."); }
  }

  async remove(id: string) {
    if (this.current?.id === id) throw new Error("Start a new session before deleting this one.");
    const file = this.file(id);
    try {
      await fs.promises.rm(file + ".tmp", { force: true });
      await fs.promises.unlink(file);
      this.cache.delete(id);
    } catch { throw new Error("Could not delete this session."); }
  }

  private async past() {
    const items: HistoryItem[] = [];
    if (!this.protection || !fs.existsSync(this.dir)) return items;
    try {
      const files = await fs.promises.readdir(this.dir, { withFileTypes: true });
      for (const file of files) {
        if (!file.isFile() || !file.name.endsWith(".sklog")) continue;
        const id = file.name.slice(0, -6);
        if (!validId.test(id) || id === this.current?.id) continue;
        try {
          const item = this.cache.get(id) ?? summarize(await this.read(id), false);
          this.cache.set(id, item);
          items.push(item);
        } catch {
          this.warning = "One or more local sessions could not be opened.";
        }
      }
    } catch { this.warning = "Could not read the history folder."; }
    return items;
  }

  async list() {
    await this.cleaning;
    const items = await this.past();
    items.sort((a, b) => b.updatedAt - a.updatedAt);
    if (this.current) items.unshift(summarize(this.current, true));
    return { items, warning: this.warning, autoDelete: this.autoDelete };
  }

  clean() {
    if (!this.cleaning) this.cleaning = this.prune().finally(() => { this.cleaning = undefined; });
    return this.cleaning;
  }

  private async prune() {
    if (!this.autoDelete) return;
    for (const item of await this.past()) {
      if (!this.autoDelete) return;
      if (item.updatedAt <= this.now() - lifetime) {
        try { await this.remove(item.id); }
        catch { this.warning = "A session scheduled for deletion could not be removed."; }
      }
    }
  }
}
