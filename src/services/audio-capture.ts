import { spawn, type ChildProcess } from "node:child_process";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { answerInterview, clearConversation, streamReply } from "./reply.js";
import { eventBus, sessionRef } from "./events.js";
import { SYSTEM_PROMPT } from "./prompts.js";
import { RmsVad } from "./vad.js";
import { loadCvContext, buildSystemPrompt } from "./cv.js";
import { SpeechTurn } from "./speech-turn.js";
import { Recognizer } from "./recognizer.js";
import { SpeechGate } from "./interview.js";
import { loadConfig } from "./config.js";
import { getHelperBinary, getWhisperCli, getWhisperModel } from "./paths.js";


const SAMPLE_RATE = 16000;
const CHANNELS = 1;
const BITS_PER_SAMPLE = 16;
const BYTES_PER_SECOND = (SAMPLE_RATE * CHANNELS * BITS_PER_SAMPLE) / 8;

// VAD config
const FRAME_SAMPLES = 480;
const FRAME_SIZE_BYTES = FRAME_SAMPLES * 2;
const FRAME_DURATION_MS = 30;
// Start local recognition after 420 ms. SpeechTurn overlaps inference with
// the remaining pause and joins resumed speech before requesting an answer.
const SILENCE_TIMEOUT_FRAMES = 14;
const PRE_ROLL_FRAMES = 6;
const MIN_SPEECH_DURATION_FRAMES = 9;
const MAX_SEGMENT_DURATION_MS = 30_000;

let child: ChildProcess | null = null;
let vad: RmsVad | null = null;
let alignBuffer = Buffer.alloc(0);
let segmentActive = false;
let speechFrames: Buffer[] = [];
let silenceFrameCount = 0;
let speechFrameCount = 0;
let maxSegmentTimer: ReturnType<typeof setTimeout> | null = null;
let cvContext = "";
let recognizer: Recognizer | undefined;
let preRoll: Buffer[] = [];
const gate = new SpeechGate();

export function referenceData() {
  return { cv: cvContext, notes: sessionRef.context };
}

export function conversationPrompt(): string {
  return buildSystemPrompt(cvContext, SYSTEM_PROMPT, sessionRef.context);
}

let terminalResponder: ((text: string, prompt: string) => AsyncGenerator<string>) | undefined;

export const speechTurn = new SpeechTurn((raw, startedAt) => {
  if (!terminalResponder) {
    const text = gate.accept(raw, startedAt);
    if (!text) return;
    void answerInterview("speech", text, referenceData(), startedAt);
  } else {
    const prompt = conversationPrompt();
    const answer = terminalResponder;
    void streamReply("", () => answer(raw, prompt));
  }
});

