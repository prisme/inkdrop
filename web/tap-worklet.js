// AudioWorklet tap: forwards mono PCM blocks (1024 frames) to the main thread, where they are
// copied into wasm memory and pushed into the Blood analyser. Two robustness rules for iOS
// Safari: the block is posted as a structured clone (no transfer list — Safari worklets are
// picky), and the processor tolerates empty inputs and passes audio through when it can.

class ArTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = 1024
    this.buf = new Float32Array(this.size)
    this.n = 0
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const ch = input && input.length > 0 ? input[0] : null
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i]
        if (this.n === this.size) {
          try {
            this.port.postMessage(this.buf)
          } catch (err) {
            this.port.postMessage(this.buf.slice(0))
          }
          this.buf = new Float32Array(this.size)
          this.n = 0
        }
      }
      const output = outputs[0]
      if (output && output[0] && output[0].length === ch.length) output[0].set(ch)
    }
    return true
  }
}

registerProcessor('ar-tap', ArTap)
