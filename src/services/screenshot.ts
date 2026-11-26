import { exec } from "child_process";
import { promisify } from "util";
import * as fs from "fs";
import * as path from "path";
import { SCREENSHOT_DIR } from "./paths.js";

const execAsync = promisify(exec);

type ScreenshotImpl = (filename: string) => Promise<void>;

let customImpl: ScreenshotImpl | null = null;

/** The desktop shell captures the screen itself instead of calling `spectacle`. */
export function setScreenshotImpl(impl: ScreenshotImpl | null): void {
  customImpl = impl;
}

export async function takeScreenshot(): Promise<string> {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const filename = path.join(SCREENSHOT_DIR, `screenshot-${Date.now()}.png`);
  if (customImpl) {
    await customImpl(filename);
    return filename;
  }
  await execAsync(`spectacle --background --nonotify --output "${filename}"`);
  return filename;
}
