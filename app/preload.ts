import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "./shared.js";

const api: Api = {
  onBus: (cb) => {
    ipcRenderer.on("bus", (_event, message) => cb(message));
  },
  hide: () => ipcRenderer.send("win:hide"),
  collapse: () => ipcRenderer.send("win:collapse"),
  getSize: () => ipcRenderer.invoke("win:get-size"),
  setSize: (width, height) => ipcRenderer.send("win:set-size", width, height),
  ask: (question) => ipcRenderer.send("ask", question),
  screenshot: (question) => ipcRenderer.send("screenshot", question),
  openSettings: () => ipcRenderer.send("settings:open"),
  toggleListening: () => ipcRenderer.send("listening:toggle"),
  newSession: () => ipcRenderer.send("session:new"),
  requestStatus: () => ipcRenderer.send("status:request"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (input) => ipcRenderer.invoke("settings:save", input),
  pickCv: () => ipcRenderer.invoke("settings:pick-cv"),
  removeCv: () => ipcRenderer.invoke("settings:remove-cv"),
  openDataDir: () => ipcRenderer.send("data-dir:open"),
  sendPcm: (pcm, level) => ipcRenderer.send("pcm", pcm, level),
  captureReport: (report) => ipcRenderer.send("capture:report", report),
};

contextBridge.exposeInMainWorld("freelymod", api);
