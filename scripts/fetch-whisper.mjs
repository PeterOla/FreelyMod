// Downloads the Windows whisper.cpp build and the speech model into vendor/whisper.
// They are shipped inside the installer, so the installed app never downloads anything.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "vendor", "whisper");
const cacheDir = path.join(root, "vendor", ".cache");

const WHISPER_TAG = "v1.9.2";
const WHISPER_ZIP = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/whisper-bin-x64.zip`;
const MODEL = "ggml-tiny.en.bin";
const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL}`;

async function download(url, dest) {
  console.log(`downloading ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  const tmp = dest + ".part";
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(full, name);
      if (hit) return hit;
    } else if (entry.name.toLowerCase() === name) {
      return full;
    }
  }
  return null;
}

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(cacheDir, { recursive: true });

if (!fs.existsSync(path.join(outDir, "whisper-cli.exe"))) {
  const zip = path.join(cacheDir, `whisper-bin-x64-${WHISPER_TAG}.zip`);
  if (!fs.existsSync(zip)) await download(WHISPER_ZIP, zip);
  const unpacked = path.join(cacheDir, `unpacked-${WHISPER_TAG}`);
  fs.rmSync(unpacked, { recursive: true, force: true });
  fs.mkdirSync(unpacked, { recursive: true });
  // bsdtar ships with Windows 10+ and reads zip archives.
  execFileSync("tar", ["-xf", zip, "-C", unpacked], { stdio: "inherit" });
  const cli = findFile(unpacked, "whisper-cli.exe");
  if (!cli) throw new Error("whisper-cli.exe not found in the downloaded archive");
  const binDir = path.dirname(cli);
  for (const name of fs.readdirSync(binDir)) {
    if (name === "whisper-cli.exe" || name.toLowerCase().endsWith(".dll")) {
      fs.copyFileSync(path.join(binDir, name), path.join(outDir, name));
    }
  }
  console.log("whisper-cli ready");
} else {
  console.log("whisper-cli already present");
}

if (!fs.existsSync(path.join(outDir, MODEL))) {
  await download(MODEL_URL, path.join(outDir, MODEL));
  console.log("model ready");
} else {
  console.log("model already present");
}

console.log(fs.readdirSync(outDir).join("\n"));
