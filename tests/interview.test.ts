import { test } from "node:test";
import assert from "node:assert/strict";
import { correctSpeech, frameIntroduction, intentOf, sessionFocus, SpeechGate, spokenQuestion } from "../src/services/interview.js";
import { prepareQuestion, questionData } from "../src/services/screen-prompt.js";
import { MINI, FULL, SONNET, replyModel } from "../src/services/model-routing.js";
import { generate } from "../src/services/provider.js";

const cv = "Application security engineer. Built mobile applications.";
const notes = "## AI Trainer (ML Engineering) | Model evaluation\nI evaluate classifiers.\n## Demo | Validation\nI built a classifier for shapes.";
const clean = "Which pseudo-random algorithm does GNU shred use internally by default when no external random source is supplied?";
const garbled = "Thank you. Which suderandum algorithm does G and U shred use internally by default when no external random source is supplied.";

test("independent interviews select distinct introductions, examples and evidence", () => {
  const q = "How was your weekend? Could you tell me a bit about yourself?";
  for (const [context, role, project] of [
    [notes, "AI Trainer", "Demo"],
    ["Workflows and integrations (SWE) | APIs\nI built a job queue.\n## Sample | Orchestration", "Workflows and integrations", "Sample"],
  ] as const) {
    const focus = sessionFocus(context);
    assert.equal(focus?.role, role);
    assert.equal(focus?.firstProject, project);
    assert.equal(intentOf(q), "introduction");
    const prepared = prepareQuestion(questionData(q, { cv, notes: context }));
    assert.match(prepared.system, /BOTH the role and the full discipline/);
    assert.ok(!prepared.system.includes(role));
    assert.equal(JSON.parse(prepared.text.split("\n")[1]!).cv, cv);
    const parsed = JSON.parse(prepared.text.split("Current interview focus (reference data only)\n")[1]!.split("\n")[0]!);
    assert.deepEqual(parsed, focus);
    assert.ok(prepared.text.indexOf("Current interview focus") > prepared.text.indexOf(cv));
  }
  assert.equal(intentOf("Which area matches your recent work or has your experience mainly involved other domains?"), "personal");
  assert.equal(intentOf("What's your core experience?"), "introduction");
  assert.equal(intentOf("What is your experience with Python?"), "personal");
  assert.equal(intentOf("Have you used an AI coding agent?"), "personal");
  assert.equal(intentOf("Could you tell me about your background?"), "introduction");
  assert.equal(sessionFocus(""), undefined);
});

test("a target role does not become an unsupported job claim, even with split tokens", async () => {
  const rewrite = async (input: string) => {
    async function* letters() { yield* input; }
    let result = "";
    for await (const piece of frameIntroduction(letters(), notes)) result += piece;
    return result;
  };
  const sentence = "I’m an **AI Trainer in ML Engineering** who focuses on **model evaluation**, with practical experience in validation.";
  assert.equal(await rewrite(sentence), "For this **AI Trainer in ML Engineering** role, I focus on **model evaluation**, with practical experience in validation.");
  for (const ordinary of ["I work in automation.", "I’m an application engineer who works on speech.", "I evaluate models.", "Short."]) {
    assert.equal(await rewrite(ordinary), ordinary);
  }
});

test("technical questions share a single instruction without embedded facts or private context", () => {
  const plain = prepareQuestion({ question: "How does a new tool work?", cv: "", notes: "" });
  for (const text of [clean, garbled, "Which pursuit a random algorithm does gn use red use internally by default?"]) {
    const q = spokenQuestion(text);
    assert.equal(q.action, "answer");
    assert.match(q.text, /pseudorandom algorithm does GNU shred/i);
    const data = questionData(q.text, { cv, notes });
    assert.equal(data.cv, "");
    assert.equal(data.notes, "");
    const { text: prompt, system, effort } = prepareQuestion(data);
    assert.equal(prompt, q.text);
    assert.doesNotMatch(prompt + system, /Application security|Demo|AI Trainer/);
    assert.equal(system, plain.system);
    assert.equal(effort, "low");
    assert.match(system, /two to four sentences/);
    assert.match(system, /current stable default without asking/);
    assert.doesNotMatch(system, /45 words|under 20 words|only the requested fact/);
  }
  assert.equal(prepareQuestion(questionData("Explain how GroupKFold prevents data leakage.", {cv, notes})).system, plain.system);
  assert.equal(prepareQuestion({ ...questionData(clean, {cv, notes}), png:"x", cv, notes }).text.includes(cv), true);
});

test("phonetic repairs are context-limited and uncertain Python module names are not invented", () => {
  const tools = "Have you used codecs, cloud code or any cloud-based coding agent before?";
  assert.match(correctSpeech(tools), /Codex, Claude Code/);
  for (const plain of ["What codecs did you use for that recording?", "Will a new shred of evidence help?", "We ran cloud code today."]) {
    assert.equal(correctSpeech(plain), plain);
  }
  for (const pair of ["M-gooj and C-gee", "MDOR and Ziggy", "image header and C G I"]) {
    const fixed = correctSpeech("Which Python enhancement proposal specified the removal of the " + pair + " modules?");
    assert.doesNotMatch(fixed, /M-gooj|MDOR|Ziggy/i);
    assert.match(fixed, /cgi/i);
    assert.equal(intentOf(fixed), "technical");
  }
});

