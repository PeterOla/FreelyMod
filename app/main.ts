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
import { answerInterview, clearConversation, setLocalConversation, streamReply } from "../src/services/reply.js";
import { MINI, modelMode } from "../src/services/model-routing.js";
import { askDesktop, cancelDesktopReplies, checkAccess, localModel, requestEmailCode, verifyEmailCode } from "../src/services/cloud.js";
import { captureCurrentScreen, discardFrame, previewFrame, takeFrame } from "./screen.js";
import {
  referenceData,
  speechTurn,
  pushPcm,
  reloadCvContext,
  resetConversation,
  startPipeline,
  stopPipeline,
} from "../src/services/audio-capture.js";
import { readAccessCode, readGoogleEmail, loadConfig, protectAccessCode, saveConfig, setSecretCodec, type AppConfig } from "../src/services/config.js";
import { signInWithGoogle } from "./google-signin.js";
import { readBackgroundFile } from "../src/services/cv.js";
import { eventBus, sessionRef } from "../src/services/events.js";
import { CONFIG_DIR, CV_PDF, CV_TXT, setWhisperDir } from "../src/services/paths.js";
import { runSelfTest } from "./selftest.js";
import { SessionHistory } from "./history.js";
import type {
  BusMessage,
  CaptureReport,
  CaptureState,
  ShotInput,
  ShotKind,
  SettingsInput,
  SettingsState,
} from "./shared.js";

const RENDERER_DIR = path.join(__dirname, "renderer");
const ASSETS_DIR = path.join(__dirname, "assets");
const PRELOAD = path.join(__dirname, "preload.cjs");
const COLLAPSED_HEIGHT = 56;
const SOURCES = ["system", "mic", "both"] as const;

let overlayWin: BrowserWindow | null = null;
let saving = false;
let googleLogin: AbortController | undefined;
let tray: Tray | null = null;
let quitting = false;
let history: SessionHistory;

let connected = false;
let listening = false;
let captureState: CaptureState = "paused";
let captureDetail = "";
let expandedHeight: number | null = null;

export const stats = { pcmBytes: 0, levelMax: 0 };

// Keep Chromium's own files next to the app's config so everything lives in one folder.
app.setPath("userData", CONFIG_DIR);
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

function sendToWindow(message: BusMessage): void {
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send("bus", message);
}

function sendStatus(): void {
  sendToWindow({ type: "status", listening, state: captureState, detail: captureDetail });
  rebuildTrayMenu();
}

