import type { Crop, ShotKind, ShotPreview } from "../shared.js";
import { closeSettings } from "./settings.js";

const api = window.saykite;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const quick = el<HTMLButtonElement>("shotBtn");
const preview = el<HTMLButtonElement>("previewBtn");
const dialog = el<HTMLDialogElement>("screenDialog");
const canvas = el<HTMLCanvasElement>("frame");
const ctx = canvas.getContext("2d")!;
const kind = el<HTMLSelectElement>("shotKind");
const source = el<HTMLSelectElement>("shotSource");
const question = el<HTMLTextAreaElement>("shotQuestion");
const submit = el<HTMLButtonElement>("submitShot");
const reset = el<HTMLButtonElement>("resetCrop");
const refresh = el<HTMLButtonElement>("refreshShot");
const cv = el<HTMLInputElement>("useCv");
const notes = el<HTMLInputElement>("useNotes");
const status = el("shotStatus");
const error = el("shotError");
let active: ShotPreview | undefined;
let image: HTMLImageElement | undefined;
let crop: Crop | null = null;
let last: { kind: ShotKind; id: string; crop: Crop | null; width: number; height: number } | undefined;
let useCv = true;
let useNotes = true;
let version = 0;
let sending = false;
let anchor: { x: number; y: number } | undefined;

