import { loadConfig, readAccessCode, readLocalOpenRouter, type AppConfig } from "./config.js";
import type { Question } from "./screen-prompt.js";
import { replyModel, routingLabel, SONNET } from "./model-routing.js";

declare const __SAYKITE_PERSONAL__: boolean;

export function localModel(config: AppConfig): string {
  if (typeof __SAYKITE_PERSONAL__ !== "undefined" && __SAYKITE_PERSONAL__) {
    return readLocalOpenRouter(config)?.model ?? "";
  }
  return "";
}

const base = "https://api.measuredtake.com/saykite/v1/";
const problems: Record<string, string> = {
  access: "Access has expired or the code is incorrect. Sign in again in Settings.",
  busy: "Too many requests. Try again in a minute.",
  large: "Choose a smaller part of the screen and try again.",
  format: "Check the question, background length and image size.",
  quota: "The provider reached its limit. Contact the owner or try again later.",
  input: "The provider rejected this input. Try a smaller crop or ask for a vision model.",
  "provider-config": "The owner needs to check this code’s provider key and model.",
  empty: "The model gave no answer. Try rephrasing the question.",
};
function failure(key: string) {
  return new Error(problems[key] ?? "Saykite could not get a reply. Please try again.");
}

async function request(code: string, signal: AbortSignal, body?: string) {
  if (!/^sky_[A-Za-z0-9_-]{43}$/.test(code)) throw new Error("Enter a valid Saykite access code in Settings.");
  const res = await fetch(base + (body ? "reply" : "access"), {
    method: "POST", headers: { Authorization: "Bearer " + code, "Content-Type": "application/json" },
    ...(body ? { body } : {}), signal, redirect: "error", cache: "no-store",
  }).catch(() => { throw new Error("Could not reach Saykite. Check your internet connection and try again."); });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({})) as { error?: string };
    throw failure(detail.error || (res.status === 413 ? "large" : "unknown"));
  }
  return res;
}

export async function checkAccess(code: string) {
  const response = await request(code, AbortSignal.timeout(12000));
  if ((await response.json() as { ok?: boolean }).ok !== true) throw failure("access");
}

async function signIn(action: "request" | "verify", values: Record<string, string>) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email ?? "") || values.email!.length > 254) {
    throw new Error("Enter the email address registered by the owner.");
  }
  const res = await fetch("https://api.measuredtake.com/v1/saykite/sign-in/" + action, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(values), signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store",
  }).catch(() => { throw new Error("Could not reach Saykite. Check your connection."); });
  if (res.status === 429) throw new Error("Too many requests. Wait before trying again.");
  if (res.status === 400 || res.status === 403) {
    throw new Error(action === "request" ? "Check your email address." : "Incorrect or expired code. Check your inbox or request another code.");
  }
  if (!res.ok) throw new Error("Email sign-in is temporarily unavailable.");
  return await res.json().catch(() => null) as { challenge?: string; code?: string } | null;
}

export async function requestEmailCode(email: string): Promise<string> {
  const result = await signIn("request", { email: email.trim().toLowerCase() });
  if (!result?.challenge || !/^[A-Za-z0-9_-]{43}$/.test(result.challenge)) throw new Error("Could not start sign-in.");
  return result.challenge;
}

export async function verifyEmailCode({email, challenge, code}: {email: string; challenge: string; code: string}) {
  if (!/^[0-9]{6}$/.test(code) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new Error("Enter the six-digit code.");
  const result = await signIn("verify", { email: email.trim().toLowerCase(), challenge, code });
  if (!result?.code || !/^sky_[A-Za-z0-9_-]{43}$/.test(result.code)) throw new Error("Could not verify sign-in.");
  return result.code;
}

const pending = new Set<AbortController>();
export function cancelDesktopReplies() {
  for (const c of pending) c.abort();
}

export async function* askDesktop(data: Question, onModel?: (model: string, route?: string) => void): AsyncGenerator<string> {
  const controller = new AbortController();
  pending.add(controller);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(100000)]);
  try {
    const config = await loadConfig();
    if (data.cv.length > 65000 || data.notes.length > 12000 || data.question.length > 12000) {
      throw new Error("Shorten the CV to 65,000 characters and the session notes and question to 12,000 each.");
    }
    if (typeof __SAYKITE_PERSONAL__ !== "undefined" && __SAYKITE_PERSONAL__ && !config.accessEnc) {
      const credentials = readLocalOpenRouter(config);
      if (credentials) {
        const { generate } = await import("./provider.js");
        const { prepareQuestion } = await import("./screen-prompt.js");
        try {
          const model = replyModel(credentials.model, config.localModelMode, data);
          onModel?.(model, routingLabel(credentials.model, config.localModelMode, data));
          const prompt = prepareQuestion(data);
          // Sonnet requires reasoning on OpenRouter. Match the benchmark on
          // the first request and retain medium effort for code and deep dives.
          if (model === SONNET && prompt.effort === "none") prompt.effort = "low";
          yield* generate({ ...credentials, model }, { ...prompt, png: data.png }, signal);
        } catch (err) {
          // Never send a provider exception or the request headers to the window.
          const status = (err as {status?: number} | null)?.status;
          if (status === 401 || status === 403) throw new Error("OpenRouter rejected the key saved on this PC.");
          if (status === 402 || status === 429) throw failure("quota");
          if (status === 400 || status === 413) throw failure("input");
          throw new Error("OpenRouter could not answer. Check your connection and model.");
        }
        return;
      }
    }
    if (data.thread) throw new Error("The answer profile changed. Please repeat the question.");
    const code = readAccessCode(config);
    if (!code) throw new Error("Sign in to Saykite in Settings.");
    const res = await request(code, signal, JSON.stringify(data));
    if (!res.body) throw failure("empty");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let pos: number;
      while ((pos = buffer.indexOf("\n")) >= 0) {
        const frame = JSON.parse(buffer.slice(0, pos));
        buffer = buffer.slice(pos + 1);
        if (frame.error) throw failure(frame.error);
        if (frame.done === true) return;
        if (typeof frame.text === "string") yield frame.text;
      }
    }
    throw new Error("Connection interrupted. Please retry your question.");
  } finally {
    controller.abort();
    pending.delete(controller);
  }
}
