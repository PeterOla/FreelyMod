import type { AudioSourceMode, ReplySpeed, SettingsState } from "../shared.js";
import { setSource } from "./panel.js";
import { MINI, modelMode } from "../../src/services/model-routing.js";

const api = window.saykite;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = el<HTMLFormElement>("form");
const conversation = el("conversation");
const settingsBtn = el("settingsBtn");
const email = el<HTMLInputElement>("email");
const pin = el<HTMLInputElement>("pin");
const sendCode = el<HTMLButtonElement>("sendCode");
const googleLogin = el<HTMLButtonElement>("googleLogin");
const stopGoogle = el<HTMLButtonElement>("stopGoogle");
const googleStatus = el("googleStatus");
const audioSource = el<HTMLSelectElement>("audioSource");
const replySpeed = el<HTMLSelectElement>("replySpeed");
const modelSelect = el<HTMLSelectElement>("modelMode");
const mic = el<HTMLSelectElement>("mic");
const hideFromCapture = el<HTMLInputElement>("hideFromCapture");
const showOnTaskbar = el<HTMLInputElement>("showOnTaskbar");
const autoDelete = el<HTMLInputElement>("autoDeleteHistory");
const save = el<HTMLButtonElement>("save");
const message = el("message");
let state: SettingsState;
let pending = false;
let challenge = "";
let emailMode = false;

function showRetention(): void {
  const needsAccess = !state.connected && autoDelete.checked === state.autoDeleteHistory &&
    showOnTaskbar.checked === state.showOnTaskbar;
  email.required = emailMode && needsAccess;
  pin.required = !!challenge;
  el("retentionHint").textContent = !state.keyProtected ? "Session history is unavailable without Windows protection."
    : autoDelete.checked
      ? "Save to permanently delete past sessions 30 days after their last activity. This applies to existing sessions too."
      : "Questions, replies, transcripts, notes and timings are encrypted on this PC until you delete them. History excludes audio and screenshot files.";
}

function showModelHint() {
  const mode = modelMode(modelSelect.value);
  el("modelHint").textContent = mode === "auto"
    ? "GPT-5.4 Mini handles personal questions and conversation. Claude Sonnet 5.6 handles technical, mixed and unclear questions and follow-ups. Screenshots stay with GPT. Follow-ups can include four recent exchanges."
    : mode === "mini" ? "Use Mini for every answer, including code and screenshots."
    : "Use GPT-5.4 for every answer. This can cost more and take longer.";
}

function chooseSignIn(byEmail: boolean) {
  emailMode = byEmail;
  challenge = email.value = pin.value = "";
  email.disabled = el("emailRow").hidden = !emailMode;
  pin.disabled = el("pinRow").hidden = true;
  sendCode.textContent = "Send code";
  showRetention();
  showSignInHint();
  message.textContent = "";
}

function showSignInHint() {
  const hint = el("codeHint");
  if (!state.keyProtected) hint.textContent = "Windows account protection is unavailable.";
  else if (emailMode) {
    hint.textContent = (challenge
      ? "If this email is registered, check your inbox. Enter the code within 10 minutes and save."
      : "Or get a six-digit code at your registered email.")
      + (state.directModel ? " Signing in replaces the local OpenRouter key." : state.connected ? "" : " Saving starts listening.");
  } else hint.textContent = "";
}

async function sendEmailCode() {
  if (pending || !emailMode) return;
  if (!email.value.trim() || !email.reportValidity()) {
    email.focus();
    message.textContent = "Enter your registered email address.";
    return;
  }
  pending = sendCode.disabled = save.disabled = email.readOnly = true;
  sendCode.textContent = "Sending…";
  message.textContent = "";
  try {
    challenge = await api.requestEmailCode(email.value);
    pin.disabled = el("pinRow").hidden = false;
    pin.value = "";
    showSignInHint();
    showRetention();
    pin.focus();
  } catch (err) { showError(err); }
  finally {
    sendCode.textContent = challenge ? "Resend" : "Send code";
    pending = sendCode.disabled = save.disabled = email.readOnly = false;
  }
}

function showPayment() {
  el("payment").hidden = state.connected;
  el("paymentStatus").textContent = "You’ll be able to buy credits in USD through Stripe. Sponsored accounts won’t need to pay.";
}

function showGoogleStatus() {
  showPayment();
  googleStatus.textContent = state.directModel
    ? "Connecting a linked Google account replaces the local OpenRouter key on this PC."
    : state.googleEmail
      ? state.connected ? "Connected as " + state.googleEmail
        : "Signed in as " + state.googleEmail + ". No active access. Ask the owner to link this email, then sign in again."
      : "Sign in with your registered Google account. Listening starts when access is confirmed.";
}

