import { closeSettings } from "./settings.js";
import { sessionFocus } from "../../src/services/interview.js";

const api = window.saykite;
const dialog = document.getElementById("sessionDialog") as HTMLDialogElement;
const form = document.getElementById("sessionForm") as HTMLFormElement;
const input = document.getElementById("contextInput") as HTMLTextAreaElement;
const context = document.getElementById("contextBtn")!;
const save = document.getElementById("applyContext") as HTMLButtonElement;
let starting = false;

function showFocus() {
  const focus = sessionFocus(input.value);
  document.getElementById("focusHint")!.textContent = focus?.topic
    ? "Interview focus · " + focus.topic
    : "Paste your notes in any format. Include the experience you want to emphasize.";
}

function markContext(text: string): void {
  const active = !!text.trim();
  context.classList.toggle("active", active);
  context.querySelector("span")!.textContent = active ? "Context added" : "Context";
}

async function open(start: boolean): Promise<void> {
  if (dialog.open) return;
  closeSettings();
  const current = await api.getContext();
  starting = start;
  input.value = start ? "" : current.text;
  showFocus();
  document.getElementById("backgroundName")!.textContent = current.cvName
    ? "Saved background included · " + current.cvName
    : "No CV added. Add one in Settings at any time.";
  document.getElementById("sessionHeading")!.textContent = start ? "New session" : "Session context";
  document.getElementById("sessionInfo")!.textContent = start
    ? "Start with a clear overlay. You can review previous questions, notes and replies in Session history."
    : "Changing the notes starts fresh for follow-ups. Earlier answers stay visible.";
  save.textContent = start ? "Start session" : "Save context";
  dialog.showModal();
  input.focus();
}

export function wireSession(): void {
  input.addEventListener("input", showFocus);
  context.addEventListener("click", () => void open(false));
  document.getElementById("newBtn")!.addEventListener("click", () => void open(true));
  document.getElementById("dismissContext")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { input.value = ""; showFocus(); });
  api.onBus(message => {
    if (message.type === "prepare-session") void open(true);
    if (message.type === "session-reset") void api.getContext().then(({ text }) => markContext(text));
    if (message.type === "open-settings") dialog.close();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = input.value.trim();
    save.disabled = true;
    try {
      if (starting) await api.newSession(text);
      else await api.saveContext(text);
      markContext(text);
      dialog.close();
    } finally {
      save.disabled = false;
    }
  });
}
