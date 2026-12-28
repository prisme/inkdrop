// Probe worklet for debug.html: transparent pass-through that watches the signal on the audible
// path and reports, every 250 ms, the worst three symptoms of a broken render chain:
//   zeroMs   longest run of exact zeros (frames where the graph produced silence while playing)
//   maxStep  biggest sample-to-sample jump (a click / discontinuity)
//   peak     loudest sample of the window
// Nothing is allocated per block (fixed counters), matching the zero-alloc audio-thread rule.

class ArProbe extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frames = 0
    this.zeroRun = 0
    this.maxZero = 0
    this.maxStep = 0
    this.peak = 0
    this.prev = 0
    this.win = Math.round(sampleRate / 4) // 250 ms
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const ch = input && input.length > 0 ? input[0] : null
    if (ch) {
      const out = outputs[0]
      const out0 = out && out[0] && out[0].length === ch.length ? out[0] : null
      if (out0) out0.set(ch)
      for (let i = 0; i < ch.length; i++) {
        const x = ch[i]
        const ax = x < 0 ? -x : x
        if (ax > this.peak) this.peak = ax
        const step = x - this.prev
        const as = step < 0 ? -step : step
        if (as > this.maxStep) this.maxStep = as
        this.prev = x
        if (x === 0) {
          this.zeroRun++
          if (this.zeroRun > this.maxZero) this.maxZero = this.zeroRun
        } else {
          this.zeroRun = 0
        }
      }
      this.frames += ch.length
    }
    if (this.frames >= this.win) {
      this.port.postMessage({
        zeroMs: Math.round((1000 * this.maxZero) / sampleRate),
        maxStep: Math.round(this.maxStep * 1000) / 1000,
        peak: Math.round(this.peak * 1000) / 1000,
        frames: this.frames,
      })
      this.frames = 0
      this.maxZero = 0
      this.maxStep = 0
      this.peak = 0
    }
    return true
  }
}

registerProcessor('ar-probe', ArProbe)
