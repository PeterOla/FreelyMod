import type { AppConfig } from "./config.js";

// These are *additional* milliseconds after the 420 ms silence detector.
// Whisper may end the first part of a longer question with a question mark.
// Let an interviewer enumerate options or add a constraint without forcing
// simple factual questions to pay for the longest pause.
export function balancedPause(text: string): number {
  const last = text.trim().split(/(?<=[?!.])\s+/).at(-1) ?? "";
  if (/[,;:—-]\s*$/.test(last) ||
      /(?:,\s*[^,]{1,45},?\s+(?:and|or)\s+[^,]{1,45}|\b(?:and|or|such as|for example|including|between|in terms of))[.?!]*$/i.test(last)) return 1520;
  if (/^(?:(?:and|but|also|then)\s+(?:what|which|when|why|where|how|would|could|did)|rather than|including|if so)\b/i.test(last) ||
      /\band (?:what|which|when|why|how|whether|did|would|could)\b/i.test(last)) return 600;
  if (/\b(?:(?:how|why|when|where|what|which) (?:did|have|would|could) you|(?:did|have) you|(?:you|your team) (?:built|chose|used|implemented)|your (?:approach|decision|reasoning)|walk (?:me|us) through|describe (?:how|a time))\b/i.test(last) ||
      /\b(?:what|which)\b.{0,100}\b(?:did you|your|you personally)\b/i.test(last)) return 1350;
  return 600;
}

// Whisper can finish out of order. Wait for the outstanding segments, counting
// transcription time towards the grace period instead of starting another wait.
export class SpeechTurn {
  private fragments: Array<string | undefined> = [];
  private timer?: ReturnType<typeof setTimeout> | undefined;
  private speaking = false;
  private quietAt = 0;
  private lastVoiceAt = 0;
  private speed: AppConfig["replySpeed"] = "balanced";

  constructor(private readonly onTurn: (text: string, lastVoiceAt: number) => void) {}

  setSpeed(speed: AppConfig["replySpeed"]): void {
    this.speed = speed;
    this.schedule();
  }

  beginSpeech(): void {
    this.speaking = true;
    clearTimeout(this.timer);
  }

  endSpeech(lastVoiceAt = Date.now()): void {
    this.speaking = false;
    this.lastVoiceAt = lastVoiceAt;
    this.quietAt = Date.now();
    this.schedule();
  }

  startTranscription(): (text: string) => void {
    const fragments = this.fragments;
    const index = fragments.push(undefined) - 1;
    return text => {
      if (this.fragments !== fragments) return;
      fragments[index] = text;
      this.schedule();
    };
  }

  reset(): void {
    clearTimeout(this.timer);
    this.fragments = [];
    this.speaking = false;
    this.lastVoiceAt = 0;
  }

  private schedule(): void {
    clearTimeout(this.timer);
    if (this.speaking || !this.fragments.length || this.fragments.includes(undefined)) return;
    const text = this.fragments.filter(Boolean).join(" ");
    const delay = this.speed === "fast" ? 0 : this.speed === "relaxed" ? 2000 : balancedPause(text);
    this.timer = setTimeout(() => {
      this.fragments = [];
      if (text) this.onTurn(text, this.lastVoiceAt || Date.now());
    }, Math.max(0, this.quietAt + delay - Date.now()));
  }
}
