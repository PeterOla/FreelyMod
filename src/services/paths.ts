import os from "node:os";
import path from "node:path";

export const APP_NAME = process.versions.electron ? "Saykite" : "FreelyMod";

// One place for everything the app writes: %APPDATA%\Saykite on Windows,
// ~/.config/freelymod elsewhere.
// FREELYMOD_CONFIG_DIR points it somewhere else (used by tests).
export const CONFIG_DIR = process.env.FREELYMOD_CONFIG_DIR
  ? path.resolve(process.env.FREELYMOD_CONFIG_DIR)
  : process.env.APPDATA
    ? path.join(process.env.APPDATA, APP_NAME)
    : path.join(os.homedir(), ".config", "freelymod");

export const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");
export const CV_TXT = path.join(CONFIG_DIR, "cv.txt");
export const CV_PDF = path.join(CONFIG_DIR, "cv.pdf");
export const SCREENSHOT_DIR = path.join(CONFIG_DIR, "screenshots");

// Where the bundled whisper binary and model live. The desktop shell points this
// at its resources folder; the terminal build keeps them in the config folder.
let whisperDir = path.join(CONFIG_DIR, "bin");
let whisperModelDir = path.join(CONFIG_DIR, "models");

export function setWhisperDir(dir: string): void {
  whisperDir = dir;
  whisperModelDir = dir;
}

export function getWhisperCli(): string {
  return path.join(whisperDir, process.platform === "win32" ? "whisper-cli.exe" : "whisper");
}

export function getWhisperModel(): string {
  return path.join(whisperModelDir, process.versions.electron ? "ggml-base.en.bin" : "ggml-tiny.en.bin");
}

export function speechDirectory(): string { return whisperDir; }

export function getHelperBinary(): string {
  return path.join(CONFIG_DIR, "bin", "audio-capture-helper");
}
