import type { HistoryItem, SavedReply, SavedSession } from "../shared.js";
import { dateLabel, duration, median, referenceLabel, reviewText, sources, timeLabel, timingLabel } from "../review.js";

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const api = window.saykite;
const dialog = el<HTMLDialogElement>("historyDialog");
const body = el("historyBody");
const back = el("historyBack");
const copy = el("copyHistory");
const remove = el("deleteHistory");
const cancel = el("cancelDelete");
const status = el("retentionStatus");
const heading = el("historyHeading");
const error = el("historyError");

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const result = document.createElement(tag);
  result.className = className;
  result.textContent = text;
  return result;
}

function disclosure(label: string, text: string) {
  const details = node("details");
  details.append(node("summary", "", label), node("p", "review-text", text));
  return details;
}

function countLabel(n: number, what: string) {
  return n + " " + what + (n === 1 ? "" : "s");
}

function historyRow(item: HistoryItem) {
  const row = node("button", "history-row");
  const meta = node("span", "history-meta", dateLabel(item.startedAt));
  if (item.current) meta.append(node("span", "history-badge", "Current"));
  const stats = [countLabel(item.count, "question")];
  if (item.firstMs !== null) stats.push("Median first text " + duration(item.firstMs));
  if (item.issues) stats.push(countLabel(item.issues, "issue"));
  row.append(meta, node("strong", "", item.title), node("span", "history-stats", stats.join("  ·  ")));
  return row;
}

type Render = (element: HTMLElement, text: string) => void;
function replyCard(s: SavedSession, reply: SavedReply, render: Render) {
  const card = node("article", "review-reply");
  const meta = node("div", "history-meta");
  meta.append(node("span", "history-badge", sources[reply.source]), node("span", "", timeLabel(reply.startedAt)),
    node("span", "references", referenceLabel(reply)));
  const answer = node("div", "message-entry");
  render(answer, reply.answer);
  card.append(meta, node("h2", "", reply.question || "Screenshot without a typed question"), answer);
  if (reply.state !== "complete") {
    card.append(node("p", reply.state === "pending" ? "hint" : "history-problem",
      reply.error || (reply.state === "pending" ? "Answer in progress. Refresh to update." : "Interrupted")));
  }
  const details = node("details", "review-timing");
  const summary = node("summary", "", timingLabel(reply));
  const prep = reply.source === "speech" ? "Speech processing" : reply.source === "screen" ? "Screen preparation" : "Preparation";
  const wait = reply.firstMs === null ? "" : " · Request to first text " + duration(Math.max(0, reply.firstMs - reply.preparationMs));
  details.append(summary, node("p", "", prep + " " + duration(reply.preparationMs) + wait),
    node("p", "", reply.model + (reply.source === "speech" ? " · " + reply.speed + " timing" : "")));
  if (reply.route) details.append(node("p", "", reply.route));
  if (reply.noteIndex !== null) {
    details.append(node("p", "review-text", "Notes used\n" + s.notes[reply.noteIndex]));
  }
  for (const ref of reply.references ?? []) {
    details.append(node("p", "review-text", ref.title + "\n" + ref.url));
  }
  card.append(details);
  return card;
}

function review(s: SavedSession, render: Render) {
  const top = node("section", "history-overview");
  top.append(node("p", "", dateLabel(s.startedAt)));
  const stats = node("div", "review-metrics");
  function metric(label: string) {
    const item = node("div");
    const number = node("strong");
    item.append(number, node("span", "", label));
    stats.append(item);
    return number;
  }
  const count = metric("Questions");
  const first = metric("First text");
  const total = metric("Complete");
  top.append(stats);
  const method = disclosure("How median times are measured",
    "Medians include completed answers only. The clock starts at Send, Screen or the estimated end of speech. First text measures the first words received. Expand an answer’s timing to see preparation, model and notes.");
  const data = node("div", "review-context");
  data.append(method);
  if (s.notes.length) data.append(disclosure("Session notes",
    s.notes.map((note, i) => (s.notes.length > 1 ? "Version " + (i + 1) + "\n" : "") + (note || "(cleared)")).join("\n\n")));
  if (s.transcript.length) data.append(disclosure("Transcript",
    s.transcript.map(t => timeLabel(t.at) + "   " + t.text).join("\n\n")));
  body.append(top, data);
  for (const e of s.errors) body.append(node("p", "history-problem", timeLabel(e.at) + " · " + e.text));
  if (!s.replies.length) {
    body.append(node("p", "hint", "No questions in this session."));
    return;
  }

  const filters = node("div", "review-filters");
  const cards = node("section");
  const options: [string, SavedReply[]][] = [["All", s.replies]];
  for (const source of ["speech", "screen", "typed"] as const) {
    const group = s.replies.filter(r => r.source === source);
    if (group.length && group.length < s.replies.length) options.push([sources[source], group]);
  }
  const issues = s.replies.filter(r => r.state === "failed" || r.state === "interrupted");
  if (issues.length) options.push(["Issues", issues]);
  function select(index: number) {
    const replies = options[index]![1];
    Array.from(filters.children).forEach((btn, i) => btn.setAttribute("aria-pressed", String(index === i)));
    count.textContent = String(replies.length);
    first.textContent = duration(median(replies, "firstMs"));
    total.textContent = duration(median(replies, "totalMs"));
    cards.replaceChildren(...replies.map(r => replyCard(s, r, render)));
  }
  if (options.length > 1) {
    options.forEach(([label], i) => {
      const filter = node("button", "", label);
      filter.onclick = () => select(i);
      filters.append(filter);
    });
    body.append(filters);
  }
  select(0);
  body.append(cards);
}

