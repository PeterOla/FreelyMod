import type { AudioSourceMode, Provider, SettingsState } from "../shared.js";

const api = window.freelymod;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = el<HTMLFormElement>("form");
const provider = el<HTMLSelectElement>("provider");
const apiKey = el<HTMLInputElement>("apiKey");
const keyHint = el<HTMLElement>("keyHint");
const model = el<HTMLInputElement>("model");
const models = el<HTMLDataListElement>("models");
const audioSource = el<HTMLSelectElement>("audioSource");
const micRow = el<HTMLElement>("micRow");
const mic = el<HTMLSelectElement>("mic");
const cvName = el<HTMLElement>("cvName");
const removeCv = el<HTMLButtonElement>("removeCv");
const hideFromCapture = el<HTMLInputElement>("hideFromCapture");
const message = el<HTMLElement>("message");
const save = el<HTMLButtonElement>("save");

// Suggestions only: any model name the provider accepts can be typed in.
const MODELS: Record<Provider, string[]> = {
  openai: ["gpt-5.4-mini", "gpt-5.4-nano", "gpt-5.6-luna"],
  openrouter: ["openai/gpt-5.4-mini", "openai/gpt-5.4-nano", "openai/gpt-5.6-luna"],
  anthropic: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
  gemini: ["gemini-2.0-flash", "gemini-2.5-flash"],
};

let lastSuggested = "";

function say(text: string, isError = false): void {
  message.textContent = text;
  message.classList.toggle("error", isError);
}

function fillModels(): void {
  const list = MODELS[provider.value as Provider] ?? [];
  models.replaceChildren(...list.map((name) => new Option(name, name)));
  // Swap the model only when it is empty, still the suggestion we put there,
  // or a suggestion that belongs to another provider. A typed name is kept.
  const fromAnotherProvider =
    !list.includes(model.value) && Object.values(MODELS).some((names) => names.includes(model.value));
  if (!model.value || model.value === lastSuggested || fromAnotherProvider) {
    model.value = list[0] ?? "";
    lastSuggested = model.value;
  }
}

function showState(state: SettingsState): void {
  keyHint.textContent = state.hasApiKey
    ? `A key is saved${state.keyProtected ? ", encrypted with your Windows account" : ""}. Leave this empty to keep it.`
    : state.keyProtected
      ? "Stored on this computer, encrypted with your Windows account."
      : "Stored on this computer.";
  apiKey.placeholder = state.hasApiKey ? "••••••••" : "Paste your key";
  apiKey.required = !state.hasApiKey;
  cvName.textContent = state.cvName ? `Using ${state.cvName}` : "No file chosen";
  removeCv.hidden = !state.cvName;
  el<HTMLElement>("version").textContent = `Version ${state.version}`;
}

async function fillMics(selected: string): Promise<void> {
  let devices = await navigator.mediaDevices.enumerateDevices();
  if (devices.some((d) => d.kind === "audioinput" && !d.label)) {
    // Names stay hidden until the microphone has been opened once.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      devices = await navigator.mediaDevices.enumerateDevices();
    } catch {
      // No microphone or no permission: fall back to the default entry only.
    }
  }
  const inputs = devices.filter(
    (d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications",
  );
  mic.replaceChildren(
    new Option("System default", ""),
    ...inputs.map((d, i) => new Option(d.label || `Microphone ${i + 1}`, d.deviceId)),
  );
  mic.value = inputs.some((d) => d.deviceId === selected) ? selected : "";
}

function syncMicRow(): void {
  micRow.hidden = audioSource.value === "system";
}

provider.addEventListener("change", fillModels);
audioSource.addEventListener("change", syncMicRow);

el("pickCv").addEventListener("click", async () => {
  const result = await api.pickCv();
  showState(result.state);
  say(result.error, true);
});
removeCv.addEventListener("click", async () => showState(await api.removeCv()));
el("dataDir").addEventListener("click", () => api.openDataDir());

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  save.disabled = true;
  try {
    const state = await api.saveSettings({
      provider: provider.value as Provider,
      model: model.value,
      apiKey: apiKey.value,
      audioSource: audioSource.value as AudioSourceMode,
      micDeviceId: mic.value,
      hideFromCapture: hideFromCapture.checked,
    });
    apiKey.value = "";
    showState(state);
    say("Saved.");
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    say(text.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), true);
  } finally {
    save.disabled = false;
  }
});

void (async () => {
  const state = await api.getSettings();
  provider.value = state.provider || "openai";
  model.value = state.model;
  fillModels();
  audioSource.value = state.audioSource;
  hideFromCapture.checked = state.hideFromCapture;
  syncMicRow();
  showState(state);
  await fillMics(state.micDeviceId);
})();
