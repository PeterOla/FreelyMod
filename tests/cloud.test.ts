import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareQuestion, SCREEN_FALLBACK } from "../src/services/screen-prompt.js";
import { generate } from "../src/services/provider.js";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const screen = { question: "Which is correct?", cv: "Project Atlas", notes: "ML screening", png };

test("screen rules, fallback and reference separation", () => {
  const { system, text } = prepareQuestion(screen);
  assert.doesNotMatch(system,/Project Atlas|ML screening|Which is correct|You are the candidate/);
  for (const part of ["Multiple choice","Charts","debugging","Coding challenge","Technical explanation","Interview practice","unreadable"]) assert.ok(system.includes(part));
  assert.ok(text.includes(screen.cv) && text.includes(screen.notes) && text.endsWith(screen.question));
  assert.equal(prepareQuestion({question:" ",cv:"",notes:"",png}).text,SCREEN_FALLBACK);
  assert.match(prepareQuestion({question:"Why?",cv:"",notes:""}).system,/You are the candidate/);
});

test("each provider separates instructions, sends the PNG once on generic 400 and retries only effort errors", async t => {
  let effort=false;
  const bodies: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    bodies.push(String(init.body));
    const param=effort && bodies.length===1?"reasoning_effort":"image";
    return new Response(JSON.stringify({error:{code:400,param,message:"unsupported "+param,status:"INVALID_ARGUMENT"}}),{status:400,headers:{"Content-Type":"application/json"}});
  });
  for(const provider of ["openai","openrouter","anthropic","gemini"] as const) {
    const run=async()=>{for await(const _ of generate({provider,model:"test",apiKey:"dummy"}, {...prepareQuestion(screen),png})){}};
    bodies.length=0;
    await assert.rejects(run);
    assert.equal(bodies.length,1);
    const data=JSON.parse(bodies[0]!);
    const system=data.systemInstruction?.parts[0].text??data.system??data.messages[0].content;
    assert.match(system,/Multiple choice/);
    assert.doesNotMatch(system,/Project Atlas/);
    assert.ok(bodies[0]!.includes("Project Atlas") && bodies[0]!.includes(png));
    if(provider==="openai"||provider==="openrouter") {
      bodies.length=0;effort=true;
      await assert.rejects(run);
      assert.equal(bodies.length,2);effort=false;
    }
  }
})
