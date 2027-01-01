import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spokenQuestion } from "../src/services/interview.js";
import { MINI, SONNET, replyModel } from "../src/services/model-routing.js";
import { questionData } from "../src/services/screen-prompt.js";
import { Conversation } from "../src/services/conversation.js";

// Synthetic English questions with the intended outcome for each group.
// These are regression examples, not an estimate of accuracy in the field.
const expected = {
  conversation: { model: MINI, background: false },
  personal: { model: MINI, background: true },
  technical: { model: SONNET, background: false },
  mixed: { model: SONNET, background: true },
  unclear: { model: SONNET, background: false },
};
const cases: Record<keyof typeof expected, string[]> = JSON.parse(
  readFileSync(new URL("./routing-questions.json", import.meta.url), "utf8")
);
const refs = { cv: "Sample CV", notes: "Sample interview focus" };

test("a previous project survives vague follow-ups and stays out of unrelated technical questions", () => {
  const background = { cv: "Saved job", notes: "I built a data pipeline in Python and tracked model performance, memory and training costs." };
  for (const group of ["unclear", "technical", "conversation"] as const) {
    for (const question of cases[group]) {
      const convo = new Conversation();
      convo.begin("Tell me about your experience at Nimbus.", background).finish("I automated the Python pipeline.");
      const { data } = convo.begin(question, background);
      assert.equal(data.cv, "", question);
      assert.equal(data.notes, group === "unclear" ? background.notes : "", question);
      assert.equal(data.thread?.recent.length ?? 0, group === "unclear" ? 1 : 0, question);
    }
  }
});

for (const group of Object.keys(expected) as Array<keyof typeof expected>) {
  test("automatic model and CV selection for " + group + " questions and transcript variations", () => {
    const { model, background } = expected[group];
    function check(question: string) {
      const data = questionData(question, refs);
      assert.equal(replyModel(MINI, "auto", data), model, question);
      assert.equal(data.cv, background ? refs.cv : "", question);
      assert.equal(data.notes, background ? refs.notes : "", question);
    }
    for (const original of cases[group]) {
      check(original);
      for (const spoken of [
        original,
        original.toLowerCase().replace(/[,!?.:]/g, " ").replace(/\s+/g, " ").trim(),
        "All right, so, " + original,
        original.replace(/[’']/g, ""),
        "Thank you. " + original,
      ]) {
        const decision = spokenQuestion(spoken);
        assert.equal(decision.action, "answer", spoken);
        check(decision.text);
      }
    }
  });
}
