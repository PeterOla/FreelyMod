import DOMPurify from "dompurify";
import { marked } from "marked";
import "./capture.js";
import { wireChrome } from "./chrome.js";
import { icon, loadIcons } from "./icons.js";
import { wirePanel } from "./panel.js";
import { closeSettings, wireSettings } from "./settings.js";
import { wireScreen } from "./screen.js";
import { wireSession } from "./session.js";
import { wireHistory } from "./history.js";

const api = window.saykite;
const messages = document.getElementById("messages")!;
const empty = document.getElementById("emptyState")!;
const askForm = document.getElementById("askForm") as HTMLFormElement;
const askInput = document.getElementById("askInput") as HTMLTextAreaElement;
const send = document.getElementById("sendBtn") as HTMLButtonElement;
const copy = document.getElementById("copyBtn") as HTMLButtonElement;
const collapse = document.getElementById("minBtn")!;
const replies = new Map<number, { element: HTMLElement; text: string }>();

loadIcons();
wireChrome();
wireSettings();
wirePanel();
wireSession();
wireHistory(renderAnswer);

function sizeChanged(): void {
  const small = innerHeight < 80;
  icon(collapse.querySelector("svg")!, small ? "expand" : "minus");
  collapse.title = small ? "Expand" : "Collapse";
  collapse.setAttribute("aria-label", collapse.title);
}
window.addEventListener("resize", sizeChanged);
sizeChanged();

function append(className: string, content = ""): HTMLElement {
  empty.remove();
  const el = document.createElement("div");
  el.className = className;
  el.textContent = content;
  messages.append(el);
  return el;
}

function startReply(id: number, question = "") {
  const group = append("answer-group");
  const label = document.createElement("div");
  label.className = "question-entry";
  label.textContent = question.trim() || "Spoken question";
  label.title = label.textContent;
  group.append(label);
  const element = document.createElement("div");
  element.className = "pending";
  element.textContent = "Thinking…";
  group.append(element);
  const reply = { element, text: "" };
  replies.set(id, reply);
  return reply;
}

function clearInput(): void {
  askInput.value = "";
  send.disabled = true;
}

function renderAnswer(element: HTMLElement, text: string) {
  const html = marked.parse(text, { async: false });
  // Treat all provider output as untrusted. Keep text formatting only.
  element.replaceChildren(DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ["p", "br", "strong", "em", "blockquote", "ul", "ol", "li", "pre", "code",
      "del", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td"],
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
  }) ?? text);
}

api.onBus((message) => {
  if (message.type !== "session-reset" && message.type !== "question" && message.type !== "ai-chunk" &&
      message.type !== "ai-done" && message.type !== "error") return;
  const follow = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 42;
  const id = message.type === "session-reset" ? 0 : message.id ?? 0;
  switch (message.type) {
    case "question":
      startReply(id, message.content);
      break;
    case "ai-chunk": {
      const reply = replies.get(id) ?? startReply(id);
      reply.text += message.content;
      reply.element.className = "message-entry";
      renderAnswer(reply.element, reply.text);
      copy.disabled = false;
      break;
    }
    case "error": {
      const reply = replies.get(id);
      const error = document.createElement("div");
      error.className = "error-entry";
      error.textContent = message.content;
      error.setAttribute("role", "alert");
      if (reply) {
        if (reply.text) reply.element.after(error);
        else reply.element.replaceWith(error);
      } else {
        empty.remove();
        messages.append(error);
      }
      replies.delete(id);
      break;
    }
    case "ai-done": {
      const reply = replies.get(id);
      if (reply && !reply.text) reply.element.textContent = "No reply received. Try asking again.";
      replies.delete(id);
      break;
    }
    case "session-reset":
      replies.clear();
      messages.replaceChildren(empty);
      clearInput();
      copy.disabled = true;
      closeSettings();
      break;
  }
  if (follow || (message.type === "question" && message.content)) messages.scrollTop = messages.scrollHeight;
});

askInput.addEventListener("input", () => { send.disabled = !askInput.value.trim(); });
askInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    askForm.requestSubmit();
  }
});
askForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const question = askInput.value.trim();
  if (!question) return;
  api.ask(question);
  clearInput();
  askInput.focus();
});
wireScreen(askInput, clearInput);

let resetCopy: number;
copy.addEventListener("click", async () => {
  const entries = messages.querySelectorAll<HTMLElement>(".message-entry");
  const text = Array.from(entries, (entry) => entry.innerText.trim()).join("\n\n");
  const caption = copy.querySelector("span")!;
  const image = copy.querySelector("svg")!;
  clearTimeout(resetCopy);
  try {
    await navigator.clipboard.writeText(text);
    icon(image, "check");
    caption.textContent = "Copied";
  } catch {
    caption.textContent = "Copy failed";
  }
  resetCopy = window.setTimeout(() => {
    icon(image, "copy");
    caption.textContent = "Copy";
  }, 1800);
});