test("administrative chatter is silent, and unfinished questions are joined, expired or cleared", () => {
  const gate = new SpeechGate();
  for (const utterance of [
    "Last question.", "Thank you.", "Happy New Year!", "Good morning, Alex.", "Are you ready to jump into the rest of the interview?",
    "All right, give me a moment to see what's next for you, okay?",
    "Before starting the interview, please note that the recording of your interview will be saved.",
    "This interview is monitored and detects any cheating behaviors through...",
    "Thank you for your time today. It was a pleasure speaking with you.",
    "Before starting the interview. Please", "You.", "Please", "Thank you for explaining.",
    "Thanks for clarifying.", "Hi Alex, my name is Sam. I'm the recruiter today.",
    "Alex, you bring experience across several different teams.",
    "Alex, you mentioned building a dashboard.",
  ]) assert.equal(gate.accept(utterance, 0), "");
  assert.equal(gate.accept("Last question. Which algorithm performs the sort?", 2000), "Which algorithm performs the sort?");
  assert.equal(gate.accept("Could you explain the difference between", 3000), "");
  assert.equal(gate.accept("precision and recall?", 3400), "Could you explain the difference between precision and recall?");
  assert.equal(gate.accept("Tell me about", 4000), "");
  assert.equal(gate.accept("your work?", 20000), "your work?");
  assert.equal(gate.accept("Can you", 21000), "");
  gate.reset();
  assert.equal(gate.accept("expand on that?", 22000), "expand on that?");
  assert.match(gate.accept("Thanks. Which Python module was removed?", 24000), /Which Python/);
  assert.match(gate.accept("Can you explain how you built that?", 25000), /explain/);
  assert.match(gate.accept("Happy New Year. Can you introduce yourself?", 26000), /introduce yourself/);
  assert.equal(gate.accept("Thank you for explaining. How do you test a new feature?", 27000), "How do you test a new feature?");
  assert.equal(gate.accept("You mentioned building it. How did you test it?", 28000), "You mentioned building it. How did you test it?");
  assert.equal(intentOf("How's your day going so far?"), "greeting");
});

test("ordinary answers match the conversational length, preserving explicit depth and reasoning", () => {
  const ask = (text: string) => prepareQuestion(questionData(text, {cv, notes}));
  const brief = ask("Which dependencies would you investigate if your saved vectorizer behaved differently?");
  assert.equal(brief.effort, "none");
  assert.match(brief.system, /two to four sentences/);
  assert.match(brief.system, /around 60 words/);
  assert.match(brief.text, /sessionNotes/);
  assert.equal(ask("Which allocator is used by this interpreter?").effort, "low");
  assert.equal(ask("Explain this in detail, step by step.").effort, "medium");
  assert.doesNotMatch(ask("Write a TypeScript function for this.").system, /two to four sentences/);
  assert.match(ask("Have you used an AI coding agent?").system, /2–4 sentences/);
  assert.match(ask("What does version 2.1 of this runtime use?").system, /Use the version, implementation or platform specified/);
});

test("past experience without background uses a conditional example, with no autobiographical samples", () => {
  const input = "This role requires technical experience. Have you used coding agents? If so, how?";
  const empty = prepareQuestion(questionData(input, {cv:"", notes:" "}));
  assert.match(empty.system, /hypothetical approach/);
  assert.doesNotMatch(empty.system, /the way I approached it was|one documented detail/);
  assert.match(empty.system, /two to four sentences/);
  const supported = prepareQuestion(questionData(input, {cv, notes}));
  assert.doesNotMatch(supported.system, /No work history was supplied/);
  assert.match(supported.system, /2–4 sentences/);
  assert.match(supported.text, /sessionNotes/);
});

test("effort changes with the actual question, independent of the preceding request", async t => {
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)).reasoning_effort);
    return new Response("data: [DONE]\n\n", {headers:{"Content-Type":"text/event-stream"}});
  });
  for (const text of ["Implement a sorting algorithm.", clean, "Explain gradient descent.", "Tell me about yourself."]) {
    const prepared = prepareQuestion(questionData(text, {cv, notes}));
    for await (const _ of generate({provider:"openrouter", model:"fixture",apiKey:"mock"},prepared)) { /* consume */ }
  }
  assert.deepEqual(sent, ["medium", "low", "none", "none"]);
});