function setCaptureState(state: CaptureState, detail = ""): void {
  if (state === "error") history.record({ type: "error", content: "Audio capture failed. " + detail });
  captureState = state;
  captureDetail = detail;
  sendStatus();
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------- windows

function harden(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
}

async function createOverlayWindow(config: AppConfig): Promise<void> {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(466, area.width - 32);
  const win = new BrowserWindow({
    x: area.x + area.width - width - 16,
    y: area.y + 16,
    width,
    height: Math.min(616, area.height - 32),
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: config.showOnTaskbar === false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: "Saykite",
    icon: nativeImage.createFromPath(path.join(ASSETS_DIR, "saykite.png")).resize({ width: 256 }),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  overlayWin = win;
  win.setContentProtection(config.hideFromCapture !== false);
  win.setAlwaysOnTop(true, "screen-saver");
  harden(win);
  win.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("show", rebuildTrayMenu);
  win.on("hide", rebuildTrayMenu);
  await win.loadFile(path.join(RENDERER_DIR, "overlay.html"), { hash: connected ? "" : "welcome" });
}

function showOverlay(): void {
  overlayWin?.showInactive();
}

function toggleOverlay(): void {
  if (overlayWin?.isVisible()) overlayWin.hide();
  else showOverlay();
}

function expand(): void {
  if (!overlayWin || expandedHeight === null) return;
  overlayWin.setBounds({ ...overlayWin.getBounds(), height: expandedHeight });
  expandedHeight = null;
}

function openSettings(): void {
  expand();
  overlayWin?.show();
  overlayWin?.focus();
  sendToWindow({ type: "open-settings" });
}

// ---------------------------------------------------------------- listening

async function startListening(): Promise<void> {
  if (!connected) { showOverlay(); return; }
  if (!overlayWin) return;
  const config = await loadConfig();
  await startPipeline();
  speechTurn.setSpeed(config.replySpeed);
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
    await overlayWin.webContents.executeJavaScript(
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
  if (overlayWin && !overlayWin.isDestroyed()) {
    try {
      await overlayWin.webContents.executeJavaScript("window.stopCapture()", true);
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
 * Start again with an empty overlay: clear the transcript and the answers, drop
 * anything half heard, silence an answer that is still arriving, and listen.
 */
export async function newSession(context = ""): Promise<void> {
  cancelDesktopReplies();
  discardFrame();
  sessionRef.id++;
  sessionRef.context = context.trim();
  history.finish();
  history.setContext(sessionRef.context);
  resetConversation();
  expand();
  sendToWindow({ type: "session-reset" });
  showOverlay();
  if (!listening) await startListening();
}

function prepareSession(): void {
  if (!connected) { showOverlay(); return; }
  expand();
  overlayWin?.show();
  overlayWin?.focus();
  sendToWindow({ type: "prepare-session" });
}

// ---------------------------------------------------------------- asking

export async function ask(question: string): Promise<void> {
  const text = question.trim();
  if (!text) return;
  await answerInterview("typed", text, referenceData(), Date.now());
}

function prepareScreen() {
  if (!connected) { showOverlay(); return; }
  // Read the draft without bringing the overlay in front of the target.
  sendToWindow({ type: "prepare-screen" });
}

function answerScreen(text: string, png: string, startedAt: number, includeCv = true, includeNotes = true) {
  clearConversation();
  const { cv, notes } = referenceData();
  const data = { question: text, png, cv: includeCv ? cv : "", notes: includeNotes ? notes : "" };
  void streamReply(text ? "Screen · " + text : "Answer the active question or task on this screen.", onModel => askDesktop(data, onModel), {
    source: "screen", question: text, startedAt, cvIncluded: !!data.cv, notes: data.notes,
  });
}

async function sendCurrentScreen(question: string): Promise<boolean> {
  const startedAt = Date.now();
  const session = sessionRef.id;
  try {
    if (!configured(await loadConfig())) throw new Error("Connect Saykite in Settings first.");
    if (session !== sessionRef.id || quitting) return false;
    const png = await captureCurrentScreen();
    if (session !== sessionRef.id || quitting) return false;
    answerScreen(question.trim(), png, startedAt);
    return true;
  } catch (err) {
    if (session === sessionRef.id && !quitting) {
      history.screenFailure(question.trim(), startedAt, errorText(err));
      sendToWindow({ type: "error", content: errorText(err) });
    }
    return false;
  } finally {
    if (session === sessionRef.id && !quitting) {
      expand();
      if (!overlayWin?.isVisible()) showOverlay();
    }
  }
}

async function submitFrame(input: ShotInput) {
  const startedAt = Date.now();
  const session = sessionRef.id;
  const text = input.question.trim();
  try {
    if (!configured(await loadConfig())) throw new Error("Sign in to Saykite in Settings first.");
    if (session !== sessionRef.id) throw new Error("Session changed. Refresh your preview.");
    const png = takeFrame(input.token, input.crop);
    answerScreen(text, png, startedAt, input.includeCv, input.includeNotes);
  } catch (err) {
    if (session === sessionRef.id) history.screenFailure(text, startedAt, errorText(err));
    throw err;
  }
}

// ---------------------------------------------------------------- settings

function cvName(): string {
  if (fs.existsSync(CV_TXT)) return "cv.txt";
  if (fs.existsSync(CV_PDF)) return "cv.pdf";
  return "";
}

async function settingsState(): Promise<SettingsState> {
  const config = await loadConfig();
  const directModel = localModel(config);
  return {
    connected: !!directModel || !!readAccessCode(config),
    googleEmail: readGoogleEmail(config),
    autoDeleteHistory: config.autoDeleteHistory === true,
    directModel,
    modelMode: modelMode(config.localModelMode),
    replySpeed: config.replySpeed ?? "balanced",
    keyProtected: safeStorage.isEncryptionAvailable(),
    audioSource: config.audioSource ?? "system",
    micDeviceId: config.micDeviceId ?? "",
    hideFromCapture: config.hideFromCapture !== false,
    showOnTaskbar: config.showOnTaskbar !== false,
    cvName: cvName(),
    dataDir: CONFIG_DIR,
    version: app.getVersion(),
  };
}

function configured(config: AppConfig): boolean {
  return !!readAccessCode(config) || !!localModel(config);
}

async function disconnect() {
  if (saving) throw new Error("Wait until settings are saved.");
  saving = true;
  try {
    cancelDesktopReplies();
    discardFrame();
    sessionRef.id++;
    sessionRef.context = "";
    history.finish();
    resetConversation();
    await stopListening();
    connected = false;
    await saveConfig({ accessEnc: undefined, googleEmailEnc: undefined, localOpenRouter: undefined, localModelMode: undefined });
    sendToWindow({ type: "session-reset" });
    return settingsState();
  } finally { saving = false; }
}

async function connectGoogle(input: SettingsInput) {
  if (googleLogin || saving) throw new Error("Please finish the current sign-in first.");
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows account protection is unavailable.");
  const controller = googleLogin = new AbortController();
  try {
    const account = await signInWithGoogle(url => shell.openExternal(url), controller.signal);
    controller.signal.throwIfAborted();
    const { email, status } = account;
    if (account.status === "linked") {
      const state = await saveSettings(input, account);
      return { state, email, status };
    }
    if (status === "unlinked" && !configured(await loadConfig())) {
      await saveConfig({ googleEmailEnc: protectAccessCode(email) });
    }
    return { state: await settingsState(), status, email };
  } finally {
    googleLogin = undefined;
    if (!quitting) showOverlay();
  }
}

async function saveSettings(input: SettingsInput, google?: { email: string; code: string }): Promise<SettingsState> {
  if (saving) throw new Error("Settings are already being saved.");
  saving = true;
  try {
    if (!SOURCES.includes(input.audioSource)) throw new Error("Choose an audio source.");
    const existing = await loadConfig();
    const taskbarChanged = typeof input.showOnTaskbar === "boolean" &&
      input.showOnTaskbar !== (existing.showOnTaskbar !== false);
    const patch: Partial<AppConfig> = {
      audioSource: input.audioSource,
      replySpeed: input.replySpeed ?? "balanced",
      micDeviceId: String(input.micDeviceId ?? ""),
      hideFromCapture: Boolean(input.hideFromCapture),
    };

    const code = google?.code ?? (input.emailSignIn ? await verifyEmailCode(input.emailSignIn) : undefined);
    if (code) {
      await checkAccess(code);
      patch.accessEnc = protectAccessCode(code);
      patch.googleEmailEnc = google ? protectAccessCode(google.email) : undefined;
      patch.localOpenRouter = undefined;
      patch.localModelMode = undefined;
    } else if (!configured(existing) && !taskbarChanged &&
      (typeof input.autoDeleteHistory !== "boolean" || input.autoDeleteHistory === (existing.autoDeleteHistory === true))) {
      throw new Error("Sign in with Google or verify your registered email.");
    }
    if (!code && input.modelMode !== undefined && localModel(existing) === MINI) {
      patch.localModelMode = modelMode(input.modelMode);
    }
    if (typeof input.autoDeleteHistory === "boolean") patch.autoDeleteHistory = input.autoDeleteHistory;
    if (taskbarChanged) patch.showOnTaskbar = input.showOnTaskbar;
    const saved = await saveConfig(patch);
    if (code) clearConversation();
    configureHistory(saved);
    speechTurn.setSpeed(patch.replySpeed);
    overlayWin?.setContentProtection(patch.hideFromCapture !== false);
    if (taskbarChanged) overlayWin?.setSkipTaskbar(saved.showOnTaskbar === false);
    if (listening && (existing.audioSource !== patch.audioSource || existing.micDeviceId !== patch.micDeviceId)) {
      await stopListening();
      await startListening();
    } else if (!listening && !configured(existing) && configured(saved)) {
      await startListening();
    }
    return settingsState();
  } finally {
    saving = false;
  }
}

async function pickCv(): Promise<{ state: SettingsState; error: string }> {
  const options = {
    title: "Choose your CV or background notes",
    properties: ["openFile" as const],
    filters: [{ name: "CV", extensions: ["pdf", "txt", "md"] }],
  };
  const result = overlayWin
    ? await dialog.showOpenDialog(overlayWin, options)
    : await dialog.showOpenDialog(options);
  const picked = result.filePaths[0];
  if (result.canceled || !picked) return { state: await settingsState(), error: "" };

  const isPdf = path.extname(picked).toLowerCase() === ".pdf";
  const target = isPdf ? CV_PDF : CV_TXT;
  try {
    const text = await readBackgroundFile(picked);
    if (!text.trim()) return { state: await settingsState(), error: "No text could be read from that file." };
    // A failed import should never delete the CV already being used.
    await fs.promises.mkdir(CONFIG_DIR, { recursive: true });
    if (path.resolve(picked) !== path.resolve(target)) {
      const staged = target + ".part";
      try {
        await fs.promises.copyFile(picked, staged);
        await fs.promises.rename(staged, target);
      } finally {
        await fs.promises.rm(staged, { force: true });
      }
    }
    await fs.promises.rm(isPdf ? CV_TXT : CV_PDF, { force: true });
    await reloadCvContext(text);
  } catch (e) {
    return { state: await settingsState(), error: `Could not import file: ${errorText(e)}` };
  }
  return { state: await settingsState(), error: "" };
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
        label: overlayWin?.isVisible() ? "Hide overlay" : "Show overlay",
        accelerator: "Ctrl+Alt+H",
        click: toggleOverlay,
      },
      {
        label: "New session",
        accelerator: "Ctrl+Alt+N",
        click: prepareSession,
      },
      {
        label: listening ? "Pause listening" : "Resume listening",
        accelerator: "Ctrl+Alt+L",
        click: () => void toggleListening(),
      },
      {
        label: "Send screen with CV and session notes",
        accelerator: "Ctrl+Alt+S",
        click: prepareScreen,
      },
      { type: "separator" },
      { label: "Settings…", click: openSettings },
      { label: "Open data folder", click: () => void shell.openPath(CONFIG_DIR) },
      { type: "separator" },
      { label: "Quit Saykite", click: quit },
    ]),
  );
}

function quit(): void {
  quitting = true;
  cancelDesktopReplies();
  discardFrame();
  stopPipeline();
  app.quit();
}

// ---------------------------------------------------------------- ipc

function ownWindow(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

function isOverlay(win: BrowserWindow | null): win is BrowserWindow {
  return win !== null && win === overlayWin;
}

function registerIpc(): void {
  ipcMain.on("win:minimize", event => ownWindow(event)?.minimize());
  ipcMain.on("win:hide", (event) => ownWindow(event)?.hide());

  ipcMain.on("win:collapse", (event) => {
    const win = ownWindow(event);
    if (!isOverlay(win)) return;
    const bounds = win.getBounds();
    if (expandedHeight !== null) {
      expand();
    } else {
      expandedHeight = bounds.height;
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
    if (expandedHeight !== null) return;
    const bounds = win.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const w = Math.round(Math.min(area.width, Math.max(360, width)));
    const h = Math.round(Math.min(area.height, Math.max(406, height)));
    win.setBounds({
      x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - w)),
      y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - h)),
      width: w,
      height: h,
    });
  });

  ipcMain.on("ask", (_event, question: string) => void ask(String(question ?? "")));
  ipcMain.handle("screen:quick", (event, question: string) => {
    if (!isOverlay(ownWindow(event))) throw new Error("Invalid window.");
    return sendCurrentScreen(String(question ?? ""));
  });
  ipcMain.handle("screen:preview", async (event, kind: ShotKind, id: string) => {
    const win = ownWindow(event);
    if (!isOverlay(win)) throw new Error("Invalid window.");
    const previous = sessionRef.id;
    try {
      const preview = await previewFrame(kind, id, win.getMediaSourceId());
      const { cv, notes } = referenceData();
      return { ...preview, hasCv: !!cv, hasNotes: !!notes };
    } catch (err) {
      if (previous === sessionRef.id && errorText(err) !== "Preview closed.") {
        history.record({ type: "error", content: "Screen preview failed. " + errorText(err) });
      }
      throw err;
    }
  });
  ipcMain.on("screen:cancel", discardFrame);
  ipcMain.handle("screen:send", (event, input: ShotInput) => {
    if (!isOverlay(ownWindow(event))) throw new Error("Invalid window.");
    return submitFrame(input);
  });
  ipcMain.handle("settings:disconnect", disconnect);
  ipcMain.on("settings:open", openSettings);
  ipcMain.on("privacy:open", () => {
    void shell.openExternal("https://api.measuredtake.com/saykite/privacy").catch(() =>
      sendToWindow({ type: "error", content: "Could not open the Saykite privacy notice." }));
  });
  ipcMain.on("listening:toggle", () => void toggleListening());
  ipcMain.handle("session:new", (_event, context: string) => newSession(context));
  ipcMain.handle("session:context", () => ({ text: sessionRef.context, cvName: cvName() }));
  ipcMain.handle("session:save-context", (_event, text: string) => {
    if (text.trim() !== sessionRef.context) clearConversation();
    sessionRef.context = text.trim();
    history.setContext(sessionRef.context);
  });
  ipcMain.handle("history:list", event => {
    if (!isOverlay(ownWindow(event))) throw new Error("Invalid window.");
    return history.list();
  });
  ipcMain.handle("history:read", (event, id: string) => {
    if (!isOverlay(ownWindow(event))) throw new Error("Invalid window.");
    return history.get(id);
  });
  ipcMain.handle("history:delete", (event, id: string) => {
    if (!isOverlay(ownWindow(event))) throw new Error("Invalid window.");
    return history.remove(id);
  });
  ipcMain.on("status:request", sendStatus);
  ipcMain.on("data-dir:open", () => void shell.openPath(CONFIG_DIR));

  ipcMain.handle("settings:get", () => settingsState());
  ipcMain.handle("settings:request-email-code", (_event, email: string) => requestEmailCode(email));
  ipcMain.handle("settings:google", (event, input: SettingsInput) => {
    if (!isOverlay(ownWindow(event))) throw new Error("Invalid window.");
    return connectGoogle(input);
  });
  ipcMain.on("settings:cancel-google", event => {
    if (isOverlay(ownWindow(event))) googleLogin?.abort();
  });
  ipcMain.handle("settings:save", (_event, input: SettingsInput) => saveSettings(input));
  ipcMain.handle("settings:pick-cv", () => pickCv());
  ipcMain.handle("settings:remove-cv", () => removeCv());

  ipcMain.on("pcm", (event, pcm: Uint8Array, level: number) => {
    if (!overlayWin || event.sender !== overlayWin.webContents || !listening) return;
    const buffer = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    stats.pcmBytes += buffer.length;
    if (level > stats.levelMax) stats.levelMax = level;
    pushPcm(buffer);
    if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) {
      overlayWin.webContents.send("bus", { type: "level", value: level } satisfies BusMessage);
    }
  });

  ipcMain.on("capture:report", (event, report: CaptureReport) => {
    if (!overlayWin || event.sender !== overlayWin.webContents || !listening) return;
    setCaptureState(report.state, String(report.message ?? ""));
  });
}

