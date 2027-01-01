import { NoteIndex, overlap, terms } from "./note-index.js";
import { intentFor } from "./question-intent.js";
import { questionData, type Question } from "./screen-prompt.js";

export interface Exchange { question: string; answer: string }
export interface Thread {
  kind: "follow-up" | "matched" | "mixed";
  topic: string;
  recent: Exchange[];
  useDefault?: true;
}

const change = /\b(?:new topic|new subject|unrelated|different (?:topic|subject|project|question)|switch(?:ing)? (?:gears|topics)|moving on to|in general|generally speaking|without (?:using|referring to) (?:my|your|that))\b/i;
const backward = /\b(?:earlier|previously|(?:which|first|second|third|other|last|next) one|you (?:just )?(?:mentioned|said|described)|in (?:your|that|this) (?:case|project|example)|(?:is|was|could|did|does|would|if|why|about|by|with|for|on|choose|do|approach|implement|use|handle|make|explain) (?:this|these|that|those|it|them)|(?:this|that) (?:\w+ ){0,2}(?:pipeline|project|implementation|solution|system|model|result|method)|(?:it|that|those|them|there)(?=[?.!\s]*$))\b/i;
const short = /^(?:and |but |so |okay[, ]+)*(?:why|how|how so|what next|go on|what happened next|tell me more|(?:can|could|would) you (?:elaborate|clarify|expand|go deeper|be more specific|say more|give .{0,24}example))[\s?!.]*$/i;
const method = /\b(?:how|why) (?:did|do|would|have|could) you\b|\b(?:how (?:was|were|is|are)|what (?:was|were)|walk (?:me|us) through|explain|describe)\b/i;
const definition = /^(?:(?:please|okay|so|and)[, ]+)*(?:define |what (?:is|are) (?:a |an )?|what does .+ mean|how (?:does|do) (?!you ))/i;
const continuing = /^(?:(?:okay|so|well)[, ]+)*(?:and\b|what about\b|how about\b|(?:why|how) did you\b|(?:how|what) (?:was|were) (?:the|your)\b|what happened\b)/i;
const fresh = /\b(?:tell (?:me|us) about your|describe your|what (?:is|are) your|your (?:experience|background) (?:with|in)|walk (?:me|us) through your)\b/i;
const jobRequirement = /\b(?:this|the|our) (?:project|role|job|position|team) (?:requires?|needs?|involves?|calls for|is looking for|will require)\b/i;
const standalone = /\b(?:what does it mean to|(?:is|would|was) it (?:be )?\w+ to|(?:for|in) this (?:job|position|role)|how would you .{0,36}\b(?:a|an) \w+)\b/i;

function compact(text: string, limit: number) {
  return text.replace(/\b(?:sk-|sky_|AIza|Bearer\s+)[\w.-]{10,}/gi, "[redacted]")
    .replace(/data:image\/[\w+.-]+;base64,[\w+/=]+/gi, "[image omitted]")
    .replace(/\s+/g, " ").trim().slice(0, limit);
}

type Refs = { notes: string; cv: string };
interface Turn extends Exchange {
  personal: boolean;
  topic: string;
}

// Interpret a short choice only in response to a technical clarification.
// Keep the user's actual typing in the overlay and local history. Never
// autocorrect arbitrary identifiers or a version the user specified.
function acceptsDefault(last: Turn | undefined, text: string): boolean {
  if (!last || last.personal || last.answer.length > 180 || !last.answer.endsWith("?") ||
      !/\b(?:version|release|implementation|platform|dialect|environment|operating system|runtime|language)\b/i.test(last.answer)) return false;
  const choice = text.trim().replace(/[.!?,]+$/, "").replace(/^(?:use |the )+/i, "")
    .replace(/ (?:works|is fine|please)$/i, "")
    .replace(/ (?:one|version|release)$/i, "");
  if (/^(?:any|either|whatever|latest|current|default|newest|any of them|up to you)$/i.test(choice)) return true;
  if (!/^[a-z]{3,7}$/.test(choice)) return false;
  // One adjacent key or one transposed pair. Limit the vocabulary to
  // choices that all mean the same thing in this context.
  const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
  return ["any", "latest", "default", "current"].some(word => {
    if (word.length !== choice.length) return false;
    const i = [...word].findIndex((letter, n) => choice[n] !== letter);
    const adjacent = rows.some(row => row.includes(word[i]! + choice[i]!) || row.includes(choice[i]! + word[i]!));
    if (adjacent && word.slice(i + 1) === choice.slice(i + 1)) return true;
    return word[i + 1] === choice[i] && word[i] === choice[i + 1] && word.slice(i + 2) === choice.slice(i + 2);
  });
}

