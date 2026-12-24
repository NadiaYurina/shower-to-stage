// Collects the microphone and the music the page plays into blocks covering the same stretch of time.
// The number of the first sample is needed for exact time: the message may arrive later than the sound was heard.
const BLOCK = 512; // as in echo.ts

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mic = new Float32Array(BLOCK);
    this.left = new Float32Array(BLOCK);
    this.right = new Float32Array(BLOCK);
    this.filled = 0;
  }

  process([mic, music]) {
    const samples = mic[0], left = music[0], right = music[1] ?? left;
    if (!samples) { this.filled = 0; return true; }
    for (let i = 0; i < samples.length; i++) {
      this.mic[this.filled] = samples[i];
      this.left[this.filled] = left ? left[i] : 0;
      this.right[this.filled++] = right ? right[i] : 0;
      if (this.filled === BLOCK) {
        this.port.postMessage({ mic: this.mic, left: this.left, right: this.right, firstFrame: currentFrame + i + 1 - BLOCK });
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("capture", Capture);
