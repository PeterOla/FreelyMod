import type { SavedReply, SavedSession } from "./shared.js";

export const sources = { typed: "Typed", screen: "Screen", speech: "Speech" };
export const dateLabel = (at: number) => new Date(at).toLocaleString(undefined, {
  month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
});
export const timeLabel = (at: number) => new Date(at).toLocaleTimeString(undefined, {
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});
export function duration(ms: number | null) {
  if (ms === null) return "—";
  return ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(2) + " s";
}

export function median(replies: SavedReply[], key: "firstMs" | "totalMs") {
  const times = replies.flatMap(r => r.state === "complete" && r[key] !== null ? [r[key]] : [])
    .sort((a, b) => a - b);
  if (!times.length) return null;
  return Math.round((times[Math.floor(times.length / 2)]! + times[Math.floor((times.length - 1) / 2)]!) / 2);
}

export function referenceLabel(r: SavedReply) {
  if (r.references?.length) return "Local reference";
  return [r.priorTurns ? r.priorTurns + (r.priorTurns === 1 ? " prior turn" : " prior turns") : "",
    r.cvIncluded ? "CV" : "", r.noteIndex !== null ? "Notes" : ""].filter(Boolean).join(" + ") || "No context";
}

export function timingLabel(r: SavedReply) {
  const end = r.state === "complete" ? "Complete" : "Elapsed";
  return "First text " + duration(r.firstMs) + "  ·  " + end + " " + duration(r.totalMs);
}

export function reviewText(s: SavedSession): string {
  const lines = [
    "Saykite session • " + dateLabel(s.startedAt),
    "Medians • first text " + duration(median(s.replies, "firstMs")) +
      " • complete " + duration(median(s.replies, "totalMs")),
    "Timed from Send or the estimated end of speech, including preparation.",
  ];
  s.notes.forEach((note, i) => lines.push("", "Notes " + (i + 1), note || "(cleared)"));
  for (const r of s.replies) {
    lines.push("", timeLabel(r.startedAt) + " • " + sources[r.source] + " • " + r.state,
      [r.model, r.source === "speech" ? r.speed + " timing" : "", referenceLabel(r) +
        (r.noteIndex === null ? "" : " " + (r.noteIndex + 1))].filter(Boolean).join(" • "),
      "Preparation " + duration(r.preparationMs) + " • " + timingLabel(r),
      r.question || "Screenshot without a typed question", r.answer);
    if (r.route) lines.push("Model selection · " + r.route);
    if (r.error) lines.push(r.error);
    for (const ref of r.references ?? []) lines.push(ref.title + " · " + ref.url);
  }
  if (s.errors.length) lines.push("", "Session errors", ...s.errors.map(e => timeLabel(e.at) + "  " + e.text));
  if (s.transcript.length) lines.push("", "Transcript", ...s.transcript.map(t => timeLabel(t.at) + "  " + t.text));
  return lines.join("\n");
}