// One instance per local desktop session. Never reads the history archive.
// Keep question order even if two independent reply streams finish out of order.
export class Conversation {
  private notes = new NoteIndex("");
  private turns: Turn[] = [];

  reset() {
    this.turns = [];
    this.notes = new NoteIndex("");
  }

  begin(question: string, refs: Refs) {
    if (this.notes.source !== refs.notes) {
      this.turns = [];
      this.notes = new NoteIndex(refs.notes);
    }
    const data = questionData(question, refs);
    const intent = intentFor(data);
    // "This project requires … Have you used …?" introduces the employer's
    // requirements, even when the previous discussion was about a project.
    const reset = change.test(question) || intent === "introduction" || fresh.test(question) || jobRequirement.test(question);
    if (reset) this.turns = [];
    if (intent === "greeting") return { data, finish: () => {} };

    const last = this.turns.at(-1);
    const keys = terms(question);
    const useDefault = acceptsDefault(last, question);
    const refers = useDefault || short.test(question) || (backward.test(question) &&
      (intent !== "coding" || /\b(?:implement|write|code|solve|refactor|optimi[sz]e) (?:that|it|this)\b/i.test(question)));
    const general = (definition.test(question) && !refers) || standalone.test(question);
    const personal = intent === "introduction" || intent === "personal" || intent === "mixed";
    const fragment = intent === "uncertain" && keys.size <= 5 &&
      !/^(?:could|would|should|will|might|must|are|do|did|have|has)\b/i.test(question);
    const continuation = continuing.test(question) || fragment;
    // A shared word (e.g. "Python") is insufficient reason to attach private
    // notes to an independent question. First establish a conversational link.
    const canMatch = !reset && !general && !useDefault && intent !== "coding" &&
      (continuation || refers || method.test(question));
    const match = canMatch ? this.notes.match(keys, last && terms(last.topic)) : undefined;
    const matchedTask = !!match?.strong && (!personal || method.test(question));
    const repeated = last && canMatch && keys.size > 0 && overlap(keys, terms(last.question + " " + last.answer)) >= Math.min(keys.size, 2);
    const connects = !!last && !general && (refers || (canMatch && (continuation ||
      (last.personal && matchedTask) || (repeated && last.question !== question))));
    const related = connects || matchedTask;
    if (!connects) this.turns = [];
    const recent = this.turns.filter(turn => turn.answer).map(({ question, answer }) => ({ question, answer }));
    const topic = (connects && last?.topic) || compact(question, 180);
    if (related) {
      const mixed = intent === "mixed" || (intent === "personal" && method.test(question) && keys.size > 0 && !short.test(question));
      data.thread = {
        kind: mixed ? "mixed" : connects ? "follow-up" : "matched",
        topic, recent, ...(useDefault && { useDefault: true }),
      };
      // A short technical follow-up only needs the relevant evidence and the
      // exchanges it refers to. Reserve the CV for explicit personal requests.
      data.cv = mixed ? refs.cv : "";
      const useNotes = mixed || matchedTask || (connects && last?.personal);
      data.notes = useNotes ? (match?.excerpt ?? refs.notes) : "";
    }

    const turn: Turn = {
      question: compact(question, 320), answer: "",
      personal: personal || matchedTask || !!(connects && last?.personal), topic,
    };
    this.turns.push(turn);
    if (this.turns.length > 4) this.turns.shift();
    return {
      data,
      // The closure can only update its own slot. Clearing a session or
      // switching topics detaches it even if a late answer arrives.
      finish: (answer: string) => {
        turn.answer = compact(answer, 520);
        if (!turn.answer) this.turns = this.turns.filter(item => item !== turn);
      },
    };
  }
}