export function wireHistory(render: Render) {
  let selected: HistoryItem | undefined;
  let session: SavedSession | undefined;
  let generation = 0;
  let copyTimer: number;
  const caption = copy.querySelector("span")!;
  function notice(text = "") {
    error.hidden = !text;
    error.textContent = text;
  }

  function confirmDelete(confirm: boolean) {
    cancel.hidden = !confirm;
    remove.textContent = confirm ? "Delete permanently" : "Delete session";
    copy.hidden = !session || confirm;
    if (confirm) cancel.focus();
  }

  async function show(item?: HistoryItem) {
    const id = ++generation;
    const oldScroll = selected?.id === item?.id ? body.scrollTop : 0;
    selected = item;
    session = undefined;
    notice();
    confirmDelete(false);
    clearTimeout(copyTimer);
    caption.textContent = "Copy review";
    back.hidden = !item;
    remove.hidden = status.hidden = true;
    heading.textContent = item ? "Session review" : "Session history";
    body.replaceChildren(node("p", "hint", "Loading sessions…"));
    try {
      if (item) {
        const result = await api.getHistory(item.id);
        if (id !== generation) return;
        session = result;
        body.replaceChildren();
        review(result, render);
        status.hidden = !item.current;
        status.textContent = item.current ? "Current session" : "";
        remove.hidden = item.current;
        copy.hidden = false;
      } else {
        const list = await api.listHistory();
        if (id !== generation) return;
        notice(list.warning);
        body.replaceChildren();
        if (!list.items.length) {
          const empty = node("div", "empty-state");
          empty.append(node("h1", "", "No sessions yet"),
            node("p", "", "Your first question, transcript or saved note will start a local history entry."));
          body.append(empty);
        }
        for (const entry of list.items) {
          const row = historyRow(entry);
          row.onclick = () => void show(entry);
          body.append(row);
        }
        status.hidden = false;
        status.textContent = list.autoDelete ? "On this PC  ·  Auto-delete after 30 days" : "On this PC  ·  Auto-delete off";
      }
      body.scrollTop = oldScroll;
    } catch {
      body.replaceChildren();
      notice("This session is unavailable. Refresh the list and try again.");
    }
  }

  function open() {
    dialog.showModal();
    void show();
  }
  el("historyBtn").onclick = el("reviewHistory").onclick = open;
  el("closeHistory").onclick = () => dialog.close();
  el("refreshHistory").onclick = () => void show(selected);
  back.onclick = () => void show();
  dialog.onclose = () => {
    generation++;
    selected = session = undefined;
    body.replaceChildren();
    clearTimeout(copyTimer);
  };
  api.onBus(event => {
    if (dialog.open && ["prepare-session", "session-reset", "open-settings"].includes(event.type)) dialog.close();
  });
  copy.onclick = async () => {
    if (!session) return;
    clearTimeout(copyTimer);
    try {
      await navigator.clipboard.writeText(reviewText(session));
      caption.textContent = "Copied";
    } catch { caption.textContent = "Copy failed"; }
    copyTimer = window.setTimeout(() => { caption.textContent = "Copy review"; }, 1800);
  };
  cancel.onclick = () => confirmDelete(false);
  remove.onclick = async () => {
    if (!session || selected?.current) return;
    if (cancel.hidden) return confirmDelete(true);
    const id = generation;
    try {
      await api.deleteHistory(session.id);
      if (generation === id) await show();
    } catch {
      confirmDelete(false);
      notice("Could not delete this session.");
    }
  };
}
