import { GoogleGenerativeAI } from "@google/generative-ai";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import * as fs from "node:fs";
import { getSystemPrompt } from "./prompts.js";
import { loadConfig } from "./config.js";

async function getConfig() {
  const parsed = await loadConfig();
  if (!parsed.provider || !parsed.apiKey || !parsed.model) {
    throw new Error(
      "AI provider is not set up yet. Open Settings and add your provider, API key and model.",
    );
  }
  return parsed as { provider: string; apiKey: string; model: string };
}

// --- Gemini ---

async function* askGemini(
  apiKey: string,
  model: string,
  question: string,
  systemPrompt?: string,
) {
  const genAI = new GoogleGenerativeAI(apiKey);
  const m = genAI.getGenerativeModel({
    model,
    ...(systemPrompt ? { systemInstruction: systemPrompt } : {}),
  });
  const result = await m.generateContentStream([question]);
  for await (const chunk of result.stream) {
    yield chunk.text();
  }
}

async function* analyzeGemini(
  apiKey: string,
  model: string,
  imagePath: string,
  question?: string,
  extraSystemPrompt?: string,
) {
  const genAI = new GoogleGenerativeAI(apiKey);
  const m = genAI.getGenerativeModel({ model });
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Image = imageBuffer.toString("base64");
  const basePrompt = getSystemPrompt(question);
  const finalPrompt = extraSystemPrompt
    ? `${extraSystemPrompt}\n\n${basePrompt}`
    : basePrompt;
  const result = await m.generateContentStream([
    finalPrompt,
    { inlineData: { data: base64Image, mimeType: "image/png" } },
  ]);
  for await (const chunk of result.stream) {
    yield chunk.text();
  }
}

// --- Anthropic ---

async function* askAnthropic(
  apiKey: string,
  model: string,
  question: string,
  systemPrompt?: string,
) {
  const client = new Anthropic({ apiKey });
  const stream = await client.messages.create({
    model,
    max_tokens: 4096,
    ...(systemPrompt ? { system: systemPrompt } : {}),
    messages: [{ role: "user", content: question }],
    stream: true,
  });
  for await (const event of stream) {
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta"
    ) {
      yield event.delta.text;
    }
  }
}

async function* analyzeAnthropic(
  apiKey: string,
  model: string,
  imagePath: string,
  question?: string,
  extraSystemPrompt?: string,
) {
  const client = new Anthropic({ apiKey });
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Image = imageBuffer.toString("base64");
  const basePrompt = getSystemPrompt(question);
  const finalPrompt = extraSystemPrompt
    ? `${extraSystemPrompt}\n\n${basePrompt}`
    : basePrompt;
  const stream = await client.messages.create({
    model,
    max_tokens: 4096,
    ...(finalPrompt ? { system: finalPrompt } : {}),
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Analyze this image." },
          {
            type: "image",
            source: {
              type: "base64",
              media_type: "image/png",
              data: base64Image,
            },
          },
        ],
      },
    ],
    stream: true,
  });
  for await (const event of stream) {
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta"
    ) {
      yield event.delta.text;
    }
  }
}

// --- OpenAI and OpenRouter (same wire format) ---

const OPENROUTER_URL = "https://openrouter.ai/api/v1";

function openAiClient(provider: string, apiKey: string): OpenAI {
  return provider === "openrouter" ? new OpenAI({ apiKey, baseURL: OPENROUTER_URL }) : new OpenAI({ apiKey });
}

// Answers have to start at once, so reasoning is switched off. Models differ in
// what they accept: try "none", then "minimal", then leave the setting out, and
// remember what worked for each model so only its first request pays for the retries.
const EFFORTS = ["none", "minimal", undefined] as const;
const effortFor = new Map<string, number>();

async function openAiStream(
  client: OpenAI,
  model: string,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
) {
  for (let i = effortFor.get(model) ?? 0; ; i++) {
    const effort = EFFORTS[i];
    try {
      const stream = await client.chat.completions.create({
        model,
        messages,
        stream: true,
        ...(effort ? { reasoning_effort: effort as "minimal" } : {}),
      });
      effortFor.set(model, i);
      return stream;
    } catch (e) {
      // Any "bad request" while the setting is still being sent may be about the
      // setting: providers word that refusal differently. Try the next option.
      const badRequest = (e as { status?: number } | null)?.status === 400;
      if (!badRequest || effort === undefined) throw e;
    }
  }
}

