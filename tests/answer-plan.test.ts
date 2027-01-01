import test from "node:test";
import assert from "node:assert/strict";
import { planAnswer } from "../src/services/answer-plan.js";
import { MINI, FULL, SONNET } from "../src/services/model-routing.js";

test("cloud defaults and automatic desktop profiles share routing and effort", () => {
  const refs = {cv:"Data scientist", notes:"Kaggle protein data"};
  for (const [question, model] of [
    ["Tell me about yourself.", MINI], ["Hello", MINI],
    ["How does Python hashing work?", SONNET], ["And that one?", SONNET],
    ["Write Python code to sort this array.", SONNET],
  ] as const) {
    const data = {question, ...refs};
    const plan = planAnswer(data);
    assert.deepEqual(plan, planAnswer(data, MINI, "auto"));
    assert.equal(plan.model, model);
    if (model === SONNET) assert.notEqual(plan.request.effort,"none");
  }
  assert.equal(planAnswer({question:"", png:"fixture", ...refs}).model,FULL);
});
