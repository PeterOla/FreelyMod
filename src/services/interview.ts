// Interpret the whole turn, never individual partial transcripts. The raw
// Whisper text stays available for review alongside the corrected question.
export function correctSpeech(input: string): string {
  let text = input.replace(/\s+/g, " ").trim();
  if (/\b(?:shred|shredd?ing|random|algorithm|PRNG|entropy)\b/i.test(text)) {
    text = text.replace(/\bgn use red\b/gi, "GNU shred")
      .replace(/\b(?:g\s*(?:and|&|n)\s*u|g[\s.-]+n[\s.-]+u|gnu|ganu|ginoo|ganoo|new|canoe)\s+(?:shred|shredder|shred command)\b/gi,
      m => /^new /i.test(m) && !/\b(?:algorithm|random source|coreutils)\b/i.test(text) ? m : "GNU shred")
      .replace(/\b(?:suderandum|sudorandom|pursuit a random|s[uoa]+do[\s-]?random|suit[ao][\s-]?random|pseudo[\s-]?rand[ou]m)\b/gi, "pseudorandom");
  }
  if (/\b(?:coding agent|coding assistant|coding tools?|ai coding|agentic coding|codex|claude code)\b/i.test(text)) {
    text = text.replace(/\b(?:codecs|co-?dex|code x|code decks)\b/gi, "Codex")
      .replace(/\b(?:cloud code|clawd code|claud code|claude code)\b/gi, "Claude Code");
  }
  if (/\b(?:python|PEP|enhancement proposal)\b/i.test(text) && /\b(?:module|modules|removal|standard library)\b/i.test(text)) {
    text = text.replace(/\b(?:c[- ]?gee(?:[- ]?i)?|c[. -]*g[. -]*i|ziggy)\b/gi, "cgi")
      .replace(/\b(?:i[. -]*m[. -]*g[. -]*h[. -]*d[. -]*r|image (?:header|h d r))\b/gi, "imghdr");
    // An unidentified module isn't reliably recoverable from its sound.
    // Drop that fragment only when another concrete identifier survived.
    if (/\bcgi\b/i.test(text)) text = text.replace(/\b(?:m-gooj|mdor)\s+and\s+cgi\s+modules\b/gi, "cgi module");
  }
  if (/\b(?:model|features?|machine learning|classifier|training|python)\b/i.test(text)) {
    text = text.replace(/\b(?:sci[- ]?kit|psychic|sci kit)[ -]learn\b/gi, "scikit-learn")
      .replace(/\bt[. -]*f[. -]*i[. -]*d[. -]*f\b/gi, "TF-IDF")
      .replace(/\bnum pie\b/gi, "NumPy");
  }
  return text;
}

export type SpeechDecision = { action: "answer" | "wait" | "skip"; text: string };

