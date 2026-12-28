// AudioWorklet tap: forwards mono PCM blocks (2048 frames) to the main thread, where they are
// copied into wasm memory and pushed into the Blood analyser. iOS-safe rules: the block is posted
// as a structured clone (no transfer list — Safari worklets are picky), nothing is allocated per
// block (two fixed typed arrays, no GC on the audio thread), empty inputs are tolerated and audio
// is passed through when the output allows it (the audible path does not depend on this node).

class ArTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = 2048
    this.acc = new Float32Array(this.size) // accumulation buffer, audio thread
    this.send = new Float32Array(this.size) // clone source for postMessage (never retained)
    this.n = 0
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const ch = input && input.length > 0 ? input[0] : null
    if (ch) {
      const out = outputs[0]
      const out0 = out && out[0] && out[0].length === ch.length ? out[0] : null
      if (out0) out0.set(ch)
      for (let i = 0; i < ch.length; i++) {
        this.acc[this.n++] = ch[i]
        if (this.n === this.size) {
          // structured clone copies synchronously: `send` is free to be reused right away
          this.send.set(this.acc)
          this.port.postMessage(this.send)
          this.n = 0
        }
      }
    }
    return true
  }
}

registerProcessor('ar-tap', ArTap)
