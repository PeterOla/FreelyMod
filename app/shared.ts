// Types shared by the main process, the preload bridge and the windows.
import type { ReplyInfo } from "../src/services/events.js";
import type { ModelMode } from "../src/services/model-routing.js";

export type BusMessage =
  | { type: "transcript"; content: string }
  | { type: "question"; content: string; id?: number }
  | { type: "ai-chunk"; content: string; id?: number }
  | { type: "ai-done"; id?: number }
  | { type: "error"; content: string; id?: number }
  | { type: "status"; listening: boolean; state: CaptureState; detail: string }
  | { type: "level"; value: number }
  | { type: "open-settings" }
  | { type: "prepare-screen" }
  | { type: "prepare-session" }
  | { type: "session-reset" };

export type CaptureState = "starting" | "listening" | "paused" | "error";

export type AudioSourceMode = "system" | "mic" | "both";

export interface SettingsState {
  autoDeleteHistory: boolean;
  connected: boolean;
  googleEmail: string;
  directModel: string;
  modelMode: ModelMode;
  replySpeed: ReplySpeed;
  /** Whether Windows account protection is available. */
  keyProtected: boolean;
  audioSource: AudioSourceMode;
  micDeviceId: string;
  hideFromCapture: boolean;
  showOnTaskbar: boolean;
  cvName: string;
  dataDir: string;
  version: string;
}

export interface SettingsInput {
  modelMode?: ModelMode;
  autoDeleteHistory?: boolean;
  replySpeed?: ReplySpeed;
  emailSignIn?: { email: string; challenge: string; code: string };
  audioSource: AudioSourceMode;
  micDeviceId: string;
  hideFromCapture: boolean;
  showOnTaskbar?: boolean;
}

export interface CaptureRequest {
  source: AudioSourceMode;
  micDeviceId: string;
}

export type ReplySpeed = "fast" | "balanced" | "relaxed";

export interface SavedReply {
  route?: string;
  priorTurns?: number;
  references?: { title: string; url: string }[];
  source: ReplyInfo["source"];
  question: string;
  answer: string;
  cvIncluded: boolean;
  noteIndex: number | null;
  model: string;
  speed: ReplySpeed;
  startedAt: number;
  preparationMs: number;
  firstMs: number | null;
  totalMs: number | null;
  state: "pending" | "complete" | "failed" | "interrupted";
  error: string;
}

export interface SavedSession {
  id: string;
  startedAt: number;
  updatedAt: number;
  notes: string[];
  transcript: { at: number; text: string }[];
  errors: { at: number; text: string }[];
  replies: SavedReply[];
}

export interface HistoryItem {
  id: string;
  title: string;
  startedAt: number;
  updatedAt: number;
  count: number;
  issues: number;
  firstMs: number | null;
  current: boolean;
}

export interface CaptureReport {
  state: "listening" | "error";
  message: string;
}

export type ShotKind = "screen" | "window";
export interface Crop { x: number; y: number; width: number; height: number }
export interface ShotPreview {
  token: string;
  sourceId: string;
  choices: Array<{ id: string; label: string }>;
  preview: string;
  width: number;
  height: number;
  hasCv: boolean;
  hasNotes: boolean;
}
export interface ShotInput {
  token: string;
  question: string;
  crop: Crop | null;
  includeCv: boolean;
  includeNotes: boolean;
}

export interface Api {
  onBus(cb: (message: BusMessage) => void): void;
  minimize(): void;
  hide(): void;
  collapse(): void;
  getSize(): Promise<[number, number]>;
  setSize(width: number, height: number): void;
  ask(question: string): void;
  sendCurrentScreen(question: string): Promise<boolean>;
  previewScreen(kind: ShotKind, sourceId: string): Promise<ShotPreview>;
  cancelScreen(): void;
  sendScreen(input: ShotInput): Promise<void>;
  disconnect(): Promise<SettingsState>;
  openSettings(): void;
  toggleListening(): void;
  newSession(context: string): Promise<void>;
  getContext(): Promise<{ text: string; cvName: string }>;
  saveContext(text: string): Promise<void>;
  listHistory(): Promise<{ items: HistoryItem[]; warning: string; autoDelete: boolean }>;
  getHistory(id: string): Promise<SavedSession>;
  deleteHistory(id: string): Promise<void>;
  requestStatus(): void;
  getSettings(): Promise<SettingsState>;
  requestEmailCode(email: string): Promise<string>;
  signInWithGoogle(input: SettingsInput): Promise<{ state: SettingsState; status: "linked" | "unlinked" | "verify_inbox"; email: string }>;
  cancelGoogle(): void;
  saveSettings(input: SettingsInput): Promise<SettingsState>;
  pickCv(): Promise<{ state: SettingsState; error: string }>;
  removeCv(): Promise<SettingsState>;
  openDataDir(): void;
  openPrivacy(): void;
  sendPcm(pcm: Uint8Array, level: number): void;
  captureReport(report: CaptureReport): void;
}

declare global {
  interface Window {
    saykite: Api;
  }
}
