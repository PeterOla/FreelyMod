import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "./shared.js";

const api: Api = {
  onBus: (cb) => {
    ipcRenderer.on("bus", (_event, message) => cb(message));
  },
  minimize: () => ipcRenderer.send("win:minimize"),
  hide: () => ipcRenderer.send("win:hide"),
  collapse: () => ipcRenderer.send("win:collapse"),
  getSize: () => ipcRenderer.invoke("win:get-size"),
  requestEmailCode: (email) => ipcRenderer.invoke("settings:request-email-code", email),
  signInWithGoogle: (input) => ipcRenderer.invoke("settings:google", input),
  cancelGoogle: () => ipcRenderer.send("settings:cancel-google"),
  setSize: (width, height) => ipcRenderer.send("win:set-size", width, height),
  ask: (question) => ipcRenderer.send("ask", question),
  sendCurrentScreen: (question) => ipcRenderer.invoke("screen:quick", question),
  previewScreen: (kind, id) => ipcRenderer.invoke("screen:preview", kind, id),
  cancelScreen: () => ipcRenderer.send("screen:cancel"),
  sendScreen: (input) => ipcRenderer.invoke("screen:send", input),
  disconnect: () => ipcRenderer.invoke("settings:disconnect"),
  openSettings: () => ipcRenderer.send("settings:open"),
  toggleListening: () => ipcRenderer.send("listening:toggle"),
  newSession: (context) => ipcRenderer.invoke("session:new", context),
  getContext: () => ipcRenderer.invoke("session:context"),
  saveContext: (text) => ipcRenderer.invoke("session:save-context", text),
  listHistory: () => ipcRenderer.invoke("history:list"),
  getHistory: (id) => ipcRenderer.invoke("history:read", id),
  deleteHistory: (id) => ipcRenderer.invoke("history:delete", id),
  requestStatus: () => ipcRenderer.send("status:request"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (input) => ipcRenderer.invoke("settings:save", input),
  pickCv: () => ipcRenderer.invoke("settings:pick-cv"),
  removeCv: () => ipcRenderer.invoke("settings:remove-cv"),
  openDataDir: () => ipcRenderer.send("data-dir:open"),
  openPrivacy: () => ipcRenderer.send("privacy:open"),
  sendPcm: (pcm, level) => ipcRenderer.send("pcm", pcm, level),
  captureReport: (report) => ipcRenderer.send("capture:report", report),
};

contextBridge.exposeInMainWorld("saykite", api);
