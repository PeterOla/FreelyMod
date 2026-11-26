import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  safeStorage,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import fs from "node:fs";
import path from "node:path";
import { analyzeScreenshot, askAI, describeAiError } from "../src/services/ai.js";
import {
  pushPcm,
  reloadCvContext,
  resetConversation,
  startPipeline,
  stopPipeline,
} from "../src/services/audio-capture.js";
import { loadConfig, saveConfig, setSecretCodec, type AppConfig } from "../src/services/config.js";
import { buildSystemPrompt, loadCvContext } from "../src/services/cv.js";
import { eventBus, sessionRef } from "../src/services/events.js";
import { CONFIG_DIR, CV_PDF, CV_TXT, setWhisperDir } from "../src/services/paths.js";
import { SYSTEM_PROMPT } from "../src/services/prompts.js";
import { setScreenshotImpl, takeScreenshot } from "../src/services/screenshot.js";
import { runSelfTest } from "./selftest.js";
import type {
  BusMessage,
  CaptureReport,
  CaptureState,
  SettingsInput,
  SettingsState,
} from "./shared.js";

const RENDERER_DIR = path.join(__dirname, "renderer");
const ASSETS_DIR = path.join(__dirname, "assets");
const PRELOAD = path.join(__dirname, "preload.cjs");
const COLLAPSED_HEIGHT = 62;
const PROVIDERS = ["gemini", "anthropic", "openai", "openrouter"] as const;
const SOURCES = ["system", "mic", "both"] as const;

let overlayWin: BrowserWindow | null = null;
let panelWin: BrowserWindow | null = null;
let captureWin: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

let listening = false;
let captureState: CaptureState = "paused";
let captureDetail = "";
const expandedHeights = new Map<number, number>();

export const stats = { pcmBytes: 0, levelMax: 0 };

// Keep Chromium's own files next to the app's config so everything lives in one folder.
app.setPath("userData", CONFIG_DIR);
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

function emit(message: BusMessage): void {
  eventBus.emit("message", message);
}

function sendToWindows(message: BusMessage): void {
  for (const win of [overlayWin, panelWin]) {
    if (win && !win.isDestroyed()) win.webContents.send("bus", message);
  }
}

function sendStatus(): void {
  sendToWindows({ type: "status", listening, state: captureState, detail: captureDetail });
  rebuildTrayMenu();
}

