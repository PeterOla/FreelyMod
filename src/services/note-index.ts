// Work on the words alone. A transcript, a pasted paragraph and a formatted
// document with the same words should lead to the same context decision.
const filler = new Set(("what which why who how where when was were are have has had does did could would should " +
  "with for from about into through then after before there they their them you your yours myself our the and but can " +
  "please tell explain talk walk give example more this that these those specifically any other next also " +
  "experience project work worked working use used using handle handled manage managed approach make made").split(" "));

function root(word: string) {
  return word.length >= 5 ? word.replace(/(?:ing|ed|s)$/, "") : word;
}

export function terms(text: string) {
  const words = text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const result = new Set<string>();
  for (const word of words) {
    if ((word.length >= 3 || /^\d+$/.test(word)) && !filler.has(word)) result.add(root(word));
  }
  return result;
}

export function overlap(left: Set<string>, right: Set<string>) {
  let n = 0;
  for (const word of left) if (right.has(word)) n++;
  return n;
}

export interface NoteMatch {
  excerpt: string;
  strong: boolean;
}

// Short and ambiguous notes stay intact so the answer model can resolve
// paraphrases in its usual call. For long notes, rank overlapping word
// windows locally, retaining the surrounding evidence and its original order.
export class NoteIndex {
  private windows: { start: number; end: number; keys: Set<string> }[] = [];
  private frequency = new Map<string, number>();

  constructor(readonly source: string) {
    const words = Array.from(source.matchAll(/[\p{L}\d]+/gu));
    for (let i = 0; i < words.length; i += 48) {
      const start = words[i]!.index;
      const end = words[i + 96]?.index ?? source.length;
      const keys = terms(source.slice(start, end));
      for (const key of keys) this.frequency.set(key, (this.frequency.get(key) ?? 0) + 1);
      this.windows.push({ start, end, keys });
      if (end === source.length) break;
    }
  }

  match(keys: Set<string>, topic?: Set<string>): NoteMatch | undefined {
    if (!keys.size || !this.windows.length) return;
    const ranked = [];
    for (const window of this.windows) {
      let score = 0, hits = 0;
      for (const key of keys) {
        if (!window.keys.has(key)) continue;
        hits++;
        score += 1 + Math.log(this.windows.length / this.frequency.get(key)!);
      }
      if (!hits) continue;
      if (topic) score += 0.25 * Math.min(3, overlap(topic, window.keys));
      ranked.push({ ...window, score, hits });
    }
    ranked.sort((a, b) => b.score - a.score);
    const best = ranked[0];
    if (!best) return;
    const strong = (best.hits >= 2 && best.hits * 3 >= keys.size * 2) ||
      (keys.size === 1 && [...keys][0]!.length >= 4);
    if (!strong || this.source.length <= 3200) return { excerpt: this.source, strong };

    const spans: { start: number; end: number }[] = [];
    for (const window of ranked.slice(0, 3).sort((a, b) => a.start - b.start)) {
      if (window.score < 0.55 * best.score) continue;
      const start = Math.max(0, window.start - 180);
      const end = Math.min(this.source.length, window.end + 180);
      const previous = spans.at(-1);
      if (previous && previous.end >= start) previous.end = end;
      else spans.push({ start, end });
    }
    return { excerpt: spans.map(({start, end}) => this.source.slice(start, end)).join("\n…\n"), strong };
  }
}
