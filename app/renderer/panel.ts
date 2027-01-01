import { icon } from "./icons.js";
import type { AudioSourceMode } from "../shared.js";

const api = window.saykite;
const listener = document.getElementById("listener")!;
const transcripts = document.getElementById("transcripts")!;
const transcriptBtn = document.getElementById("transcriptBtn")!;
const pause = document.getElementById("pauseBtn")!;
const status = document.getElementById("statusLabel")!;
const detail = document.getElementById("statusDetail")!;
const canvas = document.getElementById("waveform") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const labels = { starting: "Starting…", listening: "Listening", paused: "Paused", error: "Audio error" };
const sources = { system: "Computer audio", mic: "Microphone", both: "Computer + mic" };

export function setSource(source: AudioSourceMode): void {
  document.getElementById("sourceLabel")!.textContent = sources[source];
}

// Draw a short history of input peaks at the rate of incoming audio blocks.
const peaks = Array<number>(13).fill(0);
function draw(level: number): void {
  peaks.shift();
  peaks.push(Math.min(1, Math.sqrt(level * 6)));
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = getComputedStyle(status).color;
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  peaks.forEach((peak, i) => {
    const height = 1 + peak * 19;
    ctx.moveTo(i * 8 + 2, 24 - height);
    ctx.lineTo(i * 8 + 2, 24 + height);
  });
  ctx.stroke();
}

export function wirePanel(): void {
  pause.addEventListener("click", () => api.toggleListening());
  transcriptBtn.addEventListener("click", () => {
    transcripts.hidden = !transcripts.hidden;
    transcriptBtn.setAttribute("aria-expanded", String(!transcripts.hidden));
    transcripts.scrollTop = transcripts.scrollHeight;
  });
  api.onBus((message) => {
    switch (message.type) {
      case "transcript": {
        const follow = transcripts.scrollHeight - transcripts.scrollTop - transcripts.clientHeight < 20;
        const entry = document.createElement("p");
        entry.textContent = message.content;
        transcripts.append(entry);
        if (follow) transcripts.scrollTop = transcripts.scrollHeight;
        break;
      }
      case "session-reset":
        transcripts.replaceChildren();
        break;
      case "level":
        draw(message.value);
        break;
      case "status":
        listener.dataset.state = message.state;
        status.textContent = labels[message.state];
        document.getElementById("compactStatus")!.textContent = status.textContent;
        pause.querySelector("span")!.textContent = message.listening ? "Pause" : "Resume";
        icon(pause.querySelector("svg")!, message.listening ? "pause" : "play");
        detail.textContent = message.detail;
        detail.hidden = !message.detail;
        peaks.fill(0);
        draw(0);
        break;
    }
  });
  api.requestStatus();
}
