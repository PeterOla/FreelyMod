// Build the Windows speech helper against the same upstream headers and DLLs.
// --cuda stages an optional NVIDIA backend.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cache = path.join(root, "vendor", ".cache");
const tag = "v1.9.2";
const release = "https://github.com/ggml-org/whisper.cpp/releases/download/" + tag + "/";
const src = "https://raw.githubusercontent.com/ggml-org/whisper.cpp/" + tag + "/";
const models = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";
const flags = { cwd: root, windowsHide: true, stdio: "inherit" };
fs.mkdirSync(cache, { recursive: true });

async function asset(url, name, digest) {
  const file = path.join(cache, name);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = file + ".part";
  const existing = fs.existsSync(file);
  if (!existing) {
    console.log("Downloading", name);
    const response = await fetch(url);
    if (!response.ok || !response.body) throw Error("Download failed for " + name);
    await pipeline(response.body, fs.createWriteStream(temp));
  }
  if (digest) {
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(existing ? file : temp)) hash.update(chunk);
    if (hash.digest("hex") !== digest.toLowerCase()) throw Error("Invalid SHA256 for " + file);
  }
  if (!existing) fs.renameSync(temp, file);
  return file;
}

function unpack(file, name) {
  const dir = path.join(cache, name);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xf", file, "-C", dir], flags);
  return dir;
}
function copy(file, to, name = path.basename(file)) {
  fs.mkdirSync(to, {recursive: true});
  fs.copyFileSync(file, path.join(to, name));
}

const headers = "headers-" + tag;
for (const [file, digest] of Object.entries({
  "whisper.h": "a7d19f7feb5be52426628ff07e0602de28a30dc4312d0d0603e1e536753f76dd",
  "ggml.h": "c65c30fdb4dce95eac71c26bb38ae8423fbc80d79db91d2b2ffaea8c4e46276a",
  "ggml-cpu.h": "316279e004cdeb8e6ef78599acb602bf79a8abdf897fed9fd1914808c1518c6e",
  "ggml-backend.h": "a620e815b43a44cc72d5f216629a3a91980335b61bc37eb6b2d0813368c3704f",
  "ggml-alloc.h": "94e4cd069b9313b2ceb35dacec901981e0bb478d8bb31035b7126be091998c23",
})) {
  await asset(src + (file === "whisper.h" ? "" : "ggml/") + "include/" + file, headers + "/" + file, digest);
}
const helper = path.join(cache, "saykite-speech.exe");
const args = ["cc", "-Os", "-target", "x86_64-windows-gnu", "-s", "-I", path.join(cache, headers),
  "native/speech-worker.c", "-o", helper];
if (process.env.ZIG) execFileSync(process.env.ZIG, args, flags);
else execFileSync("uv", ["run", "--no-project", "--with", "ziglang==0.14.1", "python", "-m", "ziglang", ...args], flags);

async function stage(gpu) {
  const target = path.join(root, "vendor", gpu ? "whisper-cuda" : "whisper");
  const base = gpu ? "whisper-cublas-11.8.0-bin-x64" : "whisper-bin-x64";
  const zip = await asset(release + base + ".zip", base + "-" + tag + ".zip", gpu
    ? "1776668730f5594a0b15f930225779e863dd8280397f9ee7c6e47ccf82bbb203"
    : "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a");
  const dir = path.join(unpack(zip, (gpu ? "cuda-" : "unpacked-") + tag), "Release");
  for (const file of fs.readdirSync(dir)) {
    if (/^(?:ggml.*|whisper|cudart64_110)\.dll$/i.test(file)) copy(path.join(dir, file), target);
  }
  copy(helper, target);
  copy(await asset(src + "LICENSE", "whisper-license-" + tag,
    "94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d"), target, "whisper-LICENSE.txt");
  const model = gpu ? "ggml-small.en-q5_1.bin" : "ggml-base.en.bin";
  copy(await asset(models + model, model, gpu
    ? "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30"
    : "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002"), target);
  if (gpu) {
    const wheel = "nvidia_cublas_cu11-11.11.3.6-py3-none-win_amd64.whl";
    const archive = await asset("https://files.pythonhosted.org/packages/0b/1d/7a78cd36fd5e3da4021b3ac2c2c8b2651dd72345b7c3ecc0d3e051884f50/" + wheel,
      wheel, "6ab12b1302bef8ac1ff4414edd1c059e57f4833abef9151683fb8f4de25900be");
    const vendor = unpack(archive, "cublas-11");
    for (const dll of ["cublas64_11.dll", "cublasLt64_11.dll"]) copy(path.join(vendor,"nvidia","cublas","bin",dll), target);
    copy(path.join(vendor,"nvidia_cublas_cu11-11.11.3.6.dist-info","License.txt"), target, "cublas-LICENSE.txt");
  }
  console.log("Staged", model, "and persistent worker.");
}

await stage(false);
if (process.argv.includes("--cuda")) await stage(true);