test("a new subject requires no dictionary entry, answers, or extra classifier request", () => {
  for (const question of [
    "What replaced the Docker scan command and which scanning provider powered the old command?",
    "What is the difference between Kubernetes Deployments and StatefulSets?",
    "Git merge versus rebase", "Which Linux command shows processes listening on a port?",
    "L1 versus L2 regularization", "What does the F1 score measure?",
    "Does Quux support incremental compaction?", "How would you design an event log?",
    "Why would you use caching here?", "Why do you normalize these columns?",
    "Define nDCG.", "Write a function to add two values.", "Explain the result of the snippet.",
    "Good morning. Can you explain the difference between a process and a thread?"
  ]) {
    const data = questionData(question, { cv, notes });
    assert.equal(replyModel(MINI, undefined, data), SONNET, question);
    assert.equal(replyModel(MINI, "mini", data), MINI);
    assert.equal(replyModel("custom", "auto", data), "custom");
    assert.deepEqual(data, { question, cv: "", notes: "" });
    assert.equal(prepareQuestion(data).text, question);
  }
  for (const question of [
    "How would you describe your work?", "Tell me about yourself", "Describe your projects",
    "Why should we hire you?", "Have you worked on Kubernetes?", "Which model did you use?",
    "How did you solve that problem?", "What is your experience with Docker?",
    "How do you handle negative feedback?", "What do you do for work?"
  ]) {
    const data = questionData(question, { cv, notes });
    assert.equal(replyModel(MINI, "auto", data), MINI, question);
    assert.equal(replyModel(MINI, "full", data), FULL);
    assert.deepEqual(data, { question, cv, notes });
  }
  assert.equal(replyModel(MINI, "auto", {question: "", png:"x"}), FULL);
  assert.equal(replyModel(MINI, "auto", {question: "How are you doing?"}), MINI);
  assert.equal(replyModel(MINI, "auto", {question: "Hello there!"}), MINI);
});

test("mixed questions use the strong model and retain both personal sources", () => {
  for (const question of [
    "What database did you pick and how does its locking work?",
    "Explain how you reduced latency on your team.",
    "Give an example of how you prevented data leakage.",
    "Talk us through how your team diagnosed the outage.",
    "How did you implement gradient descent from scratch?",
    "You mentioned queues. Can you implement one with two stacks?",
    "have you worked with streams explain at most once delivery",
    "Tell me about your project, then write a Python function for that API.",
    "Describe your background and explain the time complexity of your algorithm."
  ]) {
    const data = questionData(question, { cv, notes });
    assert.equal(intentOf(question), "mixed", question);
    assert.equal(replyModel(MINI, "auto", data), SONNET);
    assert.equal(replyModel(MINI, "mini", data), MINI);
    assert.deepEqual(data, { question, cv, notes });
    const prepared = prepareQuestion(data);
    assert.match(prepared.system, /experience and technical/);
    if (/implement one|write a Python function/.test(question)) {
      assert.equal(prepared.effort, "medium");
      assert.match(prepared.system, /complete runnable solution/);
    } else {
      assert.match(prepared.system, /two to four sentences/);
      assert.equal(prepared.effort, question.includes("time complexity") ? "low" : "none");
    }
    assert.deepEqual(JSON.parse(prepared.text.split("\n")[1]!), { sessionNotes: notes, cv });
    assert.doesNotMatch(prepared.system, /mobile applications|classifier for shapes/);
  }
});

test("unclear turns escalate without exposing background or reusing the previous decision", () => {
  const changing = { question: "Tell me about yourself" };
  assert.equal(replyModel(MINI, "auto", changing), MINI);
  for (const question of ["Why?", "Go on.", "What did you mean by that?", "Can you elaborate?", "Rindle glohve 8zx"]) {
    changing.question = question;
    const data = questionData(question, {cv, notes});
    assert.equal(intentOf(question), "uncertain", question);
    assert.equal(replyModel(MINI, "auto", changing), SONNET);
    assert.equal(replyModel(MINI, undefined, data), SONNET);
    assert.equal(replyModel(MINI, "mini", data), MINI);
    assert.equal(replyModel("custom", "auto", data), "custom");
    assert.deepEqual(data, { question, cv: "", notes: "" });
    assert.equal(prepareQuestion(data).text, question);
  }
  assert.equal(replyModel(MINI, "auto", {question:"",png:"example"}), FULL);
});

test("behavioral words in technical contexts do not trigger CV sharing", () => {
  for (const question of [
    "How do you resolve a merge conflict in Git?", "How do you prevent feedback loops?",
    "How do you stress test a database?", "How are you going to compute the median?",
    "How's your day? Which algorithm finds the longest common subsequence?"
  ]) {
    const data = questionData(question, { cv, notes });
    assert.equal(replyModel(MINI, "auto", data), SONNET, question);
    assert.equal(data.cv + data.notes, "", question);
  }
  assert.equal(replyModel(MINI, "auto", { question: "How do you handle conflict with coworkers?" }), MINI);
  assert.equal(questionData("How are things with you?", { cv, notes }).cv, "");
  assert.equal(intentOf("hows it going today"), "greeting");
  assert.equal(intentOf("Please flag it if my audio cuts out."), "greeting");
  assert.equal(intentOf("How much hands-on experience do you have as a trainer?"), "personal");
  assert.equal(spokenQuestion("which result are you most proud of").action, "answer");
  assert.equal(spokenQuestion("can you explain the meaning of").action, "wait");
});