function currentSettings() {
  return {
    ...(emailMode && challenge ? { emailSignIn: { email: email.value, challenge, code: pin.value } } : {}),
    ...(state.directModel === MINI ? { modelMode: modelMode(modelSelect.value) } : {}),
    audioSource: audioSource.value as AudioSourceMode,
    replySpeed: replySpeed.value as ReplySpeed,
    micDeviceId: mic.value,
    hideFromCapture: hideFromCapture.checked,
    showOnTaskbar: showOnTaskbar.checked,
    autoDeleteHistory: autoDelete.checked,
  };
}

async function googleSignIn() {
  if (pending) return;
  pending = googleLogin.hidden = save.disabled = sendCode.disabled = true;
  stopGoogle.hidden = false;
  googleStatus.textContent = "Choose your Google account in your browser. Return here when finished.";
  message.textContent = "";
  try {
    const result = await api.signInWithGoogle({ ...currentSettings(), emailSignIn: undefined });
    state = result.state;
    showPayment();
    if (result.status === "linked") {
      setSource(state.audioSource);
      pending = false;
      closeSettings();
    } else if (result.status === "verify_inbox") {
      chooseSignIn(true);
      email.value = result.email;
      googleStatus.textContent = "Google doesn’t manage this inbox. Use Send code below to confirm you still have access.";
    } else {
      googleStatus.textContent = "Signed in as " + result.email + ". No active access. Ask the owner to link this email, then sign in again."
        + (state.connected ? " Your current connection is unchanged." : "");
      el("disconnect").hidden = !state.googleEmail && !state.connected;
    }
  } catch (err) {
    showGoogleStatus();
    showError(err);
  } finally {
    stopGoogle.hidden = true;
    pending = googleLogin.hidden = save.disabled = sendCode.disabled = false;
  }
}

function showAccess(): void {
  autoDelete.checked = state.autoDeleteHistory;
  showOnTaskbar.checked = state.showOnTaskbar;
  chooseSignIn(!state.connected);
  el("connectionTitle").textContent = state.directModel ? "OpenRouter · This PC" : "Saykite Cloud";
  el("modelRow").hidden = state.directModel !== MINI;
  modelSelect.value = state.modelMode;
  showModelHint();
  const destination = state.directModel ? "directly to OpenRouter" : "through Saykite Cloud to your provider";
  el("privacyHint").textContent = `Audio stays on this PC. Questions, screenshots and included context go ${destination}. Personal answers use your CV and notes. General technical questions can omit both. Screen sends immediately. Use Crop to preview first.`;
  showGoogleStatus();
  el("disconnect").hidden = !state.connected && !state.googleEmail;
}

function showFile(current: SettingsState): void {
  el("cvName").textContent = current.cvName || "PDF, TXT or Markdown";
  el("removeCv").hidden = !current.cvName;
  el("pickCv").textContent = current.cvName ? "Replace" : "Choose file";
}

async function fillMics(selected: string): Promise<void> {
  el("micRow").hidden = audioSource.value === "system";
  mic.replaceChildren(new Option("System default", ""));
  if (selected) {
    mic.add(new Option("Saved microphone", selected));
    mic.value = selected;
  }
  if (el("micRow").hidden) return;
  try {
    let devices = await navigator.mediaDevices.enumerateDevices();
    if (devices.some((d) => d.kind === "audioinput" && !d.label)) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      devices = await navigator.mediaDevices.enumerateDevices();
    }
    const inputs = devices.filter((d) => d.kind === "audioinput" && d.deviceId &&
      d.deviceId !== "default" && d.deviceId !== "communications");
    mic.replaceChildren(new Option("System default", ""),
      ...inputs.map((d, i) => new Option(d.label || `Microphone ${i + 1}`, d.deviceId)));
    mic.value = inputs.some((d) => d.deviceId === selected) ? selected : "";
  } catch {
    // Windows may deny device enumeration. The default input is still available.
  }
}