function writeWav(data: Buffer, filePath: string): void {
  const dataSize = data.length;
  const fileSize = 36 + dataSize;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(fileSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(CHANNELS, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(BYTES_PER_SECOND, 28);
  header.writeUInt16LE((CHANNELS * BITS_PER_SAMPLE) / 8, 32);
  header.writeUInt16LE(BITS_PER_SAMPLE, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);

  fs.writeFileSync(filePath, Buffer.concat([header, data]));
}

// The legacy command-line client still uses its platform's standalone binary.
function transcribeFile(filePath: string): void {
  const session = sessionRef.id;
  const complete = speechTurn.startTranscription();
  execFile(
    getWhisperCli(),
    ["-m", getWhisperModel(), "-f", filePath, "-ng", "-nt", "-np"],
    { timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true },
    (err, stdout) => {
      fs.unlink(filePath, () => {});
      if (session !== sessionRef.id) return;

      if (err) {
        complete("");
        console.error("[whisper] failed:", err.message);
        eventBus.emit("message", {
          type: "error",
          content: `Transcription failed: ${err.message}`,
        });
        return;
      }
      const text = cleanTranscript(stdout);
      complete(text);
      if (text) eventBus.emit("message", { type: "transcript", content: text });
    },
  );
}

async function recognize(buffer: Buffer, engine: Recognizer) {
  const session = sessionRef.id;
  const done = speechTurn.startTranscription();
  try {
    const text = cleanTranscript(await engine.transcribe(buffer));
    if (session !== sessionRef.id || engine !== recognizer) return;
    done(text);
    if (text) eventBus.emit("message", { type: "transcript", content: text });
  } catch {
    if (session !== sessionRef.id || engine !== recognizer) return;
    done("");
    eventBus.emit("message", { type: "error", content: "Transcription failed. Pause and resume to restart speech recognition." });
  }
}

// whisper prints bracketed or parenthesised tags for non-speech ("[BLANK_AUDIO]",
// "(keyboard clicking)"). They are not something anyone said, so drop them.
function cleanTranscript(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function flushSpeechSegment(): void {
  if (!speechFrames.length) return;
  const speechBuffer = Buffer.concat(speechFrames);

  if (maxSegmentTimer) {
    clearTimeout(maxSegmentTimer);
    maxSegmentTimer = null;
  }

  if (recognizer) {
    void recognize(speechBuffer, recognizer);
    return;
  }
  const timestamp = Date.now();
  const filePath = path.join(os.tmpdir(), `freelymod-audio-${timestamp}.wav`);
  writeWav(speechBuffer, filePath);
  console.log(
    `[vad] wrote speech segment (${speechBuffer.length} bytes) -> ${filePath}`,
  );
  transcribeFile(filePath);
}

function resetSegmentState(): void {
  // Approximate the end of speech before the VAD's silence window.
  speechTurn.endSpeech(Date.now() - silenceFrameCount * FRAME_DURATION_MS);
  speechFrames = [];
  speechFrameCount = 0;
  silenceFrameCount = 0;
  segmentActive = false;
  if (maxSegmentTimer) {
    clearTimeout(maxSegmentTimer);
    maxSegmentTimer = null;
  }
}

function processPcmFrame(frameBuf: Buffer): void {
  const copy = Buffer.alloc(FRAME_SIZE_BYTES);
  frameBuf.copy(copy);
  const frame = new Int16Array(copy.buffer, copy.byteOffset, FRAME_SAMPLES);

  const speaking = vad!.isSpeech(frame);

  if (speaking) {
    silenceFrameCount = 0;
    speechFrameCount++;
    if (preRoll.length) { speechFrames.push(...preRoll); preRoll = []; }
    speechFrames.push(copy);

    if (!segmentActive) {
      segmentActive = true;
      speechTurn.beginSpeech();
      maxSegmentTimer = setTimeout(() => {
        if (segmentActive && speechFrameCount >= MIN_SPEECH_DURATION_FRAMES) {
          console.log(
            `[vad] max segment duration reached (${speechFrameCount * FRAME_DURATION_MS}ms)`,
          );
          flushSpeechSegment();
        }
        resetSegmentState();
      }, MAX_SEGMENT_DURATION_MS);
      console.log("[vad] speech started");
    }
  } else {
    if (segmentActive) {
      silenceFrameCount++;
      speechFrames.push(copy);

      if (silenceFrameCount >= (terminalResponder ? 25 : SILENCE_TIMEOUT_FRAMES)) {
        if (speechFrameCount >= MIN_SPEECH_DURATION_FRAMES) {
          console.log(
            `[vad] speech ended (${speechFrameCount * FRAME_DURATION_MS}ms)`,
          );
          flushSpeechSegment();
        } else {
          console.log(
            `[vad] discarded short burst (${speechFrameCount * FRAME_DURATION_MS}ms)`,
          );
        }
        resetSegmentState();
      }
    } else if (recognizer) {
      preRoll.push(copy);
      if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift();
    }
  }
}

function processPcmData(data: Buffer): void {
  const aligned = Buffer.concat([alignBuffer, data]);
  let offset = 0;

  try {
    while (offset + FRAME_SIZE_BYTES <= aligned.length) {
      const frameBuf = aligned.subarray(offset, offset + FRAME_SIZE_BYTES);
      processPcmFrame(frameBuf);
      offset += FRAME_SIZE_BYTES;
    }
  } catch (err) {
    console.error("[pcm] frame processing crashed:", err);
  }

  alignBuffer = aligned.subarray(offset);
}

function resetSpeechState(): void {
  resetSegmentState();
  gate.reset();
  preRoll = [];
  alignBuffer = Buffer.alloc(0);
  speechTurn.reset();
  vad?.reset();
}

/**
 * Start the speech pipeline without a capture process. The caller feeds it
 * 16 kHz mono signed 16-bit PCM through pushPcm(). Used by the desktop app,
 * which captures audio itself.
 */
export async function startPipeline(): Promise<void> {
  await reloadCvContext();
  recognizer?.stop();
  recognizer = new Recognizer();
  vad = new RmsVad();
  resetSpeechState();
}

/** Drop whatever was half heard, so a new session starts with nothing pending. */
export function resetConversation(): void {
  clearConversation();
  resetSpeechState();
}

export function pushPcm(data: Buffer): void {
  if (!vad) return;
  processPcmData(data);
}

export function stopPipeline(): void {
  if (!vad) return;
  recognizer?.stop();
  recognizer = undefined;
  resetSpeechState();
  vad = null;
}

export async function reloadCvContext(verifiedText?: string): Promise<void> {
  const previous = cvContext;
  try {
    cvContext = verifiedText ?? await loadCvContext();
  } catch (e) {
    cvContext = "";
    console.error("[cv] could not read background file:", e);
  }
  if (previous !== cvContext) clearConversation();
}

export async function startAudioCapture(answer: NonNullable<typeof terminalResponder>): Promise<void> {
  terminalResponder = answer;
  if (child) {
    console.warn("audio-capture-helper already running");
    return;
  }

  const device = (await loadConfig()).device;
  if (!device) {
    throw new Error(
      "No device configured. Run the app first to select an audio device.",
    );
  }

  await reloadCvContext();
  speechTurn.setSpeed("relaxed");
  if (cvContext) {
    console.log("[cv] loaded background context");
  } else {
    console.log("[cv] No cv.txt or cv.pdf found; add one to give the AI your background.");
  }

  child = spawn(getHelperBinary(), [device], {
    stdio: ["ignore", "pipe", "inherit"],
  });

  vad = new RmsVad();
  resetSpeechState();

  let headerRead = false;
  let headerAcc = Buffer.alloc(0);

  child.stdout?.on("data", (data: Buffer) => {
    if (!headerRead) {
      headerAcc = Buffer.concat([headerAcc, data]);
      const nl = headerAcc.indexOf(0x0a);
      if (nl !== -1) {
        headerRead = true;
        console.log(
          "audio-capture-helper:",
          headerAcc.subarray(0, nl).toString(),
        );
        const pcmStart = nl + 1;
        if (pcmStart < headerAcc.length) {
          processPcmData(headerAcc.subarray(pcmStart));
        }
        headerAcc = Buffer.alloc(0);
        return;
      }
      return;
    }

    processPcmData(data);
  });

  child.on("exit", (code, signal) => {
    if (segmentActive && speechFrameCount >= MIN_SPEECH_DURATION_FRAMES) {
      flushSpeechSegment();
    }
    resetSpeechState();
    console.log(`audio-capture-helper exited (code=${code}, signal=${signal})`);
    child = null;
  });

  child.on("error", (err) => {
    console.error("audio-capture-helper failed to start:", err.message);
    child = null;
  });
}

export function stopAudioCapture(): void {
  if (!child) return;

  if (segmentActive && speechFrameCount >= MIN_SPEECH_DURATION_FRAMES) {
    flushSpeechSegment();
  }
  resetSpeechState();
  child.kill("SIGTERM");
  child = null;
}
