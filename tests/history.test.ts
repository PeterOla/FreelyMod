import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { SessionHistory } from "../app/history.js";
import { median, reviewText } from "../app/review.js";
import { eventBus, sessionRef } from "../src/services/events.js";
import { streamReply } from "../src/services/reply.js";

const day = 86_400_000;
const codec = {
  // Only a test double. The packaged tests check actual Windows encryption.
  encryptString: (s: string) => Buffer.from(s).reverse(),
  decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
};
function setup(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "saykite-history-"));
  let at = Date.UTC(2026, 1, 1);
  const create = () => new SessionHistory(dir, codec, () => at);
  const history = create();
  t.after(() => { history.finish(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, create, history, advance: (ms: number) => at += ms, now: () => at };
}

test("local history pairs concurrent streams, versions notes and measures first non-blank text", async t => {
  const { history, create, dir, now, advance } = setup(t);
  history.configure("test/model", "fast", false);
  history.setContext("Data science");
  history.record({ type: "transcript", content: "What do you do?" });
  history.begin(11, { source: "speech", startedAt: now() - 900, cvIncluded: true, notes: "Data science", question: "What do you do?" });
  advance(10);
  history.setContext("Hiring");
  history.begin(12, { source: "screen", startedAt: now() - 50, cvIncluded: false, notes: "", question: "" });
  history.setReplyModel(12, "test/full", "Automatic · Screen task");
  history.setReplyModel(11, "test/model");
  history.record({ type: "ai-chunk", id: 11, content: " " });
  advance(90);
  history.record({ type: "ai-chunk", id: 12, content: "Chart" });
  history.record({ type: "ai-chunk", id: 11, content: "Analyse " });
  history.record({ type: "ai-done", id: 12 });
  advance(300);
  history.record({ type: "ai-chunk", id: 11, content: "data" });
  history.record({ type: "ai-done", id: 11 });
  history.begin(13, { source: "typed", startedAt: now(), cvIncluded: true, notes: "Hiring", question: "What's next?" });
  history.record({ type: "ai-chunk", id: 13, content: "Partial" });
  history.record({ type: "error", id: 13, content: "Connection interrupted" });
  history.record({ type: "ai-done", id: 13 });
  const [item] = (await history.list()).items;
  assert.ok(item?.current);
  assert.equal(item.issues, 1);
  assert.equal(item.firstMs, 570);
  await assert.rejects(history.remove(item.id));
  history.finish();
  const reopened = create();
  const session = await reopened.get(item.id);
  assert.deepEqual(session.notes, ["Data science", "Hiring"]);
  assert.deepEqual(session.replies.map(r => r.model), ["test/model","test/full","test/model"]);
  assert.deepEqual(session.replies.map(r => r.route), [undefined,"Automatic · Screen task",undefined]);
  assert.match(reviewText(session), /Automatic · Screen task/);
  assert.equal(session.transcript[0]?.text, "What do you do?");
  assert.deepEqual(session.replies.map(r => [r.answer, r.noteIndex, r.firstMs, r.totalMs, r.state]), [
    [" Analyse data", 0, 1000, 1300, "complete"], ["Chart", null, 140, 140, "complete"], ["Partial", 1, 0, 0, "failed"],
  ]);
  assert.equal(session.replies[0]?.preparationMs, 900);
  assert.equal(session.replies[0]?.speed, "fast");
  assert.equal(median(session.replies, "totalMs"), 720);
  assert.match(reviewText(session), /test\/model.*fast timing.*CV \+ Notes 1/);
  assert.match(reviewText(session), /Connection interrupted/);
  assert.doesNotMatch(readFileSync(path.join(dir, item.id + ".sklog"), "utf8"), /Data science/);
  assert.equal((await reopened.list()).items[0]?.current, false);
  await reopened.remove(item.id);
  assert.deepEqual(readdirSync(dir), []);
});

test("retention is off by default, obeys last activity, and never deletes active or unrelated files", async t => {
  const { history, dir, advance, create } = setup(t);
  const unrelated = path.join(dir, "notes.txt");
  writeFileSync(unrelated, "keep");
  const damaged = path.join(dir, randomUUID() + ".sklog");
  writeFileSync(damaged, "damaged");
  history.setContext("Older");
  history.finish();
  advance(10 * day);
  history.setContext("Newer");
  advance(20 * day);
  history.record({type: "transcript", content: "Update"});
  history.finish();
  advance(day);
  await history.clean();
  const other = create();
  const before = await other.list();
  assert.equal(before.autoDelete, false);
  assert.equal(before.items.length, 2);
  assert.ok(before.warning);
  other.configure("", "balanced", true);
  assert.deepEqual((await other.list()).items.map(s => s.title), ["Newer"]);
  other.setContext("Current");
  advance(29 * day - 1);
  await other.clean();
  assert.equal((await other.list()).items.length, 2);
  advance(1);
  await other.clean();
  assert.deepEqual((await other.list()).items.map(s => s.title), ["Current"]);
  advance(35 * day);
  await other.clean();
  assert.equal((await other.list()).items.length, 1);
  other.finish();
  other.configure("", "balanced", false);
  await other.clean();
  assert.equal((await other.list()).items.length, 1);
  await assert.rejects(other.remove("../notes"));
  await assert.rejects(other.get("../notes"));
  assert.equal(readFileSync(unrelated, "utf8"), "keep");
  assert.equal(readFileSync(damaged, "utf8"), "damaged");
});

test("empty launches produce no files, and encryption failures never fall back to cleartext", async t => {
  const { dir, history } = setup(t);
  history.setContext("");
  history.finish();
  for (const protection of [null, { ...codec, encryptString: () => { throw new Error("no protection"); } }]) {
    const restricted = new SessionHistory(dir, protection);
    restricted.setContext("Private draft");
    restricted.finish();
    assert.ok((await restricted.list()).warning);
    assert.deepEqual(readdirSync(dir), []);
  }
});

test("interrupted streams, capture failures and transcription errors stay in their own session", async t => {
  const { history, now } = setup(t);
  const onStart = history.begin.bind(history);
  const onMessage = history.record.bind(history);
  eventBus.on("reply-start", onStart);
  eventBus.on("message", onMessage);
  t.after(() => { eventBus.off("reply-start", onStart); eventBus.off("message", onMessage); });
  const token = "sk-or-v1-" + "x".repeat(32);
  await streamReply("Question", async function* () {
    yield "Partial " + token;
    sessionRef.id++;
    history.finish();
    history.setContext("Fresh session");
    yield "Must not leak";
  }, { question: token, source: "typed", notes: "", cvIncluded: false, startedAt: now() });
  history.screenFailure("Check this", now() - 90, "Display unavailable");
  history.record({type:"error", content:"Transcription failed: private local command"});
  const items = (await history.list()).items;
  assert.equal(items.length, 2);
  const old = await history.get(items[1]!.id);
  assert.equal(old.replies[0]?.state, "interrupted");
  assert.doesNotMatch(JSON.stringify(old), /sk-or|Must not leak/);
  const active = await history.get(items[0]!.id);
  assert.doesNotMatch(JSON.stringify(active), /Partial|Must not leak|private local command/);
  assert.equal(active.replies[0]?.error, "Display unavailable");
  assert.equal(active.replies[0]?.totalMs, 90);
  assert.equal(active.errors.length, 1);
});
