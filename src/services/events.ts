import { EventEmitter } from "node:events";

/** Everything the UI shows travels over this bus as { type, content } messages. */
export const eventBus = new EventEmitter();

// Main process only. Never attach a provider request, credentials, CV or image here.
export interface ReplyInfo {
  source: "typed" | "speech" | "screen";
  question: string;
  startedAt: number;
  cvIncluded: boolean;
  notes: string;
  priorTurns?: number;
}

/**
 * Counts sessions. Work that started in an earlier session (a transcription or
 * an answer still streaming) compares its number with this one and stays quiet
 * when they differ, so nothing from the old session lands in the new one.
 */
export const sessionRef = { id: 0, context: "" };
