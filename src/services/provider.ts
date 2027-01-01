import { GoogleGenerativeAI } from "@google/generative-ai";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { Provider } from "./config.js";

export interface Credentials { provider: Provider; model: string; apiKey: string }
export interface Generation { system: string; text: string; png?: string | undefined; effort?: "none" | "low" | "medium" }

const effortFor = new Map<string, number>();

// Only retry documented parameter refusals. Never resubmit a failed image for
// model, size, content or unrelated input errors.
function rejectsEffort(error: unknown) {
  const e = error as { status?: number; param?: string; message?: string; error?: {param?: string} };
  return e?.status === 400 && (e.param === "reasoning_effort" || e.error?.param === "reasoning_effort" ||
    /reasoning[_ ]effort/i.test(e.message || "") && /unsupported|not support|invalid|unknown parameter|unrecognized/i.test(e.message || ""));
}

export async function* generate(
  { provider, model, apiKey }: Credentials, { system, text, png, effort: preferred = "none" }: Generation,
  signal: AbortSignal = AbortSignal.timeout(90_000),
): AsyncGenerator<string> {
  if (provider === "gemini") {
    const m = new GoogleGenerativeAI(apiKey).getGenerativeModel({
      model, systemInstruction: system, generationConfig: { maxOutputTokens: 4096 },
    });
    const result = await m.generateContentStream(png
      ? [text, { inlineData: { data: png, mimeType: "image/png" } }] : [text], { signal });
    for await (const chunk of result.stream) yield chunk.text();
    return;
  }
  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey, maxRetries: 0 });
    const stream = await client.messages.create({
      model, max_tokens: 4096, stream: true, system,
      messages: [{ role: "user", content: png ? [
        { type: "text", text },
        { type: "image", source: { type: "base64", media_type: "image/png", data: png } },
      ] : text }],
    }, { signal });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
    }
    return;
  }
  if (provider !== "openai" && provider !== "openrouter") throw new Error("Unknown provider");
  const client = new OpenAI({
    apiKey, maxRetries: 0, baseURL: provider === "openrouter" ? "https://openrouter.ai/api/v1" : "https://api.openai.com/v1",
  });
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: system },
    { role: "user", content: png ? [
      { type: "text", text },
      { type: "image_url", image_url: { url: "data:image/png;base64," + png } },
    ] : text },
  ];
  const efforts = [preferred, preferred === "medium" ? "low" : "minimal", undefined] as const;
  const cacheKey = provider + "/" + model + "/" + preferred;
  for (let i = effortFor.get(cacheKey) ?? 0; ; i++) {
    const effort = efforts[i];
    const stream = await client.chat.completions.create({
      model, messages, stream: true, max_completion_tokens: 4096,
      ...(effort ? { reasoning_effort: effort } : {}),
    }, { signal }).catch(error => {
      if (effort !== undefined && rejectsEffort(error)) return undefined;
      throw error;
    });
    if (!stream) continue;
    effortFor.set(cacheKey, i);
    for await (const chunk of stream) {
      const part = chunk.choices?.[0]?.delta?.content;
      if (part) yield part;
    }
    return;
  }
}
