import { desktopCapturer, screen, type NativeImage } from "electron";
import { randomUUID } from "node:crypto";
import type { Crop, ShotKind, ShotPreview } from "./shared.js";

let sequence = 0;
let pending: { token: string; image: NativeImage } | undefined;
const MAX_PNG_BYTES = 8_700_000;

// A quick send never creates a preview, sends pixels to the renderer or
// reuses a crop. Select the display before waiting for desktop capture.
export async function captureCurrentScreen(): Promise<string> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const scale = Math.min(display.scaleFactor, 2560 / Math.max(display.size.width, display.size.height));
  const sources = await desktopCapturer.getSources({
    types: ["screen"], fetchWindowIcons: false,
    thumbnailSize: { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) },
  });
  const target = sources.find(s => s.display_id === String(display.id)) ??
    (sources.length === 1 && screen.getAllDisplays().length === 1 ? sources[0] : undefined);
  if (!target) throw new Error("Could not identify this display. Use Crop to choose a source.");
  const image = target.thumbnail;
  if (image.isEmpty()) throw new Error("No screen image available. Try again or use Crop.");
  let bytes = image.toPNG();
  if (bytes.length > MAX_PNG_BYTES) {
    // Dense photos can exceed the relay limit. Fit the whole display in ~2 MP.
    const { width, height } = image.getSize();
    const factor = Math.min(0.9, Math.sqrt(2_000_000 / (width * height)));
    bytes = image.resize({ width: Math.round(width * factor), quality: "good" }).toPNG();
  }
  if (!bytes.length || bytes.length > MAX_PNG_BYTES) throw new Error("Use Crop to send a smaller area.");
  return bytes.toString("base64");
}

export function discardFrame() {
  sequence++;
  pending = undefined;
}

export async function previewFrame(kind: ShotKind, sourceId: string, self: string):
  Promise<Omit<ShotPreview, "hasCv" | "hasNotes">> {
  discardFrame();
  const current = sequence;
  if (kind !== "screen" && kind !== "window") throw new Error("Choose a screen or window.");
  const nearest = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const displays = screen.getAllDisplays();
  const width = Math.max(...displays.map(d => Math.round(d.size.width * d.scaleFactor)));
  const height = Math.max(...displays.map(d => Math.round(d.size.height * d.scaleFactor)));
  const sources = (await desktopCapturer.getSources({
    types: [kind], thumbnailSize: { width, height }, fetchWindowIcons: false,
  })).filter(s => s.id !== self && (kind === "screen" || s.name.trim()));
  if (current !== sequence) throw new Error("Preview closed.");
  if (!sources.length) throw new Error("No sources available. Restore the window and try again.");
  const target = sourceId ? sources.find(s => s.id === sourceId)
    : (kind === "screen" && sources.find(s => s.display_id === String(nearest.id))) || sources[0];
  if (!target) throw new Error("That source closed. Refresh to choose another.");
  const image = target.thumbnail;
  const choices = sources.map((s, i) => ({ id: s.id, label: kind === "screen"
    ? "Display " + (i + 1) + (s.display_id === String(screen.getPrimaryDisplay().id) ? " (primary)" : "")
    : s.name.slice(0, 110) }));
  const token = randomUUID();
  if (image.isEmpty()) return { token: "", sourceId: target.id, choices, preview: "", width: 0, height: 0 };
  const size = image.getSize();
  const small = size.width > 1100 ? image.resize({ width: 1100, quality: "best" }) : image;
  pending = { token, image };
  return { token, sourceId: target.id, choices, preview: small.toDataURL(), ...size };
}

export function takeFrame(token: string, crop: Crop | null) {
  if (!pending || pending.token !== token) throw new Error("Refresh the preview before sending.");
  let image = pending.image;
  if (crop) {
    const { width, height } = image.getSize();
    const { x, y, width: w, height: h } = crop;
    if (![x,y,w,h].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
        w + x > 1.000001 || h + y > 1.000001) throw new Error("Draw a region inside the preview.");
    const left = Math.round(x * width), top = Math.round(y * height);
    const rect = { x: left, y: top, width: Math.round((x+w)*width)-left, height: Math.round((y+h)*height)-top };
    if (rect.width < 8 || rect.height < 8) throw new Error("Choose a larger region.");
    image = image.crop(rect);
  }
  const bytes = image.toPNG();
  if (bytes.length > MAX_PNG_BYTES || image.getSize().width * image.getSize().height > 34_000_000) {
    throw new Error("Image too large. Draw a smaller region.");
  }
  discardFrame();
  return bytes.toString("base64");
}
