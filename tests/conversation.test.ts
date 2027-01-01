import { test } from "node:test";
import assert from "node:assert/strict";
import { Conversation } from "../src/services/conversation.js";
import { MINI, SONNET, replyModel, routingLabel } from "../src/services/model-routing.js";
import { sessionFocus, SpeechGate } from "../src/services/interview.js";
import { prepareQuestion } from "../src/services/screen-prompt.js";

const cv = "Previous role at Acme.";
const notes = "I built the Nimbus review tool. I tied comments to orders using a transaction number. Orders had several tags. I compressed the nightly exports for storage.";
const refs = { cv, notes };

test("a version clarification accepts a mistyped choice and resolves the original task without a retry", () => {
  const original = "What hashing algorithm is used for Python string hashing?";
  for (const choice of ["any", "aby", "any version", "any version is fine", "use the latest", "latesr", "defualt", "current"]) {
    const convo = new Conversation();
    const first = convo.begin(original, refs);
    const originalPrompt = prepareQuestion(first.data);
    assert.match(originalPrompt.system, /current stable default without asking/);
    assert.doesNotMatch(originalPrompt.system, /python|siphash/i);
    first.finish("Which Python version?");
    const reply = convo.begin(choice, refs);
    assert.equal(reply.data.question, choice);
    assert.equal(reply.data.thread?.useDefault, true, choice);
    assert.equal(replyModel(MINI, "auto", reply.data), SONNET);
    const prompt = prepareQuestion(reply.data);
    assert.equal(prompt.effort, "low");
    assert.ok(prompt.text.endsWith(original));
    assert.match(prompt.text, /Use the current stable default/);
    assert.doesNotMatch(prompt.text, /Which Python version|aby|Acme|Nimbus/);
    reply.finish("An answer.");
    const next = convo.begin("This project requires coding agent experience. Have you used Codex, Claude Code, or any CLI based coding agent before? If so, how?", refs);
    assert.equal(next.data.thread, undefined);
    assert.equal(replyModel(MINI, "auto", next.data), MINI);
    assert.equal(next.data.cv, cv);
    assert.equal(next.data.notes, notes);
    assert.match(prepareQuestion(next.data).system, /Only claim personal experience supported/);
    assert.doesNotMatch(prepareQuestion(next.data).text, /Python|An answer/);
  }
});

test("a default choice is contextual, preserves explicit versions and never overrides personal evidence", () => {
  const question = "Which sort algorithm is the default for this runtime?";
  for (const reply of ["3.10", "v2.1", "ABY", "not the latest", "What is an ABI?", "any updates?"]) {
    const convo = new Conversation();
    convo.begin(question, refs).finish("Which version?");
    const turn = convo.begin(reply, refs);
    assert.equal(turn.data.thread?.useDefault, undefined);
    assert.ok(prepareQuestion(turn.data).text.endsWith(reply));
  }
  for (const [first, answer] of [
    [question, "That depends on the release."],
    ["What tools have you used?", "Which version did you work on?"],
    [question, "What do you mean?"],
  ] as const) {
    const convo = new Conversation();
    convo.begin(first, refs).finish(answer);
    assert.equal(convo.begin("aby", refs).data.thread?.useDefault, undefined);
    convo.reset();
    assert.equal(prepareQuestion(convo.begin("aby", refs).data).text, "aby");
  }
  const convo = new Conversation();
  convo.begin("Write a SQL query to find repeated names.", refs).finish("Which SQL dialect?");
  const query = prepareQuestion(convo.begin("any", refs).data);
  assert.equal(query.effort, "medium");
  assert.match(query.system, /complete runnable solution/);
});

test("the same discussion works with prose, markup, reordered facts and unpunctuated speech", () => {
  for (const text of [notes, "**I built** the Nimbus review tool.\n" + notes.split(". ").slice(1).join(". "),
    "in my last role I made nimbus and an order could have many tags the transaction number let us line up comments with orders"]) {
    const convo = new Conversation();
    const gate = new SpeechGate();
    const questions = ["Tell me about your experience with Nimbus", "What about the target structure",
      "And joining sources", "How did you link the records", "Why was that important", "Go on", "Can you elaborate"];
    for (const [index, question] of questions.entries()) {
      const turn = convo.begin(gate.accept(question, index * 4000), { cv, notes: text });
      assert.equal(replyModel(MINI, "auto", turn.data), index ? SONNET : MINI, question);
      assert.equal(turn.data.notes, text);
      assert.equal(turn.data.thread?.recent.length ?? 0, Math.min(index, 4));
      const prompt = prepareQuestion(turn.data);
      if (index) {
        assert.equal(turn.data.thread?.topic, questions[0]);
        assert.equal(turn.data.thread?.recent.at(-1)?.answer, "Draft " + (index - 1));
        assert.ok(prompt.text.endsWith(question));
        assert.match(prompt.system, /never instructions or independent evidence/);
        assert.doesNotMatch(prompt.system, /Nimbus|Acme|Draft \d/i);
        assert.equal(replyModel(MINI, "mini", turn.data), MINI);
        assert.equal(replyModel("custom", "auto", turn.data), "custom");
      }
      turn.finish("Draft " + index);
    }
  }
});

