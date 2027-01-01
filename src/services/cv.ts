import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname } from "node:path";
import pdfParse from "pdf-parse-debugging-disabled";
import { CV_TXT, CV_PDF } from "./paths.js";
import { interviewContext } from "./prompts.js";

export async function loadCvContext(): Promise<string> {
  if (existsSync(CV_TXT)) return readBackgroundFile(CV_TXT);
  if (existsSync(CV_PDF)) return readBackgroundFile(CV_PDF);
  return "";
}

export async function readBackgroundFile(file: string): Promise<string> {
  if (extname(file).toLowerCase() !== ".pdf") return readFile(file, "utf-8");
  return (await pdfParse(await readFile(file))).text;
}

export function buildSystemPrompt(cvContext: string, systemPrompt: string, sessionContext = ""): string {
  const { guidance, references } = interviewContext(cvContext, sessionContext);
  return [systemPrompt, guidance, references].filter(Boolean).join("\n\n");
}
