import { intentFor, type Intent } from "./question-intent.js";
import type { Question } from "./screen-prompt.js";

export const MINI = "openai/gpt-5.4-mini";
export const FULL = "openai/gpt-5.4";
export const SONNET = "anthropic/claude-sonnet-5.6";
export type ModelMode = "auto" | "mini" | "full";

export function modelMode(value: unknown): ModelMode {
  return value === "full" || value === "mini" ? value : "auto";
}

// Stored with a new reply so later rule changes cannot rewrite the reason
// shown for a past decision. A forced model is never labeled automatic.
const labels: Record<Intent, string> = {
  introduction: "Introduction", personal: "Personal experience",
  greeting: "Conversation", mixed: "Personal and technical",
  coding: "Coding", technical: "Technical", uncertain: "Unclear question",
};
type Input = Pick<Question, "question" | "png" | "thread">;

export function routingLabel(base: string, mode: ModelMode | undefined, input: Input) {
  if (base !== MINI) return undefined;
  const category = input.thread ? (input.thread.kind === "mixed" ? labels.mixed :
    input.thread.kind === "matched" ? "Matched session notes" : "Follow-up") :
    input.png && !input.question.trim() ? "Screen task" : labels[intentFor(input)];
  return (modelMode(mode) === "auto" ? "Automatic" : "Manual") + " · " + category;
}

// Only the owner's GPT-5.4 Mini profile opts into automatic routing. Custom models
// and slots provisioned by the relay remain under their owner's control.
export function replyModel(base: string, mode: ModelMode | undefined, input: Input) {
  if (base !== MINI || mode === "mini") return base;
  if (mode === "full") return FULL;
  // Screens keep the existing vision routes. The benchmark covered text only.
  const technical = input.png ? FULL : SONNET;
  if (input.thread) return technical;
  const intent = intentFor(input);
  return intent === "introduction" || intent === "personal" || intent === "greeting" ? MINI : technical;
}
