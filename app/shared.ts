// Types shared by the main process, the preload bridge and the windows.

export type BusMessage =
  | { type: "transcript"; content: string }
  | { type: "question"; content: string }
  | { type: "ai-chunk"; content: string }
  | { type: "ai-done" }
  | { type: "error"; content: string }
  | { type: "status"; listening: boolean; state: CaptureState; detail: string }
  | { type: "level"; value: number }
  | { type: "session-reset" };

export type CaptureState = "starting" | "listening" | "paused" | "error";

export type AudioSourceMode = "system" | "mic" | "both";
export type Provider = "gemini" | "anthropic" | "openai" | "openrouter";

export interface SettingsState {
  provider: Provider | "";
  model: string;
  hasApiKey: boolean;
  /** True when the key is encrypted with the Windows account, false when stored as plain text. */
  keyProtected: boolean;
  audioSource: AudioSourceMode;
  micDeviceId: string;
  hideFromCapture: boolean;
  cvName: string;
  dataDir: string;
  version: string;
}

export interface SettingsInput {
  provider: Provider;
  model: string;
  /** Empty string keeps the stored key. */
  apiKey: string;
  audioSource: AudioSourceMode;
  micDeviceId: string;
  hideFromCapture: boolean;
}

export interface CaptureRequest {
  source: AudioSourceMode;
  micDeviceId: string;
}

export interface CaptureReport {
  state: "listening" | "error";
  message: string;
}

export interface Api {
  onBus(cb: (message: BusMessage) => void): void;
  hide(): void;
  collapse(): void;
  getSize(): Promise<[number, number]>;
  setSize(width: number, height: number): void;
  ask(question: string): void;
  screenshot(question: string): void;
  openSettings(): void;
  toggleListening(): void;
  newSession(): void;
  requestStatus(): void;
  getSettings(): Promise<SettingsState>;
  saveSettings(input: SettingsInput): Promise<SettingsState>;
  pickCv(): Promise<{ state: SettingsState; error: string }>;
  removeCv(): Promise<SettingsState>;
  openDataDir(): void;
  sendPcm(pcm: Uint8Array, level: number): void;
  captureReport(report: CaptureReport): void;
}

declare global {
  interface Window {
    freelymod: Api;
  }
}
