// Runs against the source build or a local packaged executable. Never touch a real profile.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright-core";
import electronPath from "electron";

const packaged = process.argv[2];
const profile = await mkdtemp(path.join(tmpdir(), "freelymod-smoke-"));
await writeFile(path.join(profile, "cv.txt"), "Project Atlas — automated weekly sales reports.");
await writeFile(path.join(profile, "empty.txt"), "");
const out = path.resolve("release", "saykite", "preview");
await mkdir(out, { recursive: true });
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith("FREELYMOD_")) delete env[key];
env.FREELYMOD_CONFIG_DIR = profile;
env.FREELYMOD_NO_CAPTURE = "1";
const launch = () => electron.launch({
  executablePath: packaged ? path.resolve(packaged) : electronPath,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", ...(packaged ? [] : ["."])],
  env,
  timeout: 20000,
});
const errors = [];
const app = await launch();
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(5500);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  const $ = (selector) => page.locator(selector);
  const visible = (selector) => $(selector).waitFor({ state: "visible" });
  const click = (selector) => $(selector).click();
  const send = (...events) => app.evaluate(({ BrowserWindow }, list) => {
    const win = BrowserWindow.getAllWindows()[0];
    for (const ev of list) win.webContents.send("bus", ev);
  }, events);
  const preview = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return (await win.webContents.capturePage()).toPNG().toString("base64");
    });
    await writeFile(path.join(out, name + ".png"), Buffer.from(png, "base64"));
  };
  const count = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const checkArrow = async () => {
    const wrong = await page.evaluate(() => Array.from(document.querySelectorAll("*"))
      .filter(el => getComputedStyle(el).cursor !== "default")
      .map(el => el.id || el.tagName));
    assert.deepEqual(wrong, []);
    assert.equal(await page.locator(".resize-handle").evaluate(el => getComputedStyle(el, "::after").content), "none");
  };
  await visible("#welcomeGoogle");
  assert.ok(await $("#form").isHidden() && await $("#conversation").isHidden());
  assert.match(await $("#welcome").innerText(), /Coming soon/);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await preview("welcome-167");
  await click("#welcomeEmail");
  await visible("#form");
  assert.equal(await $("#showOnTaskbar").isChecked(), true);
  assert.ok(await $(".titlebar .logo").evaluate(img => img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().width >= 24));
  assert.ok(await $("#payment").isVisible());
  assert.match(await $("#payment").innerText(), /Coming soon/);
  assert.equal(await $("#payment input, #payment button, #payment a").count(), 0);
  await preview("google-sign-in");
  assert.equal(await $("#autoDeleteHistory").isChecked(), false);
  await click("#reviewHistory");
  await visible("#historyBody .empty-state");
  await page.keyboard.press("Escape");
  await visible("#form");
  const chart = await page.evaluate(() => {
    const c=document.createElement("canvas");c.width=1440;c.height=810;
    const g=c.getContext("2d");
    g.fillStyle="#eff3f8";g.fillRect(0,0,1440,810);
    g.fillStyle="#fff";g.fillRect(110,75,1220,655);
    g.fillStyle="#1c2840";g.font="bold 52px Segoe UI";g.fillText("Fraud model performance",180,170);
    g.font="32px Segoe UI";g.fillText("Validation set     /     Recall by decision threshold",180,228);
    [0.94,0.86,0.71,0.58,0.37].forEach((v,i)=>{
      const x=205+i*222;g.fillStyle=i===2?"#2358ff":"#87aff6";g.fillRect(x,615-v*330,126,v*330);
      g.textAlign="center";g.fillStyle="#1b2537";g.font="bold 32px Segoe UI";g.fillText(Math.round(v*100)+"%",x+63,596-v*330);
      g.font="30px Segoe UI";g.fillText((.1+i*.2).toFixed(1),x+63,667);
    });
    return c.toDataURL();
  });
  await app.evaluate(({ desktopCapturer, nativeImage, screen, shell },data) => {
    globalThis.testPrompts = [];
    const local = globalThis.fetch;
    globalThis.googleCase = "cancel";
    shell.openExternal = async url => {
      if (url === "https://api.measuredtake.com/saykite/privacy") { globalThis.privacyOpened = true; return; }
      const auth = new URL(url);
      const args = auth.searchParams;
      const redirect = args.get("redirect_uri");
      if (auth.origin !== "https://accounts.google.com" || args.get("scope") !== "openid email"
        || args.get("code_challenge_method") !== "S256" || !args.get("state") || args.get("nonce") !== "x".repeat(43)
        || args.get("code_challenge") !== globalThis.begin.challenge || args.has("client_secret")
        || redirect !== "http://127.0.0.1:" + globalThis.begin.port) throw Error("Unexpected Google request");
      if (globalThis.googleCase === "cancel") return;
      const rejected = await local(redirect + "/?code=invalid&state=bad");
      if (rejected.status !== 400) throw Error("Unexpected callback accepted");
      await local(redirect + "/?state=" + args.get("state") + "&code=fixture-google");
    };
    globalThis.fetch = async (url, options) => {
      if (String(url).startsWith("https://api.measuredtake.com/v1/saykite/sign-in/google/")) {
        const body = JSON.parse(options.body);
        if (String(url).endsWith("/start")) {
          globalThis.begin = body;
          return Response.json({clientId:"fake.apps.googleusercontent.com",nonce:"x".repeat(43)});
        }
        if (body.port !== globalThis.begin.port || body.email || body.nonce !== "x".repeat(43)
          || body.code !== "fixture-google" || body.verifier.length !== 43) throw Error("Unexpected exchange");
        return Response.json({email:"alex@example.com",status:globalThis.googleCase,
          ...(globalThis.googleCase === "linked" ? {code:"sky_"+"a".repeat(43)} : {})});
      }
      if (String(url).startsWith("https://api.measuredtake.com/v1/saykite/sign-in/")) {
        const body = JSON.parse(options.body);
        if (body.email !== "alex@example.com" || options.headers.Authorization) throw Error("Unexpected email payload");
        if (String(url).endsWith("/request")) return Response.json({challenge:"x".repeat(43)}, {status:202});
        if (body.code === "012345" && body.challenge === "x".repeat(43)) return Response.json({code:"sky_"+"a".repeat(43)});
        return Response.json({}, {status:403});
      }
      if(!String(url).startsWith("https://api.measuredtake.com/saykite/v1/")) throw Error("Unexpected endpoint");
      if (options.headers.Authorization!=="Bearer sky_"+"a".repeat(43)) return Response.json({error:"access"},{status:401});
      if (String(url).endsWith("/access")) return Response.json({ok:true});
      globalThis.testPrompts.push(JSON.parse(options.body));
      return new Response(JSON.stringify({text:"Local fixture reply."})+"\n"+JSON.stringify({done:true})+"\n");
    };
    desktopCapturer.getSources = async ({types}) => [{
      id:types[0]+":998:0",name:"Model evaluation",display_id:String(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id), thumbnail:nativeImage.createFromDataURL(data),
    }];
  },chart);
  assert.equal(await count(), 1);
  await preview("settings");
  await click("#privacyPolicy");
  assert.equal(await app.evaluate(() => globalThis.privacyOpened), true);
  await checkArrow();
  assert.equal(await $("#save").evaluate(e=>getComputedStyle(e).backgroundColor),"rgb(41, 90, 245)");
  await click("#cancel");
  await visible("#welcome");
  await click("#welcomeGoogle");
  await page.getByText("Cancel sign-in",{exact:true}).filter({visible:true}).click();
  await page.waitForFunction(()=>document.getElementById("welcomeStatus").textContent.includes("cancelled"));
  await app.evaluate(()=>{globalThis.googleCase="unlinked"});
  await click("#welcomeGoogle");
  await page.waitForFunction(()=>document.getElementById("welcomeStatus").textContent.includes("No active access"));
  await preview("google-unlinked");
  assert.ok(await $("#conversation").isHidden());
  assert.ok(!JSON.parse(await readFile(path.join(profile,"config.json"),"utf8")).accessEnc);
  assert.equal((await page.evaluate(()=>window.saykite.getSettings())).connected,false);
  await app.evaluate(()=>{globalThis.googleCase="verify_inbox"});
  await click("#welcomeGoogle");
  await page.waitForFunction(()=>document.getElementById("email").value==="alex@example.com");
  await click("#cancel");
  await app.evaluate(()=>{globalThis.googleCase="linked"});
  await click("#welcomeGoogle");
  await visible("#conversation");
  await click("#settingsBtn");
  await visible("#form");
  assert.ok((await $("#googleStatus").textContent()).includes("Connected as alex@example.com"));
  assert.ok(await $("#payment").isHidden());
  const encrypted=await readFile(path.join(profile,"config.json"),"utf8");
  assert.doesNotMatch(encrypted,/alex@example|sky_|fixture-google|xxxxxxx/);
  assert.ok(JSON.parse(encrypted).googleEmailEnc && JSON.parse(encrypted).accessEnc);
  await click("#disconnect");
  await click("#welcomeEmail");
  await page.waitForFunction(()=>document.querySelector("#email").required);
  console.log("Google browser round trip, cancellation, unmatched and matched accounts, encrypted credentials and blue controls passed.");
  assert.equal(await $("#code, #switchSignIn").count(),0);
  await $("#email").fill("Alex@example.com");
  await click("#sendCode");
  await visible("#pin");
  await $("#pin").fill("111111");
  await click("#save");
  await page.waitForFunction(()=>document.getElementById("message").textContent.includes("expired"));
  await $("#email").fill("second@example.com");
  assert.ok(await $("#pin").isHidden());
  await $("#email").fill("alex@example.com");
  await click("#sendCode");
  await $("#pin").fill("012345");
  await preview("email-sign-in");
  await click("#save");
  await visible("#conversation");
  await page.waitForFunction(() => document.getElementById("statusLabel").textContent === "Listening");
  // An installed instance may own the shortcuts. Clear only that startup
  // notice in this disposable profile, without closing the other instance.
  if (await $(".error-entry").filter({hasText:"Another program is using"}).count()) {
    await page.evaluate(() => window.saykite.newSession(""));
  }
  assert.equal(await count(), 1);
  const disk = await readFile(path.join(profile, "config.json"), "utf-8");
  assert.doesNotMatch(disk,/alex@example|012345|xxxxxxxxxxxx/);
  assert.ok(!disk.includes("sky_") && JSON.parse(disk).accessEnc && !/apiKey|invite|model|provider/.test(disk));
  await click("#pauseBtn");
  await page.waitForFunction(() => document.getElementById("statusLabel").textContent === "Paused");
  await click("#pauseBtn");
  await page.waitForFunction(() => document.getElementById("statusLabel").textContent === "Listening");
  await send({ type: "status", state: "listening", detail: "", listening: true });
  await visible("#emptyState");
  await preview("ready");
  await click("#newBtn");
  await $("#contextInput").fill("Data analyst interview. Emphasise automation and weekly reporting.");
  assert.match(await $("#focusHint").innerText(), /Interview focus · Data analyst interview/);
  await preview("session");
  await click("#applyContext");
  await visible("#contextBtn.active");
  assert.equal(await count(), 1);
  await send(...[.002,.01,.06,.01,.12,.03,.003,.04,.11,.05,.009,.025,.001].map(value => ({type:"level",value})),
    { type: "transcript", content: "Tell me about a task you automated at work. How much time did it save your team?" },
    { type: "question", id: 10, content: "" },
    { type: "ai-chunk", id: 10, content: "### Our weekly sales report\n\nEvery Friday, I spent **two hours** combining five spreadsheets.\n\nI wrote a script to merge the files and flag missing rows for review. Now the whole job takes **ten minutes**, including the final checks." },
    { type: "ai-done", id: 10 });
  await $(".message-entry strong").first().waitFor();
  await preview("conversation");
  await click("#contextBtn");
  await $("#contextInput").fill("Machine learning interview. Focus on model evaluation and deployment.");
  await preview("context");
  await click("#applyContext");
  await visible(".message-entry");
  await $("#askInput").fill("Describe your projects");
  await $("#askInput").press("Enter");
  await $(".message-entry").nth(1).waitFor();
  await $("#askInput").fill("Explain this chart");
  await click("#previewBtn");
  await visible("#frame");
  assert.equal(await $("#shotQuestion").inputValue(),"Explain this chart");
  await $("#shotKind").selectOption("window");
  await page.waitForFunction(()=>document.querySelector("#shotSource").value.startsWith("window:")&&!document.querySelector("#frame").hidden);
  await $("#frame").scrollIntoViewIfNeeded();
  const bounds=await $("#frame").boundingBox();
  await $("#frame").dragTo($("#frame"), {
    sourcePosition: {x: bounds.width*.08, y: bounds.height*.09},
    targetPosition: {x: bounds.width*.92, y: bounds.height*.91},
  });
  await page.waitForFunction(()=>document.querySelector("#submitShot").textContent==="Send selection"&&!document.querySelector("#submitShot").disabled);
  await preview("screen");
  await checkArrow();
  assert.equal(await app.evaluate(()=>globalThis.testPrompts.length),1);
  await click("#submitShot");
  await $(".message-entry").nth(2).waitFor();
  const prompts = await app.evaluate(()=>globalThis.testPrompts);
  assert.equal(prompts.length,2);
  for (const prompt of prompts) {
    assert.match(prompt.cv,/Project Atlas/);
    assert.match(prompt.notes,/Machine learning interview/);
    assert.doesNotMatch(prompt.notes,/Data analyst interview/);
    assert.ok(!prompt.apiKey && !prompt.model && !prompt.provider);
  }
  assert.equal(prompts[1].question,"Explain this chart");
  assert.ok(!prompts[0].png);
  const png = Buffer.from(prompts[1].png,"base64");
  assert.ok(Math.abs(png.readUInt32BE(16)-1210)<10 && Math.abs(png.readUInt32BE(20)-664)<10);
  assert.ok(await $(".answer-group").evaluateAll(list=>list.length===3 && list.every(group=>
    getComputedStyle(group).borderBottomWidth==="1px" && parseInt(getComputedStyle(group).marginBottom)>10)));
  await $("#askInput").fill("Current draft");
  await click("#previewBtn");
  await visible("#frame");
  assert.equal(await $("#shotKind").inputValue(),"window");
  assert.equal(await $("#shotQuestion").inputValue(),"Current draft");
  assert.equal(await $("#submitShot").textContent(),"Send selection");
  await click("#resetCrop");
  await click("#cancelShot");
  assert.equal(await $("#askInput").inputValue(),"Current draft");
  assert.equal(await app.evaluate(()=>globalThis.testPrompts.length),2);
  await click("#previewBtn"); await visible("#frame");
  await $("#useCv").uncheck(); await $("#useNotes").uncheck();
  await click("#resetCrop"); await click("#submitShot");
  await $(".message-entry").nth(3).waitFor();
  const hidden=await app.evaluate(()=>globalThis.testPrompts.at(-1));
  assert.equal(hidden.notes,"");assert.equal(hidden.cv,"");
  assert.equal(Buffer.from(hidden.png,"base64").readUInt32BE(16),1440);
  // The normal control always sends a fresh display, never the window, crop
  // or context exclusions from the optional preview.
  await $("#askInput").fill("Explain the third bar");
  await click("#shotBtn");
  await $(".message-entry").nth(4).waitFor();
  assert.ok(await $("#screenDialog").isHidden());
  assert.equal(await $("#askInput").inputValue(),"");
  const direct = await app.evaluate(()=>globalThis.testPrompts.at(-1));
  assert.equal(direct.question, "Explain the third bar");
  assert.match(direct.cv, /Project Atlas/);
  assert.match(direct.notes, /Machine learning interview/);
  assert.equal(Buffer.from(direct.png,"base64").readUInt32BE(16),1440);
  await page.evaluate(()=>window.saykite.saveContext("New focus for the shortcut"));
  await send({type:"prepare-screen"});
  await $(".message-entry").nth(5).waitFor();
  assert.ok(await $("#screenDialog").isHidden());
  const shortcut = await app.evaluate(()=>globalThis.testPrompts.at(-1));
  assert.equal(shortcut.question, "");
  assert.equal(shortcut.notes, "New focus for the shortcut");
  assert.equal(shortcut.cv, direct.cv);
  assert.equal(await app.evaluate(()=>globalThis.testPrompts.length),5);
  const live = await page.evaluate(async () => {
    const list = await window.saykite.listHistory();
    const active = list.items.find(row=>row.current);
    return window.saykite.getHistory(active.id);
  });
  assert.deepEqual(live.replies.map(r=>r.source), ["typed","screen","screen","screen","screen"]);
  assert.deepEqual(live.replies.map(r=>r.cvIncluded), [true,true,false,true,true]);
  assert.deepEqual(live.replies.map(r=>r.noteIndex), [1,1,null,1,2]);
  assert.equal(live.notes[2], shortcut.notes);
  assert.doesNotMatch(JSON.stringify(live), /Project Atlas|iVBORw0K|sky_aaaa/);
  assert.equal(await page.evaluate(async id=>window.saykite.deleteHistory(id).then(()=>true,()=>false), live.id), false);
  await click("#historyBtn");
  await click(".history-row");
  await $("#historyBody .review-reply").first().waitFor();
  assert.ok(await $("#deleteHistory").isHidden());
  await $("#historyDialog .review-filters button").filter({hasText:"Screen"}).click();
  assert.equal(await $(".review-reply").count(),4);
  assert.equal(await $("#historyBody .review-metrics strong").first().textContent(),"4");
  await click("#closeHistory");
  await click("#transcriptBtn");
  assert.ok(await $("#transcripts").isHidden());
  await click("#transcriptBtn");
  await click("#minBtn");
  await page.waitForFunction(() => innerHeight < 80);
  await preview("collapsed");
  await click("#settingsBtn");
  await visible("#form");
  assert.equal(await count(), 1);
  assert.equal(await $("#code").count(),0);
  assert.ok(await $("#disconnect").isVisible());
  await $("#audioSource").selectOption("both");
  await visible("#mic");
  await page.keyboard.press("Escape");
  await $(".message-entry").first().waitFor();
  await click("#newBtn");
  await $("#contextInput").fill("Machine learning interview. Discuss fraud detection.");
  await click("#applyContext");
  await visible("#emptyState");
  await click("#historyBtn");
  await $(".history-row").nth(1).waitFor();
  await preview("history");
  await $(".history-row").nth(1).click();
  await $(".review-reply").first().waitFor();
  await preview("history-detail");
  await $(".review-timing summary").first().click();
  assert.match(await $(".review-timing").first().innerText(), /Machine learning interview/);
  await page.evaluate(() => Object.defineProperty(navigator.clipboard,"writeText", {
    configurable: true, value: async text => { globalThis.reviewCopy = text; },
  }));
  await click("#copyHistory");
  assert.match(await page.evaluate(()=>globalThis.reviewCopy), /Describe your projects/);
  assert.match(await page.evaluate(()=>globalThis.reviewCopy), /First text/);
  await click("#deleteHistory");
  await click("#cancelDelete");
  await click("#historyBack");
  await $(".history-row").nth(1).waitFor();
  await click("#closeHistory");
  await visible("#emptyState");
  await click("#previewBtn");await visible("#frame");
  assert.equal(await $("#shotKind").inputValue(),"screen");
  assert.equal(await $("#submitShot").textContent(),"Send screenshot");
  assert.equal(await $("#useCv").isChecked(),true);
  await click("#cancelShot");
  await send(
    {type:"transcript",content:"How would you evaluate a fraud model?"},
    {type:"question",id:20,content:"How would you evaluate a fraud model if genuine payments greatly outnumber fraudulent transactions?"},
    {type:"ai-chunk",id:20,content:"I’d start with **precision and recall**. Accuracy can hide missed fraud when almost every payment is legitimate."},
    {type:"ai-done",id:20},
    {type:"transcript",content:"How would you set the threshold?"},
    {type:"question",id:21,content:"How would you set the threshold?"},
    {type:"ai-chunk",id:21,content:"I’d compare the **cost of missed fraud** with the cost of blocking genuine payments, then test the threshold on a later month of data."},
    {type:"ai-done",id:21});
  await $(".message-entry").nth(1).waitFor();
  await preview("replies");
  await app.evaluate(({dialog}, file) => {
    dialog.showOpenDialog = async () => ({canceled:false, filePaths:[file]});
  }, path.join(profile,"empty.txt"));
  const failedImport = await page.evaluate(()=>window.saykite.pickCv());
  assert.ok(failedImport.error);
  assert.equal(failedImport.state.cvName,"cv.txt");
  assert.match(await readFile(path.join(profile,"cv.txt"),"utf8"), /Project Atlas/);
  await page.evaluate(()=>window.saykite.setSize(360,406));
  await page.waitForFunction(() => Math.abs(innerWidth - 360) <= 2);
  await preview("compact");
  const labels = await $("#messages .answer-group .question-entry").evaluateAll(nodes => nodes.map(el => {
    const style = getComputedStyle(el);
    return { full: el.textContent, hover: el.title, ellipsis: style.textOverflow, clipped: el.scrollWidth > el.clientWidth,
      lines: style.whiteSpace, aboveAnswer: el.nextElementSibling?.className === "message-entry" };
  }));
  assert.equal(labels.length, 2);
  assert.ok(labels.every(l=>l.full && l.full === l.hover && l.ellipsis === "ellipsis" && l.lines === "nowrap" && l.aboveAnswer));
  assert.equal(labels[0].clipped, true);
  assert.equal(labels[1].clipped, false);
  assert.ok(await $("#sendBtn").evaluate(el=>el.getBoundingClientRect().bottom <= innerHeight));
  await click("#newBtn");
  await visible("#contextInput");
  assert.equal(await $("#contextInput").inputValue(),"");
  await click("#applyContext");
  await visible("#emptyState");
  assert.deepEqual(await page.evaluate(()=>window.saykite.getContext()), {text:"",cvName:"cv.txt"});
  assert.equal(await $(".transcripts p").count(), 0);
  await send({ type: "question", id: 1, content: "First" }, { type: "question", id: 2, content: "Second" },
    { type: "ai-chunk", id: 2, content: "Answer B" }, { type: "ai-chunk", id: 1, content: "Answer " },
    { type: "ai-chunk", id: 1, content: "A<script>unwanted()</script>" },
    { type: "ai-done", id: 1 }, { type: "ai-done", id: 2 });
  await page.waitForFunction(() => document.querySelectorAll(".message-entry").length === 2);
  assert.deepEqual(await $(".message-entry").allTextContents().then(items => items.map(t=>t.trim())), ["Answer A","Answer B"]);
  assert.deepEqual(await $("#messages .question-entry").allTextContents(), ["First","Second"]);
  assert.equal(await $("#messages script").count(), 0);
  await click("#newBtn");
  await click("#applyContext");
  await visible("#emptyState");
  // A missing display must not fall back to some other monitor or eat a draft.
  await app.evaluate(({desktopCapturer,nativeImage}) => {
    globalThis.fixtureSources = desktopCapturer.getSources;
    desktopCapturer.getSources = async () => ["other-1","other-2"].map(display_id => ({
      display_id, thumbnail: nativeImage.createFromBitmap(Buffer.alloc(4*20*20), {width:20,height:20}),
    }));
  });
  await $("#askInput").fill("Keep this draft");
  await click("#shotBtn");
  await $(".error-entry").filter({hasText:"identify this display"}).waitFor();
  assert.equal(await $("#askInput").inputValue(), "Keep this draft");
  const failed = await page.evaluate(async () => {
    const item = (await window.saykite.listHistory()).items[0];
    return (await window.saykite.getHistory(item.id)).replies[0];
  });
  assert.equal(failed.state, "failed");
  assert.equal(failed.source, "screen");
  assert.match(failed.error, /identify this display/);
  assert.equal(await app.evaluate(()=>globalThis.testPrompts.length),5);
  // Switch sessions while a capture is still outstanding. The old image and
  // draft cannot be sent with the new notes.
  await app.evaluate(({desktopCapturer}) => {
    desktopCapturer.getSources = async options => new Promise(resolve => {
      globalThis.finishCapture = () => resolve(globalThis.fixtureSources(options));
    });
  });
  await click("#shotBtn");
  await app.evaluate(async () => {
    for (let i=0; i<100 && !globalThis.finishCapture; i++) await new Promise(resolve=>setTimeout(resolve,10));
  });
  await page.evaluate(() => window.saykite.newSession("Different interview"));
  await app.evaluate(() => globalThis.finishCapture());
  await page.waitForFunction(()=>!document.querySelector("#shotBtn").disabled);
  assert.equal(await app.evaluate(()=>globalThis.testPrompts.length),5);
  await visible("#emptyState");
  await click("#settingsBtn");
  await $("#autoDeleteHistory").check();
  await $("#showOnTaskbar").uncheck();
  await preview("history-settings");
  await click("#save");
  await visible("#conversation");
  assert.equal(JSON.parse(await readFile(path.join(profile,"config.json"),"utf8")).autoDeleteHistory, true);
  assert.equal(JSON.parse(await readFile(path.join(profile,"config.json"),"utf8")).showOnTaskbar, false);
  await click("#closeBtn");
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
  assert.equal(await count(), 1);
  assert.deepEqual(errors, []);
  console.log("One window, setup, encryption, pause, resize, collapse, CV and context, text and screen prompts, session reset and reply dividers passed.");
} finally {
  await app.close();
}

