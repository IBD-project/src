/*
 * AudioWorklet that sums the squares of every sample it receives (all channels) and posts
 * { sumSq, count } about every 100 ms. The main thread divides and takes the square root to get
 * RMS. It sees every sample, so the result is exact, unlike sampling an AnalyserNode.
 *
 * Plain JS in public/ because audioWorklet.addModule() loads it by URL, outside the Vite bundle.
 */
class RmsProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sumSq = 0;
    this.count = 0;
    this.frames = 0;
    this.flushFrames = Math.round(sampleRate * 0.1);
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      for (const channel of input) {
        for (let i = 0; i < channel.length; i++) {
          const v = channel[i];
          this.sumSq += v * v;
        }
        this.count += channel.length;
      }
      this.frames += input[0].length;
      if (this.frames >= this.flushFrames) {
        this.port.postMessage({ sumSq: this.sumSq, count: this.count });
        this.sumSq = 0;
        this.count = 0;
        this.frames = 0;
      }
    }
    return true;
  }
}

registerProcessor('rms-processor', RmsProcessor);