function setCaptureState(state: CaptureState, detail = ""): void {
  captureState = state;
  captureDetail = detail;
  sendStatus();
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------- windows

function harden(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
}

function createOverlayWindow(
  page: string,
  bounds: { x: number; y: number; width: number; height: number },
): BrowserWindow {
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: "FreelyMod",
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  harden(win);
  win.once("ready-to-show", () => win.showInactive());
  win.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("show", rebuildTrayMenu);
  win.on("hide", rebuildTrayMenu);
  void win.loadFile(path.join(RENDERER_DIR, page));
  return win;
}

async function applyContentProtection(): Promise<void> {
  const hide = (await loadConfig()).hideFromCapture !== false;
  for (const win of [overlayWin, panelWin]) {
    if (win && !win.isDestroyed()) win.setContentProtection(hide);
  }
}

function overlaysVisible(): boolean {
  return [overlayWin, panelWin].some((w) => w && !w.isDestroyed() && w.isVisible());
}

function showOverlays(): void {
  for (const win of [overlayWin, panelWin]) {
    if (win && !win.isDestroyed()) win.showInactive();
  }
}

function toggleOverlays(): void {
  if (overlaysVisible()) {
    for (const win of [overlayWin, panelWin]) win?.hide();
  } else {
    showOverlays();
  }
}

function openSettings(): void {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 480,
    height: 720,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    backgroundColor: "#1b1b1b",
    title: "FreelyMod settings",
    icon: path.join(ASSETS_DIR, "icon.ico"),
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  settingsWin.setMenu(null);
  harden(settingsWin);
  settingsWin.once("ready-to-show", () => settingsWin?.show());
  settingsWin.on("closed", () => {
    settingsWin = null;
  });
  void settingsWin.loadFile(path.join(RENDERER_DIR, "settings.html"));
}

// ---------------------------------------------------------------- listening

async function startListening(): Promise<void> {
  if (!captureWin) return;
  const config = await loadConfig();
  await startPipeline();
  listening = true;
  setCaptureState("starting");
  if (process.env.FREELYMOD_NO_CAPTURE) {
    setCaptureState("listening", "Capture disabled for testing");
    return;
  }
  const request = {
    source: config.audioSource ?? "system",
    micDeviceId: config.micDeviceId ?? "",
  };
  try {
    // The second argument marks the call as a user gesture, which screen and
    // audio capture require.
    await captureWin.webContents.executeJavaScript(
      `window.startCapture(${JSON.stringify(request)})`,
      true,
    );
  } catch (e) {
    setCaptureState("error", errorText(e));
  }
}

async function stopListening(): Promise<void> {
  listening = false;
  stopPipeline();
  if (captureWin && !captureWin.isDestroyed()) {
    try {
      await captureWin.webContents.executeJavaScript("window.stopCapture()", true);
    } catch {
      // The window is going away; nothing left to stop.
    }
  }
  setCaptureState("paused");
}

async function toggleListening(): Promise<void> {
  if (listening) await stopListening();
  else await startListening();
}

// ---------------------------------------------------------------- sessions

/**
 * Start again with empty windows: clear the transcript and the answers, drop
 * anything half heard, silence an answer that is still arriving, and listen.
 */
export async function newSession(): Promise<void> {
  sessionRef.id++;
  resetConversation();
  sendToWindows({ type: "session-reset" });
  showOverlays();
  if (!listening) await startListening();
}

// ---------------------------------------------------------------- asking

async function systemPrompt(): Promise<string> {
  let cv = "";
  try {
    cv = await loadCvContext();
  } catch {
    // An unreadable background file should not block an answer.
  }
  return buildSystemPrompt(cv, SYSTEM_PROMPT);
}

async function streamAnswer(chunks: AsyncGenerator<string>): Promise<void> {
  const session = sessionRef.id;
  try {
    for await (const chunk of chunks) {
      if (session !== sessionRef.id) return;
      emit({ type: "ai-chunk", content: chunk });
    }
  } catch (e) {
    if (session === sessionRef.id) emit({ type: "error", content: describeAiError(e) });
  } finally {
    if (session === sessionRef.id) emit({ type: "ai-done" });
  }
}

export async function ask(question: string): Promise<void> {
  const text = question.trim();
  if (!text) return;
  emit({ type: "question", content: text });
  await streamAnswer(askAI(text, await systemPrompt()));
}

export async function screenshotAndAsk(question: string): Promise<void> {
  const text = question.trim();
  emit({ type: "question", content: text ? `Screenshot: ${text}` : "Screenshot" });
  let file = "";
  try {
    file = await takeScreenshot();
  } catch (e) {
    emit({ type: "error", content: `Could not capture the screen: ${errorText(e)}` });
    emit({ type: "ai-done" });
    return;
  }
  await streamAnswer(analyzeScreenshot(file, text, await systemPrompt()));
  fs.unlink(file, () => {});
}

async function captureScreenTo(filename: string): Promise<void> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    },
  });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!source || source.thumbnail.isEmpty()) throw new Error("no screen available");
  await fs.promises.writeFile(filename, source.thumbnail.toPNG());
}

// ---------------------------------------------------------------- settings

function cvName(): string {
  if (fs.existsSync(CV_TXT)) return "cv.txt";
  if (fs.existsSync(CV_PDF)) return "cv.pdf";
  return "";
}

async function settingsState(): Promise<SettingsState> {
  const config = await loadConfig();
  return {
    provider: config.provider ?? "",
    model: config.model ?? "",
    hasApiKey: Boolean(config.apiKey),
    keyProtected: safeStorage.isEncryptionAvailable(),
    audioSource: config.audioSource ?? "system",
    micDeviceId: config.micDeviceId ?? "",
    hideFromCapture: config.hideFromCapture !== false,
    cvName: cvName(),
    dataDir: CONFIG_DIR,
    version: app.getVersion(),
  };
}

async function saveSettings(input: SettingsInput): Promise<SettingsState> {
  if (!PROVIDERS.includes(input.provider)) throw new Error("Choose an AI provider.");
  if (!SOURCES.includes(input.audioSource)) throw new Error("Choose an audio source.");
  const model = String(input.model ?? "").trim();
  if (!model) throw new Error("Enter a model name.");
  const patch: Partial<AppConfig> = {
    provider: input.provider,
    model,
    audioSource: input.audioSource,
    micDeviceId: String(input.micDeviceId ?? ""),
    hideFromCapture: Boolean(input.hideFromCapture),
  };
  const key = String(input.apiKey ?? "").trim();
  if (key) patch.apiKey = key;
  await saveConfig(patch);
  await applyContentProtection();
  if (listening) {
    await stopListening();
    await startListening();
  }
  return settingsState();
}