async function* askOpenAI(
  provider: string,
  apiKey: string,
  model: string,
  question: string,
  systemPrompt?: string,
) {
  const client = openAiClient(provider, apiKey);
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }
  messages.push({ role: "user", content: question });
  const stream = await openAiStream(client, model, messages);
  for await (const chunk of stream) {
    const text = chunk.choices?.[0]?.delta?.content;
    if (text) yield text;
  }
}

async function* analyzeOpenAI(
  provider: string,
  apiKey: string,
  model: string,
  imagePath: string,
  question?: string,
  extraSystemPrompt?: string,
) {
  const client = openAiClient(provider, apiKey);
  const imageBuffer = fs.readFileSync(imagePath);
  const base64Image = imageBuffer.toString("base64");
  const basePrompt = getSystemPrompt(question);
  const finalPrompt = extraSystemPrompt
    ? `${extraSystemPrompt}\n\n${basePrompt}`
    : basePrompt;
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: finalPrompt },
    {
      role: "user",
      content: [
        { type: "text", text: "Analyze this image." },
        {
          type: "image_url",
          image_url: { url: `data:image/png;base64,${base64Image}` },
        },
      ],
    },
  ];
  const stream = await openAiStream(client, model, messages);
  for await (const chunk of stream) {
    const text = chunk.choices?.[0]?.delta?.content;
    if (text) yield text;
  }
}

// --- Exported API ---

export async function* askAI(question: string, systemPrompt?: string) {
  const cfg = await getConfig();
  switch (cfg.provider) {
    case "gemini":
      yield* askGemini(cfg.apiKey, cfg.model, question, systemPrompt);
      break;
    case "anthropic":
      yield* askAnthropic(cfg.apiKey, cfg.model, question, systemPrompt);
      break;
    case "openai":
    case "openrouter":
      yield* askOpenAI(cfg.provider, cfg.apiKey, cfg.model, question, systemPrompt);
      break;
    default:
      throw new Error(`Unknown provider: ${cfg.provider}`);
  }
}

export async function* analyzeScreenshot(
  imagePath: string,
  question?: string,
  extraSystemPrompt?: string,
) {
  const cfg = await getConfig();
  switch (cfg.provider) {
    case "gemini":
      yield* analyzeGemini(cfg.apiKey, cfg.model, imagePath, question, extraSystemPrompt);
      break;
    case "anthropic":
      yield* analyzeAnthropic(cfg.apiKey, cfg.model, imagePath, question, extraSystemPrompt);
      break;
    case "openai":
    case "openrouter":
      yield* analyzeOpenAI(cfg.provider, cfg.apiKey, cfg.model, imagePath, question, extraSystemPrompt);
      break;
    default:
      throw new Error(`Unknown provider: ${cfg.provider}`);
  }
}

// Turns a provider failure into something a person can act on.
export function describeAiError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const status = (e as { status?: number } | null)?.status;
  if (status === 401 || status === 403 || /invalid x-api-key|API key not valid|Incorrect API key|API_KEY_INVALID|User not found|No auth credentials/i.test(raw)) {
    return "Your AI provider rejected the API key. Open Settings and check the key.";
  }
  if (status === 404 || /model.*not.?found|not_found_error|does not exist/i.test(raw)) {
    return "Your AI provider does not know that model. Open Settings and check the model name.";
  }
  if (status === 402 || status === 429 || /rate.?limit|quota|RESOURCE_EXHAUSTED/i.test(raw)) {
    return "Your AI provider is limiting requests or the account is out of credit. Try again shortly.";
  }
  if (/ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|Connection error/i.test(raw)) {
    return "Could not reach your AI provider. Check the internet connection.";
  }
  return raw.length > 300 ? raw.slice(0, 300) + "…" : raw;
}