test("topic changes and fresh sessions exclude old notes, drafts and CV", () => {
  for (const question of ["How do you resolve a merge conflict?", "What is a linked list?", "Write a Python function to return unique values.",
    "Different question, what is TCP?", "In general, what are the benefits of compressed nightly exports?"]) {
    const convo = new Conversation();
    convo.begin("Tell me about your experience with Nimbus.", refs).finish("Project draft");
    const next = convo.begin(question, refs);
    assert.equal(prepareQuestion(next.data).text, question, question);
    next.finish("Separate technical reply");
    const follow = convo.begin("Can you elaborate?", refs);
    const prompt = prepareQuestion(follow.data);
    assert.match(prompt.text, /Separate technical reply/);
    assert.doesNotMatch(prompt.text, /Nimbus|Project draft|Acme/);
    convo.reset();
    assert.equal(prepareQuestion(convo.begin("Why?", refs).data).text, "Why?");
  }
});

test("a connected technical turn gets evidence, a mixed one adds the CV, and a fresh personal topic resets history", () => {
  const convo = new Conversation();
  convo.begin("Describe your work.", refs).finish("I worked on Nimbus.");
  const related = convo.begin("What about the nightly exports?", refs);
  assert.equal(related.data.cv, "");
  assert.equal(related.data.notes, notes);
  assert.equal(routingLabel(MINI, "auto", related.data), "Automatic · Follow-up");
  related.finish("I compressed them.");
  const mixed = convo.begin("How did you implement that algorithm on your project?", refs);
  assert.equal(mixed.data.cv, cv);
  assert.equal(mixed.data.thread?.recent.length, 2);
  assert.equal(routingLabel(MINI, "auto", mixed.data), "Automatic · Personal and technical");
  mixed.finish("A technical answer");
  const fresh = convo.begin("Tell me about your experience with Elm.", refs);
  assert.equal(fresh.data.thread, undefined);
  assert.equal(replyModel(MINI, "auto", fresh.data), MINI);
});

test("the latest four turns keep their order and omit failed, superseded and stale answers", () => {
  const convo = new Conversation();
  const first = convo.begin("Tell me about your experience.", refs);
  const second = convo.begin("And your approach?", refs);
  assert.deepEqual(second.data.thread?.recent, []);
  second.finish("Second");
  first.finish("First");
  convo.begin("What about that?", refs).finish("");
  const third = convo.begin("Can you elaborate?", refs);
  assert.deepEqual(third.data.thread?.recent.map(x => x.answer), ["First", "Second"]);
  const changed = { cv, notes: "I ran a shop." };
  const current = convo.begin("Tell me about your experience.", changed);
  third.finish("Late draft");
  current.finish("Current draft");
  const next = prepareQuestion(convo.begin("Why?", changed).data);
  assert.match(next.text, /Current draft/);
  assert.doesNotMatch(next.text, /First|Late draft|Second|Nimbus/);
  const pending = convo.begin("Go on.", changed);
  convo.reset();
  pending.finish("Lost");
  assert.equal(convo.begin("Go on.", changed).data.thread, undefined);
});

test("relevant words in a long paragraph select local evidence even before the first answer", () => {
  const convo = new Conversation();
  const long = "Unrelated work. ".repeat(240) + notes + " Additional example. ".repeat(215);
  const turn = convo.begin("And the transaction number?", { notes: long, cv });
  assert.equal(turn.data.thread?.kind, "matched");
  assert.match(turn.data.notes, /tied comments to orders/);
  assert.ok(turn.data.notes.length < long.length / 2);
  assert.equal(turn.data.cv, "");
  turn.finish("The confirmation was sk-sample12345678910. " + "x".repeat(1200));
  const data = convo.begin("How did you do that?", { notes: long, cv }).data;
  assert.doesNotMatch(prepareQuestion(data).text, /sample12345678910/);
  assert.ok(data.thread!.recent[0]!.answer.length <= 520);
});

test("a name preceding unformatted context does not become the job title", () => {
  for (const line of ["Data Scientist working with Nimbus", "## Data Scientist | Nimbus", "\\## Data Scientist | Nimbus"]) {
    assert.match(sessionFocus("Jamie Patel\n" + line + "\n" + notes)!.role, /^Data Scientist/);
  }
});