async function pickCv(): Promise<{ state: SettingsState; error: string }> {
  const options = {
    title: "Choose your CV or background notes",
    properties: ["openFile" as const],
    filters: [{ name: "CV", extensions: ["pdf", "txt", "md"] }],
  };
  const result = settingsWin
    ? await dialog.showOpenDialog(settingsWin, options)
    : await dialog.showOpenDialog(options);
  const picked = result.filePaths[0];
  if (result.canceled || !picked) return { state: await settingsState(), error: "" };

  const isPdf = path.extname(picked).toLowerCase() === ".pdf";
  await fs.promises.mkdir(CONFIG_DIR, { recursive: true });
  await fs.promises.rm(CV_TXT, { force: true });
  await fs.promises.rm(CV_PDF, { force: true });
  await fs.promises.copyFile(picked, isPdf ? CV_PDF : CV_TXT);
  let error = "";
  try {
    const text = await loadCvContext();
    if (!text.trim()) error = "No text could be read from that file.";
  } catch (e) {
    error = `That file could not be read: ${errorText(e)}`;
  }
  if (error) {
    await fs.promises.rm(CV_TXT, { force: true });
    await fs.promises.rm(CV_PDF, { force: true });
  }
  await reloadCvContext();
  return { state: await settingsState(), error };
}

async function removeCv(): Promise<SettingsState> {
  await fs.promises.rm(CV_TXT, { force: true });
  await fs.promises.rm(CV_PDF, { force: true });
  await reloadCvContext();
  return settingsState();
}

// ---------------------------------------------------------------- tray

function rebuildTrayMenu(): void {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: overlaysVisible() ? "Hide overlay" : "Show overlay",
        accelerator: "Ctrl+Alt+H",
        click: toggleOverlays,
      },
      {
        label: "New session",
        accelerator: "Ctrl+Alt+N",
        click: () => void newSession(),
      },
      {
        label: listening ? "Pause listening" : "Resume listening",
        accelerator: "Ctrl+Alt+L",
        click: () => void toggleListening(),
      },
      {
        label: "Answer what is on screen",
        accelerator: "Ctrl+Alt+S",
        click: () => void screenshotAndAsk(""),
      },
      { type: "separator" },
      { label: "Settings…", click: openSettings },
      { label: "Open data folder", click: () => void shell.openPath(CONFIG_DIR) },
      { type: "separator" },
      { label: "Quit FreelyMod", click: quit },
    ]),
  );
}

function quit(): void {
  quitting = true;
  stopPipeline();
  app.quit();
}

// ---------------------------------------------------------------- ipc

function ownWindow(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

function isOverlay(win: BrowserWindow | null): win is BrowserWindow {
  return win !== null && (win === overlayWin || win === panelWin);
}

function registerIpc(): void {
  ipcMain.on("win:hide", (event) => ownWindow(event)?.hide());

  ipcMain.on("win:collapse", (event) => {
    const win = ownWindow(event);
    if (!isOverlay(win)) return;
    const bounds = win.getBounds();
    const saved = expandedHeights.get(win.id);
    if (saved !== undefined) {
      expandedHeights.delete(win.id);
      win.setBounds({ ...bounds, height: saved });
    } else {
      expandedHeights.set(win.id, bounds.height);
      win.setBounds({ ...bounds, height: COLLAPSED_HEIGHT });
    }
  });

  ipcMain.handle("win:get-size", (event) => {
    const win = ownWindow(event);
    return win ? win.getSize() : [0, 0];
  });

  ipcMain.on("win:set-size", (event, width: number, height: number) => {
    const win = ownWindow(event);
    if (!isOverlay(win) || !Number.isFinite(width) || !Number.isFinite(height)) return;
    expandedHeights.delete(win.id);
    const bounds = win.getBounds();
    win.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: Math.round(Math.min(1600, Math.max(240, width))),
      height: Math.round(Math.min(1600, Math.max(160, height))),
    });
  });

  ipcMain.on("ask", (_event, question: string) => void ask(String(question ?? "")));
  ipcMain.on("screenshot", (_event, question: string) =>
    void screenshotAndAsk(String(question ?? "")),
  );
  ipcMain.on("settings:open", openSettings);
  ipcMain.on("listening:toggle", () => void toggleListening());
  ipcMain.on("session:new", () => void newSession());
  ipcMain.on("status:request", sendStatus);
  ipcMain.on("data-dir:open", () => void shell.openPath(CONFIG_DIR));

  ipcMain.handle("settings:get", () => settingsState());
  ipcMain.handle("settings:save", (_event, input: SettingsInput) => saveSettings(input));
  ipcMain.handle("settings:pick-cv", () => pickCv());
  ipcMain.handle("settings:remove-cv", () => removeCv());

  ipcMain.on("pcm", (event, pcm: Uint8Array, level: number) => {
    if (!captureWin || event.sender !== captureWin.webContents || !listening) return;
    const buffer = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    stats.pcmBytes += buffer.length;
    if (level > stats.levelMax) stats.levelMax = level;
    pushPcm(buffer);
    if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) {
      panelWin.webContents.send("bus", { type: "level", value: level } satisfies BusMessage);
    }
  });

  ipcMain.on("capture:report", (event, report: CaptureReport) => {
    if (!captureWin || event.sender !== captureWin.webContents || !listening) return;
    setCaptureState(report.state, String(report.message ?? ""));
  });
}