// ---------------------------------------------------------------- startup

function configureHistory(config: AppConfig) {
  connected = configured(config);
  const model = localModel(config);
  setLocalConversation(connected);
  history.configure(model, config.replySpeed ?? "balanced", config.autoDeleteHistory === true);
}

async function start(): Promise<void> {
  app.setAppUserModelId("com.saykite.app");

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

  // Bring forward only the background on first launch. Never migrate credentials.
  if (!process.env.FREELYMOD_CONFIG_DIR && !fs.existsSync(path.join(CONFIG_DIR, ".profile-ready")) && !cvName()) {
    for (const file of [CV_TXT, CV_PDF]) {
      const old = path.join(app.getPath("appData"), "FreelyMod", path.basename(file));
      if (fs.existsSync(old)) {
        try {
          await fs.promises.mkdir(CONFIG_DIR, { recursive: true });
          await fs.promises.copyFile(old, file, fs.constants.COPYFILE_EXCL);
        } catch { /* A replacement file can be selected in Settings. */ }
        break;
      }
    }
  }

  if (!process.env.FREELYMOD_CONFIG_DIR) {
    await fs.promises.writeFile(path.join(CONFIG_DIR, ".profile-ready"), "", { flag: "a" });
  }

  // Only our own pages ask for anything, and they only ever need audio and the
  // screen-audio loopback.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(wc === overlayWin?.webContents && (permission === "media" || permission === "display-capture"));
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

  const historyRoot = process.env.FREELYMOD_CONFIG_DIR || !process.env.LOCALAPPDATA
    ? CONFIG_DIR : path.join(process.env.LOCALAPPDATA, "Saykite");
  history = new SessionHistory(path.join(historyRoot, "History"), safeStorage.isEncryptionAvailable() ? safeStorage : null);
  registerIpc();
  eventBus.on("message", sendToWindow);
  eventBus.on("message", message => history.record(message));
  eventBus.on("reply-start", (id, info) => history.begin(id, info));
  eventBus.on("reply-model", (id, model, route) => history.setReplyModel(id, model, route));

  const config = await loadConfig();
  configureHistory(config);
  setInterval(() => void history.clean(), 60 * 60 * 1000).unref();
  await createOverlayWindow(config);
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS_DIR, "tray.png")));
  tray.setToolTip("Saykite");
  tray.on("click", toggleOverlay);
  rebuildTrayMenu();

  // register() returns false when another program already owns the keys.
  const shortcuts = {
    "Ctrl+Alt+H": globalShortcut.register("Control+Alt+H", toggleOverlay),
    "Ctrl+Alt+L": globalShortcut.register("Control+Alt+L", () => void toggleListening()),
    "Ctrl+Alt+S": globalShortcut.register("Control+Alt+S", prepareScreen),
    "Ctrl+Alt+N": globalShortcut.register("Control+Alt+N", prepareSession),
  };
  const taken = Object.entries(shortcuts).filter(([, ok]) => !ok).map(([keys]) => keys);
  if (taken.length) {
    sendToWindow({
      type: "error",
      content: `Another program is using ${taken.join(", ")}. Use the tray icon for that action instead.`,
    });
  }

  if (configured(config)) {
    showOverlay();
    if (process.argv.includes("--start-paused")) {
      await reloadCvContext();
      setCaptureState("paused");
    } else await startListening();
  } else {
    await reloadCvContext();
    overlayWin?.show();
  }

  if (!app.isPackaged) runSelfTest({
    windows: () => ({ overlay: overlayWin }),
    ask,
    prepareScreen,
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
  app.on("second-instance", showOverlay);
  app.on("window-all-closed", () => {
    // Stays in the tray until the user chooses Quit.
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("before-quit", () => {
    quitting = true;
    googleLogin?.abort();
    stopPipeline();
    history?.finish();
  });
  void app.whenReady().then(start).catch((e) => {
    dialog.showErrorBox("Saykite could not start", errorText(e));
    app.exit(1);
  });
}
