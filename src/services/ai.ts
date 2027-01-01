import fs from "node:fs/promises";
import { SYSTEM_PROMPT } from "./prompts.js";
import { loadConfig } from "./config.js";
import { generate, type Credentials } from "./provider.js";
import { prepareQuestion } from "./screen-prompt.js";

// The terminal client keeps its own provider configuration. Saykite desktop
// sends requests exclusively through the cloud service.
async function getConfig(): Promise<Credentials> {
  const { provider, model, apiKey } = await loadConfig();
  if (!provider || !model || !apiKey) throw new Error("Configure your AI provider first.");
  return { provider, model, apiKey };
}

export async function* askAI(question: string, systemPrompt?: string) {
  yield* generate(await getConfig(), { system: systemPrompt || SYSTEM_PROMPT, text: question });
}

export async function* analyzeScreenshot(imagePath: string, question = "", cv = "") {
  const png = (await fs.readFile(imagePath)).toString("base64");
  yield* generate(await getConfig(), { ...prepareQuestion({ question, cv, notes: "", png }), png });
}
