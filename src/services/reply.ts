import { describeAiError } from "./errors.js";
import { eventBus, sessionRef, type ReplyInfo } from "./events.js";
import { frameIntroduction, intentOf } from "./interview.js";
import { Conversation } from "./conversation.js";
import { questionData } from "./screen-prompt.js";
import { askDesktop } from "./cloud.js";

let nextId = 0;
let conversation: Conversation | undefined;

// The private desktop has a local prompt builder. Keep the existing relay
// wire format and never send local exchanges to a different account.
export function setLocalConversation(enabled: boolean) {
  if (enabled !== !!conversation) conversation = enabled ? new Conversation() : undefined;
}

export function clearConversation() {
  conversation?.reset();
}

export async function answerInterview(source: "speech" | "typed", text: string, refs: { cv: string; notes: string },
  startedAt: number) {
  const turn = conversation?.begin(text, refs);
  const data = turn?.data ?? questionData(text, refs);
  const answer = await streamReply(text, onModel => askDesktop(data, onModel), {
    source, question: text, startedAt, cvIncluded: !!data.cv, notes: data.notes,
    priorTurns: data.thread?.recent.length ?? 0,
  });
  turn?.finish(answer ?? "");
}

// Audio, keyboard and screen requests can overlap. Keep each stream in its own
// reply, and ignore results from the previous session even during setup.
export async function streamReply(question: string, generate: (onModel: (model: string, route?: string) => void) => AsyncGenerator<string>, info?: ReplyInfo) {
  const session = sessionRef.id;
  const id = ++nextId;
  if (info) eventBus.emit("reply-start", id, info);
  eventBus.emit("message", { type: "question", content: question, id });
  try {
    const generated = generate((model, route) => {
      if (info && session === sessionRef.id) eventBus.emit("reply-model", id, model, route);
    });
    const stream = info?.notes && info.source !== "screen" && intentOf(info.question) === "introduction"
      ? frameIntroduction(generated, info.notes) : generated;
    let draft = "";
    for await (const content of stream) {
      if (session !== sessionRef.id) return;
      if (info && info.source !== "screen" && draft.length < 800) draft += content.slice(0, 800 - draft.length);
      eventBus.emit("message", { type: "ai-chunk", id, content });
    }
    return draft;
  } catch (err) {
    if (session === sessionRef.id) {
      eventBus.emit("message", { type: "error", id, content: describeAiError(err) });
    }
  } finally {
    if (session === sessionRef.id) eventBus.emit("message", { type: "ai-done", id });
  }
}
