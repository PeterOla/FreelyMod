import { wireChrome } from "./chrome.js";

const api = window.freelymod;
wireChrome();

const root = document.getElementById("root")!;
const transcripts = document.getElementById("transcripts")!;
const statusLabel = document.getElementById("statusLabel")!;
const statusDetail = document.getElementById("statusDetail")!;
const pauseBtn = document.getElementById("pauseBtn")!;

let active = false;
let level = 0;

function appendTranscript(content: string, isError = false): void {
  const entry = document.createElement("div");
  entry.className = isError ? "transcript-entry error" : "transcript-entry";
  entry.textContent = content;
  transcripts.appendChild(entry);
  transcripts.scrollTop = transcripts.scrollHeight;
}

const LABELS = {
  starting: "Starting…",
  listening: "Listening…",
  paused: "Paused",
  error: "Cannot hear audio",
} as const;

api.onBus((message) => {
  if (message.type === "transcript") {
    appendTranscript(message.content);
  } else if (message.type === "error" && message.content.startsWith("Transcription failed")) {
    appendTranscript(message.content, true);
  } else if (message.type === "session-reset") {
    transcripts.replaceChildren();
  } else if (message.type === "level") {
    level = Math.max(message.value, level * 0.6);
  } else if (message.type === "status") {
    active = message.state === "listening";
    root.classList.toggle("paused", message.state === "paused" || message.state === "starting");
    root.classList.toggle("errored", message.state === "error");
    statusLabel.textContent = LABELS[message.state];
    statusDetail.textContent = message.detail;
    pauseBtn.textContent = message.listening ? "Pause" : "Resume";
  }
});

pauseBtn.addEventListener("click", () => api.toggleListening());
document.getElementById("newBtn")?.addEventListener("click", () => api.newSession());
api.requestStatus();

// Bars follow the real input level, so a flat line means nothing is being heard.
const canvas = document.getElementById("waveform") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const phases = [0.0, 0.1, 0.2, 0.15, 0.3, 0.05, 0.25, 0.35, 0.1, 0.2, 0.4, 0.15, 0.05];

function draw(): void {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const t = (performance.now() / 1000) * 5.71;
  const loudness = active ? Math.min(1, level * 12) : 0;
  level *= 0.92;
  phases.forEach((phase, i) => {
    const wobble = 0.6 + 0.4 * Math.sin(t + phase * Math.PI * 2);
    const h = 3 + (canvas.height - 3) * loudness * wobble;
    ctx.fillStyle = active ? "#E8A44A" : "#777";
    ctx.fillRect(i * 6, canvas.height - h, 3, h);
  });
  requestAnimationFrame(draw);
}
draw();
