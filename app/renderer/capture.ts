// Hidden page that hears the computer. It captures system audio (what the other
// person says on a call), the microphone, or both, and hands 16 kHz PCM to the
// main process. Nothing is recorded to disk here and nothing is played back.
import type { CaptureRequest } from "../shared.js";

const api = window.freelymod;

let context: AudioContext | null = null;
let streams: MediaStream[] = [];

function reason(e: unknown): string {
  if (e instanceof DOMException && e.name === "NotAllowedError") return "access was denied";
  if (e instanceof DOMException && e.name === "NotFoundError") return "no device was found";
  return e instanceof Error ? e.message : String(e);
}

async function stopCapture(): Promise<void> {
  for (const stream of streams) stream.getTracks().forEach((t) => t.stop());
  streams = [];
  if (context) {
    const old = context;
    context = null;
    await old.close().catch(() => {});
  }
}

async function startCapture(request: CaptureRequest): Promise<void> {
  await stopCapture();
  const problems: string[] = [];
  try {
    const ctx = new AudioContext({ sampleRate: 16000 });
    context = ctx;
    await ctx.audioWorklet.addModule("pcm-worklet.js");
    const sender = new AudioWorkletNode(ctx, "pcm-sender", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
    });
    sender.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      api.sendPcm(new Uint8Array(e.data.pcm), e.data.level);
    };
    // The node must lead somewhere to keep running; a muted gain keeps it silent.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    sender.connect(mute).connect(ctx.destination);

    if (request.source !== "mic") {
      try {
        // Windows only hands out system audio together with a screen stream.
        // The picture is not needed, so it is switched off straight away.
        const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        stream.getVideoTracks().forEach((t) => t.stop());
        if (!stream.getAudioTracks().length) throw new Error("no audio came with the screen");
        streams.push(stream);
        ctx.createMediaStreamSource(stream).connect(sender);
      } catch (e) {
        problems.push(`System audio unavailable: ${reason(e)}.`);
      }
    }

    if (request.source !== "system") {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(request.micDeviceId ? { deviceId: { exact: request.micDeviceId } } : {}),
            // With both sources on, cancel the speakers out of the microphone
            // so the other person is not heard twice.
            echoCancellation: request.source === "both",
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        streams.push(stream);
        ctx.createMediaStreamSource(stream).connect(sender);
      } catch (e) {
        problems.push(`Microphone unavailable: ${reason(e)}.`);
      }
    }

    if (!streams.length) throw new Error(problems.join(" "));
    await ctx.resume();
    api.captureReport({ state: "listening", message: problems.join(" ") });
  } catch (e) {
    await stopCapture();
    api.captureReport({ state: "error", message: reason(e) });
  }
}

Object.assign(window, { startCapture, stopCapture });
