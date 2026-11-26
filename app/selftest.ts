// Scripted checks, switched on only by environment variables. Without them this
// file does nothing. Used to test the built app without a person at the keyboard.
//
//   FREELYMOD_TEST_OUT      folder for events.jsonl, summary.json and window images
//   FREELYMOD_INJECT_WAV    16 kHz mono 16-bit WAV pushed through the speech pipeline
//   FREELYMOD_TEST_ASK      a question sent to the AI provider
//   FREELYMOD_TEST_SHOT     "1" to run the screenshot-and-answer path
//   FREELYMOD_TEST_SAVE     "1" to save settings with a made-up key first (never use with real settings)
//   FREELYMOD_TEST_ANSWER   "1" to show a made-up answer in the overlay
//   FREELYMOD_TEST_FORM     "1" to fill in and submit the Settings page with a made-up key
//   FREELYMOD_TEST_NEW      seconds after start at which to start a new session
//   FREELYMOD_TEST_SECONDS  how long to run before writing results and quitting
import { loadCvContext } from "../src/services/cv.js";
import type { BrowserWindow } from "electron";
import type { SettingsInput } from "./shared.js";
import fs from "node:fs";
import path from "node:path";
import { pushPcm } from "../src/services/audio-capture.js";
import { eventBus } from "../src/services/events.js";

interface Context {
  windows(): Record<string, BrowserWindow | null>;
  ask(question: string): Promise<void>;
  screenshotAndAsk(question: string): Promise<void>;
  captureScreenTo(filename: string): Promise<void>;
  saveSettings(input: SettingsInput): Promise<unknown>;
  openSettings(): void;
  newSession(): Promise<void>;
  shortcuts: Record<string, boolean>;
  stats: { pcmBytes: number; levelMax: number };
  status(): unknown;
  quit(): void;
}

function readPcm(file: string): Buffer {
  const wav = fs.readFileSync(file);
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      const channels = wav.readUInt16LE(offset + 10);
      const rate = wav.readUInt32LE(offset + 12);
      const bits = wav.readUInt16LE(offset + 22);
      if (channels !== 1 || rate !== 16000 || bits !== 16) {
        throw new Error(`test WAV must be 16 kHz mono 16-bit, got ${rate} Hz ${channels} ch ${bits} bit`);
      }
    }
    if (id === "data") return wav.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  throw new Error("no data chunk in test WAV");
}

export function runSelfTest(ctx: Context): void {
  const outDir = process.env.FREELYMOD_TEST_OUT;
  if (!outDir) return;
  fs.mkdirSync(outDir, { recursive: true });
  const log = path.join(outDir, "events.jsonl");
  fs.writeFileSync(log, "");
  const errors: string[] = [];

  eventBus.on("message", (message: unknown) => {
    fs.appendFileSync(log, JSON.stringify({ t: Date.now(), ...(message as object) }) + "\n");
  });

  const wavFile = process.env.FREELYMOD_INJECT_WAV;
  if (wavFile) {
    try {
      const pcm = Buffer.concat([readPcm(wavFile), Buffer.alloc(16000 * 2 * 3)]);
      let offset = 0;
      const timer = setInterval(() => {
        if (offset >= pcm.length) {
          clearInterval(timer);
          return;
        }
        pushPcm(pcm.subarray(offset, offset + 3200));
        offset += 3200;
      }, 100);
    } catch (e) {
      errors.push(String(e));
    }
  }

  if (process.env.FREELYMOD_TEST_SAVE === "1") {
    ctx
      .saveSettings({
        provider: "openai",
        model: "gpt-5.4-mini",
        apiKey: "sk-invalid-test-key",
        audioSource: "system",
        micDeviceId: "",
        hideFromCapture: true,
      })
      .catch((e: unknown) => errors.push(`save: ${String(e)}`));
  }

  if (process.env.FREELYMOD_TEST_ANSWER === "1") {
    const answer = [
      "## Situation",
      "Our nightly import **failed for a week** and nobody knew why.",
      "",
      "1. I traced it to a timezone bug",
      "2. Wrote a fix and a test",
      "3. Added an alert",
      "",
      "~~~sql",
      "SELECT order_id, shipped_at AT TIME ZONE 'UTC'",
      "FROM shipments WHERE shipped_at IS NOT NULL;",
      "~~~",
      "",
      "Late deliveries dropped by a fifth, and the team now reviews every scheduled job the same way. ".repeat(4),
    ].join(String.fromCharCode(10));
    setTimeout(() => {
      eventBus.emit("message", { type: "question", content: "Tell me about a hard problem you solved." });
      let i = 0;
      const timer = setInterval(() => {
        if (i >= answer.length) {
          clearInterval(timer);
          eventBus.emit("message", { type: "ai-done" });
          return;
        }
        eventBus.emit("message", { type: "ai-chunk", content: answer.slice(i, i + 40) });
        i += 40;
      }, 30);
    }, 1500);
  }

  let formResult: unknown = null;
  if (process.env.FREELYMOD_TEST_FORM === "1") {
    setTimeout(() => {
      ctx.openSettings();
      setTimeout(() => {
        const win = ctx.windows().settings;
        if (!win) return void errors.push("form: settings window did not open");
        win.webContents
          .executeJavaScript(
            `(async () => {
              const $ = (id) => document.getElementById(id);
              const set = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event("change")); };
              set("provider", "gemini");
              const suggested = $("model").value;
              set("audioSource", "both");
              $("apiKey").value = "invalid-test-key";
              $("form").requestSubmit();
              await new Promise((r) => setTimeout(r, 2500));
              return { suggested, message: $("message").textContent, hint: $("keyHint").textContent,
                micRowShown: !$("micRow").hidden, mics: $("mic").options.length,
                saveVisible: $("save").getBoundingClientRect().bottom <= window.innerHeight };
            })()`,
            true,
          )
          .then((r: unknown) => (formResult = r))
          .catch((e: unknown) => errors.push(`form: ${String(e)}`));
      }, 2500);
    }, 500);
  }

  const newAt = Number(process.env.FREELYMOD_TEST_NEW ?? "0");
  if (newAt > 0) setTimeout(() => void ctx.newSession(), newAt * 1000);

  const question = process.env.FREELYMOD_TEST_ASK;
  if (question) setTimeout(() => void ctx.ask(question), 1500);
  if (process.env.FREELYMOD_TEST_SHOT === "1") {
    setTimeout(() => void ctx.screenshotAndAsk("What is on screen?"), 2500);
  }

  const seconds = Number(process.env.FREELYMOD_TEST_SECONDS ?? "20");
  setTimeout(async () => {
    const windows: Record<string, unknown> = {};
    for (const [name, win] of Object.entries(ctx.windows())) {
      if (!win || win.isDestroyed()) continue;
      windows[name] = { bounds: win.getBounds(), visible: win.isVisible() };
      try {
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(outDir, `${name}.png`), image.toPNG());
      } catch (e) {
        errors.push(`${name}: ${String(e)}`);
      }
    }
    try {
      await ctx.captureScreenTo(path.join(outDir, "screen.png"));
    } catch (e) {
      errors.push(`screen: ${String(e)}`);
    }
    let cv = "";
    try {
      cv = await loadCvContext();
    } catch (e) {
      errors.push(`cv: ${String(e)}`);
    }
    fs.writeFileSync(
      path.join(outDir, "summary.json"),
      JSON.stringify({ stats: ctx.stats, status: ctx.status(), shortcuts: ctx.shortcuts, formResult, cv: cv.trim().slice(0, 80), windows, errors }, null, 2),
    );
    ctx.quit();
  }, seconds * 1000);
}
