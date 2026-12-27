// AudioWorklet tap: forwards mono PCM blocks (1024 frames) to the main thread, where they are
// copied into wasm memory and pushed into the Blood analyser. The processor also passes audio
// through so the graph keeps its output path.

class ArTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = 1024
    this.buf = new Float32Array(this.size)
    this.n = 0
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const output = outputs[0]
    const ch = input && input[0]
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i]
        if (this.n === this.size) {
          this.port.postMessage(this.buf, [this.buf.buffer])
          this.buf = new Float32Array(this.size)
          this.n = 0
        }
      }
      if (output && output[0] && output[0].length === ch.length) output[0].set(ch)
    }
    return true
  }
}

registerProcessor('ar-tap', ArTap)