export function spokenQuestion(raw: string): SpeechDecision {
  const text = correctSpeech(raw)
    .replace(/^(?:thank you|thanks|last question|understood|glad to hear (?:it|that)(?:, [\p{L}'-]+)?)[.,:!]+\s+(?=\w)/iu, "")
    .replace(/^(?:thank you|thanks) for (?:explaining|clarifying|sharing|joining|answering)[^?!.]{0,95}[.!]\s+(?=\w)/i, "")
    .replace(/^you(?:'re| are) (?:describing|saying|talking about) [^?.!]+[.!]\s+(?=\w)/i, "");
  const bare = text.replace(/^[\s.,!?]+|[\s.,!?]+$/g, "");
  const skip = (): SpeechDecision => ({ action: "skip", text });
  if (/^(?:happy new year|happy holidays|good (?:morning|afternoon|evening)|hello|hi|hey)(?:[, ]+[\p{L}'-]+)?$/iu.test(bare)) return skip();
  if (/^(?:thanks? (?:for joining(?: me| us)?(?: today)?|for your time)|let['’]s (?:get started|continue)|one moment|just a second|please hold|if (?:so|yes)[, ]+how)$/i.test(bare)) return skip();
  if (!bare || /^(?:(?:ok(?:ay)?|all right|alright|great|good|right|mm[- ]?hmm|uh[- ]?huh|um+|uh+|yeah|yes|sure|thank you|thanks|understood|perfect|got it|sounds good|i see|let['’]s move on)[,!. ]*)+$/i.test(bare)) return skip();
  if (/^(?:(?:okay|thank you|thanks|all right|and)[,. ]+)*(?:(?:my |the |our )?(?:next|first|last|final|one more|another) question(?: is| for you)?|(?:are you )?ready to (?:begin|continue|start))$/i.test(bare)) return skip();
  // Administrative notices don't warrant invented consent or an experience pitch.
  const substantive = /\b(what|how|why|which|when|who|where|describe|explain|tell me|walk me|have you|could you|can you|did you|would you|give me an example|compare|implement|write|calculate)\b/i;
  if (/^(?:you|please|the|and|if|so|um|uh|i|we|your)$/i.test(bare)) return skip();
  // Transcribe the interviewer's acknowledgements, recaps and introductions
  // for review, but don't spend an answer on them. Keep a question that
  // arrives in the same segment, including one without terminal punctuation.
  if (!text.includes("?") && !substantive.test(bare) && (
    /^(?:thank you|thanks) for (?:explaining|clarifying|answering|sharing|joining|confirming|that)\b/i.test(bare) ||
    /^(?:before (?:starting|we (?:start|begin)) (?:the |this |your )?interview|(?:hi|hello|hey)\b.{0,42}\bmy name is|my name is\b.*\b(?:interviewer|recruiter)\b)/i.test(bare) ||
    /^(?:[\p{L}'-]+[, ]+)?you (?:bring|mentioned|described|said|explained|noted|have extensive)\b/iu.test(bare) ||
    /^you(?:'re| are) (?:describing|saying|talking about)\b/i.test(bare)
  )) return skip();
  if (/^before (?:we start|starting).*\brecord(?:ed|ing)\b/i.test(bare) && !substantive.test(bare)) return skip();
  if (/^(?:please (?:be aware|note) that )?(?:this|the|your) (?:interview|assessment|session) (?:is|will be) (?:being )?(?:monitored|recorded)\b/i.test(bare)
      && !substantive.test(bare) && !bare.includes("?")) return skip();
  if (/\b(?:give me (?:a |one )?(?:moment|second|minute)|please (?:wait|hold on)|thank you for your time|pleasure speaking with you|successfully uploaded)\b/i.test(bare)
    && !substantive.test(bare.replace(/(?:to )?see what['’]s next(?: for you)?/gi, ""))) return skip();
  if (/\bare you ready to (?:jump|move|start|begin|continue|proceed|dive)\b/i.test(bare) && !substantive.test(bare)) return skip();
  const completeEnding = /\b(?:proud|aware|part|afraid|in charge|in favor|heard|think) of$/i.test(bare);
  if (!completeEnding && !/[?]$/.test(text) && (/\b(?:can you|would you|could you|i['’]d like to ask|my question is|the difference between|tell me about|walk me through|how (?:do|would) you|when you|which of the following|for example)$/i.test(bare) ||
      (substantive.test(bare) && /\b(?:a|an|the|and|or|of|between|your|to the|for the|using the|in the)$/i.test(bare)))) {
    return { action: "wait", text };
  }
  return { action: "answer", text };
}

// Hold an unfinished clause briefly for its continuation. A fresh question
// or a session change must never inherit a stale fragment.
export class SpeechGate {
  private fragment = "";
  private at = 0;
  reset() { this.fragment = ""; this.at = 0; }
  accept(raw: string, at: number): string {
    const next = spokenQuestion(raw);
    if (next.action === "skip") { this.reset(); return ""; }
    const continues = this.fragment && at - this.at < 12000 &&
      !/^(?:(?:thanks?|thank you)[,. ]+)?(?:why|what|which|how|have you|can you|could you|tell me|describe)\b/i.test(next.text);
    const text = continues ? this.fragment.replace(/[.,]+$/, "") + " " + next.text : next.text;
    this.reset();
    if (next.action === "wait") {
      this.fragment = text.slice(-1500);
      this.at = at;
      return "";
    }
    return text;
  }
}

export { intentOf, type Intent } from "./question-intent.js";

// Extract reference data, not instructions. The full original notes are kept
// for supporting examples. Neither this object nor the CV goes in system text.
export function sessionFocus(notes: string) {
  const lines = notes.split(/\r?\n/).map(s => s.trim().replace(/\\([#*])/g, "$1").replace(/\\$/, "").trim()).filter(Boolean);
  if (!lines.length) return undefined;
  const clean = (s: string) => s.replace(/^[#>*\s-]+/, "").replace(/\*+/g, "").trim();
  // A name on its own before a role or narrative isn't the interview focus.
  const byline = /^[\p{Lu}][\p{L}.'-]*(?:\s+[\p{Lu}][\p{L}.'-]*){1,4}$/u.test(clean(lines[0]!))
    && !/\b(?:engineer|trainer|manager|scientist|analyst|developer|architect|interview|specialist|designer|consultant|learning|science)\b/i.test(lines[0]!)
    && /(?:\s\||^(?:I |I'm |My )|\b(?:engineer|trainer|manager|scientist|analyst|developer|interview|designer)\b)/i.test(clean(lines[1] ?? ""));
  const heading = lines.find(s => /^(?:(?:target |interview )?role|position|interview focus|focus|job title)\s*[:=-]/i.test(clean(s))) ?? lines[byline ? 1 : 0]!;
  const first = clean(heading).replace(/^(?:(?:target |interview )?role|position|interview focus|focus|job title)\s*[:=-]\s*/i, "");
  const topic = first.split(/(?:\s+\||[.!?]\s|\s+##\s)/)[0]!.slice(0,140).trim();
  const examples = lines.filter(s => s !== heading && /\s\|\s/.test(s)).slice(0,4).map(s => clean(s).slice(0,110));
  const evidence = lines.map(clean).filter(s => /\bI (?:built|evaluat\w+|created|used|developed|tested|connected|worked|automated|compared|implemented|led|managed|designed|trained|deployed|maintain\w*)\b/i.test(s)).slice(0,3).map(s => s.slice(0,280));
  const parts = /^(.+?)\s*\(([^)]+)\)$/.exec(topic);
  const discipline = parts?.[2] ?? "";
  const firstProject = examples[0]?.split(/\s+\|/)[0]?.trim() ?? "";
  return { topic, role: parts?.[1] ?? topic, discipline, emphasis: first.slice(0,220), firstProject, examples, evidence };
}

// A target heading alone cannot substantiate "I'm a <job title>". Only
// intercept matching title claims, leaving ordinary introductions streaming.
export async function* frameIntroduction(stream: AsyncGenerator<string>, notes: string) {
  const focus = sessionFocus(notes);
  if (!focus || !/^[\p{L}\d +#&./-]{3,65}$/u.test(focus.role)) {
    yield* stream;
    return;
  }
  const literal = (value: string) => value.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&");
  const title = literal(focus.role);
  const discipline = focus.discipline ? "(?: in " + literal(focus.discipline) + ")?" : "";
  const claim = new RegExp("^\\s*I(?:['’]m| am) an? (?:\\*\\*)?(" + title + discipline + ")(?:\\*\\*)? who (focuses|works|specializes|specialises|builds|evaluates|tests|helps)\\b", "i");
  const frame = (text: string) => text.replace(claim, (_, area: string, verb: string) =>
    "For this **" + area + "** role, I " + (verb === "focuses" ? "focus" : verb.slice(0,-1)));
  let first = true;
  let pending = "";
  for await (const chunk of stream) {
    if (!first) { yield chunk; continue; }
    pending += chunk;
    if (claim.test(pending) || pending.length >= 116 || /[.?!\n]/.test(pending) ||
        (pending.length >= 8 && !/^\s*I(?:['’]m| am) an?\b/i.test(pending))) {
      first = false;
      yield frame(pending);
      pending = "";
    }
  }
  if (pending) yield frame(pending);
}
