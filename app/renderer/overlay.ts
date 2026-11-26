import { marked } from "marked";
import { wireChrome } from "./chrome.js";

const api = window.freelymod;
wireChrome();

const messages = document.getElementById("messages")!;
const emptyState = document.getElementById("emptyState");
const askForm = document.getElementById("askForm") as HTMLFormElement;
const askInput = document.getElementById("askInput") as HTMLInputElement;
const copyBtn = document.getElementById("copyBtn")!;

let currentText = "";
let currentEntry: HTMLElement | null = null;

function append(className: string): HTMLElement {
  emptyState?.remove();
  const el = document.createElement("div");
  el.className = className;
  messages.appendChild(el);
  return el;
}

function scrollDown(): void {
  messages.scrollTop = messages.scrollHeight;
}

function render(): void {
  if (!currentEntry) return;
  currentEntry.innerHTML = marked.parse(currentText, { async: false });
  scrollDown();
}

api.onBus((message) => {
  if (message.type === "ai-chunk") {
    if (!currentEntry) {
      currentText = "";
      currentEntry = append("message-entry");
    }
    currentText += message.content;
    render();
  } else if (message.type === "ai-done") {
    currentEntry = null;
    currentText = "";
  } else if (message.type === "question") {
    append("question-entry").textContent = message.content;
    scrollDown();
  } else if (message.type === "error") {
    append("error-entry").textContent = message.content;
    scrollDown();
  } else if (message.type === "session-reset") {
    currentEntry = null;
    currentText = "";
    askInput.value = "";
    if (emptyState) messages.replaceChildren(emptyState);
    else messages.replaceChildren();
  }
});

askForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const question = askInput.value.trim();
  if (!question) return;
  askInput.value = "";
  api.ask(question);
});

document.getElementById("shotBtn")?.addEventListener("click", () => {
  const question = askInput.value.trim();
  askInput.value = "";
  api.screenshot(question);
});

document.getElementById("newBtn")?.addEventListener("click", () => api.newSession());
document.getElementById("settingsBtn")?.addEventListener("click", () => api.openSettings());

copyBtn.addEventListener("click", async () => {
  const entries = messages.querySelectorAll<HTMLElement>(".message-entry");
  if (!entries.length) return;
  const text = Array.from(entries, (e) => e.innerText.trim()).join("\n\n");
  try {
    await navigator.clipboard.writeText(text);
    copyBtn.classList.add("copied");
    copyBtn.textContent = "Copied";
    setTimeout(() => {
      copyBtn.classList.remove("copied");
      copyBtn.textContent = "Copy";
    }, 2000);
  } catch {
    // Clipboard refused; leave the button as it was.
  }
});