function explain(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function draw() {
  if (!active || !image) return;
  const w = canvas.width, h = canvas.height;
  ctx.drawImage(image, 0, 0, w, h);
  reset.disabled = !crop;
  let width = active.width, height = active.height;
  if (crop) {
    const x = crop.x*w, y = crop.y*h, rw = crop.width*w, rh = crop.height*h;
    ctx.fillStyle = "#050b16aa";
    ctx.beginPath();
    ctx.rect(0,0,w,h);
    ctx.rect(x,y,rw,rh);
    ctx.fill("evenodd");
    ctx.strokeStyle = "#55bcff";
    ctx.lineWidth = Math.max(1,w / 190);
    ctx.strokeRect(x,y,rw,rh);
    width = Math.round((crop.x+crop.width)*active.width)-Math.round(crop.x*active.width);
    height = Math.round((crop.y+crop.height)*active.height)-Math.round(crop.y*active.height);
  }
  el("sizeNote").textContent = width+" × "+height+" px · "+(crop ? "Selected area" : "Drag to select a region");
  submit.disabled = width < 8 || height < 8 || sending || !!anchor;
  submit.textContent = crop ? "Send selection" : "Send screenshot";
}

function release() {
  version++;
  image = active = anchor = undefined;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  canvas.hidden = true;
  submit.disabled = reset.disabled = true;
  el("sizeNote").textContent = "";
}

async function load(id: string, selection: Crop | null, width?: number, height?: number) {
  release();
  const seq = version;
  error.textContent = "";
  status.hidden = false;
  status.textContent = "Loading preview…";
  kind.disabled = source.disabled = refresh.disabled = true;
  try {
    const frame = await api.previewScreen(kind.value as ShotKind, id);
    if (seq !== version) return;
    source.replaceChildren(...frame.choices.map(s => new Option(s.label, s.id)));
    source.value = frame.sourceId;
    cv.disabled = !frame.hasCv;
    notes.disabled = !frame.hasNotes;
    cv.checked = frame.hasCv && useCv;
    notes.checked = frame.hasNotes && useNotes;
    if (!frame.preview) {
      status.textContent = "No picture available. Restore the window or choose another.";
      return;
    }
    const bitmap = new Image();
    bitmap.src = frame.preview;
    await bitmap.decode();
    if (seq !== version) return;
    image = bitmap;
    active = frame;
    canvas.width = bitmap.naturalWidth;
    canvas.height = bitmap.naturalHeight;
    canvas.hidden = false;
    status.hidden = true;
    crop = frame.width === width && frame.height === height ? selection : null;
    if (selection && !crop) error.textContent = "Size changed. Check the area before sending.";
    draw();
  } catch (e) {
    if (seq !== version) return;
    status.textContent = explain(e);
    source.replaceChildren();
  } finally {
    if (seq === version) kind.disabled = source.disabled = refresh.disabled = false;
  }
}

function point(e: PointerEvent) {
  const r = canvas.getBoundingClientRect();
  const clamp = (n: number) => Math.max(0,Math.min(1,n));
  return { x: clamp((e.clientX-r.left)/r.width), y: clamp((e.clientY-r.top)/r.height) };
}

export function wireScreen(draft: HTMLTextAreaElement, clearDraft: () => void) {
  async function sendNow() {
    if (sending || !el("form").hidden || document.querySelector("dialog[open]")) return;
    const text = draft.value;
    sending = quick.disabled = preview.disabled = true;
    quick.setAttribute("aria-busy", "true");
    try {
      const sent = await api.sendCurrentScreen(text);
      if (sent && draft.value === text) clearDraft();
    } finally {
      sending = quick.disabled = preview.disabled = false;
      quick.removeAttribute("aria-busy");
    }
  }

  function open() {
    if (sending || dialog.open || document.querySelector("dialog[open]")) return;
    closeSettings();
    if (!el("form").hidden) return;
    question.value = draft.value;
    kind.value = last?.kind ?? "screen";
    source.replaceChildren();
    dialog.showModal();
    dialog.scrollTop = 0;
    void load(last?.id ?? "", last?.crop ?? null, last?.width, last?.height);
  }
  quick.addEventListener("click", event => {
    if (event.detail <= 1) void sendNow();
  });
  preview.addEventListener("click", open);
  api.onBus(event => {
    if (event.type === "prepare-screen") void sendNow();
    if (event.type === "session-reset") {
      last = undefined;
      useCv = useNotes = true;
    }
    if (["session-reset","prepare-session","open-settings"].includes(event.type)) dialog.close();
  });
  kind.onchange = () => { source.replaceChildren(); void load("", null); };
  source.onchange = () => void load(source.value, null);
  refresh.onclick = () => void load(active?.sourceId ?? source.value, crop, active?.width, active?.height);
  reset.onclick = () => { crop = null; error.textContent = ""; draw(); };
  cv.onchange = () => { useCv = cv.checked; };
  notes.onchange = () => { useNotes = notes.checked; };
  canvas.onpointerdown = e => {
    if (e.button || !active || sending) return;
    canvas.setPointerCapture(e.pointerId);
    anchor = point(e);
    error.textContent = "";
    submit.disabled = true;
  };
  canvas.onpointermove = e => {
    if (!anchor || !canvas.hasPointerCapture(e.pointerId)) return;
    const b = point(e);
    crop = { x: Math.min(anchor.x,b.x), y: Math.min(anchor.y,b.y),
      width: Math.abs(b.x-anchor.x), height: Math.abs(b.y-anchor.y) };
    draw();
  };
  canvas.onlostpointercapture = () => { anchor = undefined; draw(); };
  el("cancelShot").onclick = () => { if (!sending) dialog.close(); };
  dialog.oncancel = e => { if (sending) e.preventDefault(); };
  dialog.onclose = () => {
    api.cancelScreen();
    release();
    source.replaceChildren();
    question.value = "";
  };
  el<HTMLFormElement>("screenForm").onsubmit = async e => {
    e.preventDefault();
    if (!active || submit.disabled || sending) return;
    sending = submit.disabled = true;
    const { token, sourceId, width, height } = active;
    const choice = { kind: kind.value as ShotKind, id: sourceId, crop, width, height };
    try {
      await api.sendScreen({ token, question: question.value, crop, includeCv: cv.checked, includeNotes: notes.checked });
      last = choice;
      clearDraft();
      dialog.close();
    } catch (e) {
      error.textContent = explain(e);
    } finally {
      sending = false;
      draw();
    }
  };
}