// ---------------------------------------------------------------- startup

async function start(): Promise<void> {
  app.setAppUserModelId("com.freelymod.app");

  setWhisperDir(
    app.isPackaged
      ? path.join(process.resourcesPath, "whisper")
      : path.join(app.getAppPath(), "vendor", "whisper"),
  );

  if (safeStorage.isEncryptionAvailable()) {
    setSecretCodec({
      encrypt: (plain) => safeStorage.encryptString(plain).toString("base64"),
      decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, "base64")),
    });
  }

  setScreenshotImpl(captureScreenTo);

  // Only our own pages ask for anything, and they only ever need audio and the
  // screen-audio loopback.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === "media" || permission === "display-capture");
  });
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer
      .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        const source = sources[0];
        if (!source) throw new Error("no screen");
        callback({ video: source, audio: "loopback" });
      })
      .catch(() => callback({}));
  });

  registerIpc();
  eventBus.on("message", sendToWindows);

  const area = screen.getPrimaryDisplay().workArea;
  panelWin = createOverlayWindow("panel.html", {
    x: area.x + 16,
    y: area.y + 16,
    width: 300,
    height: Math.min(520, area.height - 32),
  });
  overlayWin = createOverlayWindow("overlay.html", {
    x: area.x + area.width - 380 - 16,
    y: area.y + 16,
    width: 380,
    height: Math.min(440, area.height - 32),
  });
  await applyContentProtection();

  captureWin = new BrowserWindow({
    show: false,
    width: 200,
    height: 100,
    skipTaskbar: true,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  harden(captureWin);
  await captureWin.loadFile(path.join(RENDERER_DIR, "capture.html"));

  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS_DIR, "tray.png")));
  tray.setToolTip("FreelyMod");
  tray.on("click", toggleOverlays);
  rebuildTrayMenu();

  // register() returns false when another program already owns the keys.
  const shortcuts = {
    "Ctrl+Alt+H": globalShortcut.register("Control+Alt+H", toggleOverlays),
    "Ctrl+Alt+L": globalShortcut.register("Control+Alt+L", () => void toggleListening()),
    "Ctrl+Alt+S": globalShortcut.register("Control+Alt+S", () => void screenshotAndAsk("")),
    "Ctrl+Alt+N": globalShortcut.register("Control+Alt+N", () => void newSession()),
  };
  const taken = Object.entries(shortcuts).filter(([, ok]) => !ok).map(([keys]) => keys);
  if (taken.length) {
    emit({
      type: "error",
      content: `Another program is using ${taken.join(", ")}. Use the tray icon for that action instead.`,
    });
  }

  await startListening();

  const config = await loadConfig();
  if (!config.provider || !config.apiKey || !config.model) openSettings();

  runSelfTest({
    windows: () => ({ overlay: overlayWin, panel: panelWin, settings: settingsWin }),
    ask,
    screenshotAndAsk,
    captureScreenTo,
    saveSettings,
    openSettings,
    newSession,
    shortcuts,
    stats,
    status: () => ({ listening, captureState, captureDetail }),
    quit,
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showOverlays);
  app.on("window-all-closed", () => {
    // Stays in the tray until the user chooses Quit.
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("before-quit", () => {
    quitting = true;
  });
  void app.whenReady().then(start).catch((e) => {
    dialog.showErrorBox("FreelyMod could not start", errorText(e));
    app.exit(1);
  });
}