function showError(err: unknown): void {
  const text = err instanceof Error ? err.message : String(err);
  message.textContent = text.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

const welcome = el("welcome");
const welcomeButton = el<HTMLButtonElement>("welcomeGoogle");
const welcomeStatus = el("welcomeStatus");

function showWelcome() {
  welcome.hidden = false;
  welcomeStatus.textContent = state?.googleEmail
    ? "No active access for " + state.googleEmail + ". Ask the owner to link this email, then sign in again."
    : "Already have access? Use the email linked to your invite.";
}

async function welcomeLogin() {
  if (pending) { api.cancelGoogle(); return; }
  pending = true;
  const original = welcomeButton.innerHTML;
  welcomeButton.textContent = "Cancel sign-in";
  el<HTMLButtonElement>("welcomeEmail").disabled = true;
  welcomeStatus.textContent = "Choose your Google account in your browser.";
  try {
    const current = await api.getSettings();
    const result = await api.signInWithGoogle({
      audioSource: current.audioSource, micDeviceId: current.micDeviceId,
      replySpeed: current.replySpeed, hideFromCapture: current.hideFromCapture,
    });
    state = result.state;
    if (result.status === "linked") {
      setSource(state.audioSource);
      welcome.hidden = true;
      conversation.hidden = false;
    } else if (result.status === "verify_inbox") {
      pending = false;
      await open();
      email.value = result.email;
      googleStatus.textContent = "Use Send code to confirm access to this inbox.";
    } else showWelcome();
  } catch (err) {
    showError(err);
    welcomeStatus.textContent = message.textContent;
  } finally {
    pending = false;
    welcomeButton.innerHTML = original;
    el<HTMLButtonElement>("welcomeEmail").disabled = false;
  }
}

async function open(): Promise<void> {
  if (pending || !form.hidden) return;
  state = await api.getSettings();
  showAccess();
  audioSource.value = state.audioSource;
  replySpeed.value = state.replySpeed;
  hideFromCapture.checked = state.hideFromCapture;
  el("version").textContent = "v" + state.version;
  showFile(state);
  void fillMics(state.micDeviceId);
  welcome.hidden = true;
  form.hidden = false;
  conversation.hidden = true;
  settingsBtn.setAttribute("aria-expanded", "true");
  el("newBtn").hidden = true;
  form.querySelector(".settings-body")!.scrollTop = 0;
  if (!state.connected) googleLogin.focus();
}

export function closeSettings(): void {
  if (pending || form.hidden) return;
  challenge = email.value = pin.value = "";
  form.hidden = true;
  conversation.hidden = false;
  settingsBtn.setAttribute("aria-expanded", "false");
  el("newBtn").hidden = false;
  if (!state.connected) showWelcome();
  else settingsBtn.focus();
  for (const id of ["transcripts", "messages"]) el(id).scrollTop = el(id).scrollHeight;
}

export function wireSettings(): void {
  if (location.hash === "#welcome") showWelcome();
  void api.getSettings().then(current => {
    setSource(current.audioSource);
    if (!state) state = current;
    if (!welcome.hidden && !pending) showWelcome();
  });
  welcomeButton.addEventListener("click", welcomeLogin);
  el("welcomeEmail").addEventListener("click", () => void open());
  el("welcomePrivacy").addEventListener("click", () => api.openPrivacy());
  el("welcomeMin").addEventListener("click", () => api.minimize());
  el("welcomeHide").addEventListener("click", () => api.hide());
  api.onBus((event) => {
    if (event.type === "open-settings") void open();
  });
  settingsBtn.addEventListener("click", () => {
    if (form.hidden || window.innerHeight < 80) api.openSettings();
    else closeSettings();
  });
  el("cancel").addEventListener("click", closeSettings);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeSettings();
  });
  autoDelete.addEventListener("change", showRetention);
  showOnTaskbar.addEventListener("change", showRetention);
  el("privacyPolicy").addEventListener("click", () => api.openPrivacy());
  googleLogin.addEventListener("click", googleSignIn);
  stopGoogle.addEventListener("click", () => api.cancelGoogle());
  sendCode.addEventListener("click", sendEmailCode);
  email.addEventListener("input", () => {
    if (!challenge) return;
    challenge = pin.value = "";
    pin.disabled = el("pinRow").hidden = true;
    sendCode.textContent = "Send code";
    showRetention();
    showSignInHint();
  });
  modelSelect.addEventListener("change", showModelHint);
  el("disconnect").addEventListener("click", async () => {
    if (pending) return;
    pending = save.disabled = true;
    try {
      state = await api.disconnect();
      pending = false;
      closeSettings();
    } catch (err) { showError(err); }
    finally { pending = save.disabled = false; }
  });
  audioSource.addEventListener("change", () => void fillMics(mic.value));
  el("pickCv").addEventListener("click", async () => {
    try {
      const result = await api.pickCv();
      showFile(result.state);
      message.textContent = result.error;
    } catch (err) { showError(err); }
  });
  el("removeCv").addEventListener("click", async () => {
    try {
      showFile(await api.removeCv());
      message.textContent = "";
    } catch (err) { showError(err); }
  });
  el("dataDir").addEventListener("click", () => api.openDataDir());

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending) return;
    if (emailMode && email.value.trim() && !challenge) return sendEmailCode();
    pending = save.disabled = true;
    save.textContent = "Saving…";
    message.textContent = "";
    try {
      state = await api.saveSettings(currentSettings());
      setSource(state.audioSource);
      pending = false;
      closeSettings();
    } catch (err) {
      showError(err);
    } finally {
      pending = save.disabled = false;
      save.textContent = "Save";
    }
  });
}
