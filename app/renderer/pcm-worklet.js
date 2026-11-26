// Runs on the audio thread. Turns whatever is connected to it into 100 ms blocks
// of 16-bit mono PCM and posts them to the page. Produces no sound of its own.
const BLOCK = 1600;

class PcmSender extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Int16Array(BLOCK);
    this.filled = 0;
    this.energy = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    // With nothing connected the input is empty; send silence so the listener
    // still sees time passing and can close a sentence.
    const count = channel ? channel.length : 128;
    for (let i = 0; i < count; i++) {
      const sample = channel ? Math.max(-1, Math.min(1, channel[i])) : 0;
      this.energy += sample * sample;
      this.block[this.filled++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      if (this.filled === BLOCK) {
        const pcm = this.block.buffer;
        this.port.postMessage({ pcm, level: Math.sqrt(this.energy / BLOCK) }, [pcm]);
        this.block = new Int16Array(BLOCK);
        this.filled = 0;
        this.energy = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-sender", PcmSender);
