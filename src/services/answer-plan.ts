import { MINI, SONNET, replyModel, routingLabel, type ModelMode } from "./model-routing.js";
import { prepareQuestion, type Question } from "./screen-prompt.js";

// Only the private desktop can supply an explicit profile override.
export function planAnswer(input: Question, base = MINI, mode: ModelMode = "auto") {
  const model = replyModel(base, mode, input);
  const prompt = prepareQuestion(input);
  if (model === SONNET && prompt.effort === "none") prompt.effort = "low";
  return { model, route: routingLabel(base, mode, input), request: { ...prompt, png: input.png } };
}