const restart = await launch();
try {
  const page = await restart.firstWindow();
  await page.locator("#statusLabel").filter({hasText:"Listening"}).waitFor({timeout:6500});
  assert.equal(await restart.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
  assert.ok(await page.locator("#form").isHidden());
  await page.locator("#historyBtn").click();
  await page.locator(".history-row").filter({hasText:"Describe your projects"}).click();
  await page.locator(".review-reply").first().waitFor();
  assert.equal(await page.locator(".review-reply").count(), 5);
  await page.locator("#deleteHistory").click();
  await page.getByRole("button", {name:"Delete permanently"}).click();
  await page.locator(".history-row").first().waitFor();
  assert.equal(await page.locator(".history-row").filter({hasText:"Describe your projects"}).count(),0);
  await page.locator("#closeHistory").click();
  console.log("Active and saved history, context changes, filters, timed failures, review copy and deletion passed.");
  await page.locator("#settingsBtn").click();
  await page.locator("#form").waitFor();
  assert.ok(await page.locator("#autoDeleteHistory").isChecked());
  assert.ok(!await page.locator("#showOnTaskbar").isChecked());
  await page.locator("#disconnect").click();
  await page.locator("#welcomeEmail").click();
  await page.waitForFunction(()=>document.querySelector("#email").required);
  assert.ok(!JSON.parse(await readFile(path.join(profile, "config.json"), "utf8")).accessEnc);
  await page.locator("#showOnTaskbar").check();
  await page.locator("#save").click();
  await page.locator("#welcome").waitFor();
  assert.equal(JSON.parse(await readFile(path.join(profile,"config.json"),"utf8")).showOnTaskbar, true);
  await page.locator("#welcomeEmail").click();
  await page.locator("#form").waitFor();
  await page.locator("#autoDeleteHistory").uncheck();
  await page.locator("#save").click();
  await page.locator("#welcome").waitFor();
  assert.equal(JSON.parse(await readFile(path.join(profile,"config.json"),"utf8")).autoDeleteHistory, false);
  console.log("Configured restart, disconnect and encrypted code removal passed.");
} finally {
  await restart.close();
}
