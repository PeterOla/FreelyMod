import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { speechDirectory } from "./paths.js";

interface Request {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  deadline: NodeJS.Timeout;
}

// One process, model and context per device. Each PCM buffer is paired with
// the next response. A broken pipe invalidates the entire queue, never a single
// response that could then be mistakenly attributed to the following question.
class Worker {
  private readonly process: ChildProcessWithoutNullStreams;
  private readonly queue: Request[] = [];
  private readonly startup: NodeJS.Timeout;
  ready = false;
  closed = false;

  constructor(dir: string, gpu: boolean) {
    const model = gpu ? "ggml-small.en-q5_1.bin" : "ggml-base.en.bin";
    this.process = spawn(path.join(dir, "saykite-speech.exe"), [model, gpu ? "gpu" : "cpu"], {
      cwd: dir, windowsHide: true, stdio: "pipe",
    });
    this.startup = setTimeout(() => this.close(), gpu ? 90000 : 15000).unref();
    this.process.once("error", () => this.close());
    this.process.once("close", () => this.close());
    this.process.stdin.on("error", () => this.close());
    this.process.stderr.resume(); // Don't retain native diagnostics or audio.
    createInterface({ input: this.process.stdout }).on("line", line => {
      if (this.closed) return;
      if (line === "SK1 ready") {
        clearTimeout(this.startup);
        this.ready = true;
      } else if (line.startsWith("SK1 text ") || line === "SK1 error") {
        const next = this.queue.shift();
        if (!next) return this.close();
        clearTimeout(next.deadline);
        if (line === "SK1 error") next.reject(new Error("Speech recognition failed."));
        else next.resolve(line.slice(9).trim());
      }
    });
  }

  run(pcm: Buffer): Promise<string> {
    if (this.closed || this.queue.length >= 8) return Promise.reject(new Error("Speech worker unavailable."));
    return new Promise((resolve, reject) => {
      const data = Buffer.allocUnsafe(pcm.length + 4);
      data.writeUInt32LE(pcm.length);
      pcm.copy(data, 4);
      const deadline = setTimeout(() => this.close(), 30000).unref();
      this.queue.push({ resolve, reject, deadline });
      this.process.stdin.write(data);
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    clearTimeout(this.startup);
    this.process.stdin.destroy();
    this.process.kill();
    for (const job of this.queue.splice(0)) {
      clearTimeout(job.deadline);
      job.reject(new Error("Speech worker stopped."));
    }
  }
}

export class Recognizer {
  private gpu?: Worker;
  private cpu?: Worker;
  private stopped = false;
  private readonly dir = speechDirectory();

  constructor() {
    const cuda = path.join(this.dir, "cuda");
    if (process.env.SAYKITE_CPU_ONLY !== "1" && existsSync(path.join(cuda, "saykite-speech.exe"))) {
      this.gpu = new Worker(cuda, true);
    } else {
      this.cpu = new Worker(this.dir, false);
    }
  }

  get device() { return this.gpu?.ready ? "cuda" : "cpu"; }

  async transcribe(pcm: Buffer): Promise<string> {
    if (this.gpu?.ready) {
      try { return await this.gpu.run(pcm); }
      catch { this.gpu.close(); }
    }
    if (this.stopped) throw new Error("Recognition stopped.");
    if (!this.cpu || this.cpu.closed) this.cpu = new Worker(this.dir, false);
    return this.cpu.run(pcm);
  }

  stop() {
    this.stopped = true;
    this.gpu?.close();
    this.cpu?.close();
  }
}
