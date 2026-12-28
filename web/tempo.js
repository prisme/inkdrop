// TempoTracker — tempo + beat phase + bar phase, shared by the browser host and the offline
// vgpu render (pure JS, no DOM, no Web Audio).
//
// Inputs: BPM readings (realtime-bpm-analyzer `reading.bpmExact`) and beat markers ("kicks":
// the analyzer's `kick` events on the AudioContext clock, or our Blood wasm beat feature).
// A tiny phase-locked loop advances `phase` at the tempo and pulls it toward 0 on each marker.
//
// Outputs map to the shader Params `@monitor` fields:
//   tempo = (bpm - 60) / 120 clamped to 0..1   (60..180 BPM; 0 when no tempo is locked)
//   phase = 0..1 beat phase (0 at a beat)
//   bar   = 0..1 bar phase (4/4)

export const BPM_MIN = 60
export const BPM_MAX = 180
const wrap01 = (x) => ((x % 1) + 1) % 1

export class TempoTracker {
  constructor(beatsPerBar = 4) {
    this.beatsPerBar = beatsPerBar
    this.bpm = 0 // whole-BPM reading (display)
    this.bpmExact = 0 // unrounded tempo used for the phase grid
    this.phase = 0 // 0..1, 0 at a beat
    this.beats = 0 // whole beats counted since the last reset
    this.kicks = [] // pending markers { at, strength } on the audio clock
  }

  /** A BPM reading. `bpmExact` drives the phase grid, `bpm` is what a human reads. */
  setBpm(bpmExact, bpm = Math.round(bpmExact)) {
    if (Number.isFinite(bpmExact) && bpmExact > 0) {
      this.bpmExact = bpmExact
      this.bpm = Number.isFinite(bpm) && bpm > 0 ? bpm : Math.round(bpmExact)
    }
    return this
  }

  /** A beat marker heard at `at` on the audio clock (seconds); strength 0..1 weighs the pull. */
  kick(strength = 1, at = 0) {
    this.kicks.push({ at, strength })
    return this
  }

  reset() {
    this.bpm = 0
    this.bpmExact = 0
    this.phase = 0
    this.beats = 0
    this.kicks.length = 0
    return this
  }

  /** Advance by `dt` seconds and fold in pending markers. `audioNow` is the audio clock, seconds. */
  advance(dt, audioNow = 0) {
    if (this.bpmExact > 0 && dt > 0) {
      this.phase += dt * (this.bpmExact / 60)
      while (this.phase >= 1) {
        this.phase -= 1
        this.beats += 1
      }
    }
    for (const k of this.kicks) {
      const since = Math.max(0, audioNow - k.at)
      const target = this.bpmExact > 0 ? ((since * this.bpmExact) / 60) % 1 : 0
      let err = target - this.phase
      err = wrap01(err + 0.5) - 0.5 // shortest signed distance, [-0.5, 0.5)
      // Corrections near half a period mean a wrong meter (half/double tempo): skip them and
      // let the free-run keep going until a reading and a marker agree again.
      if (Math.abs(err) < 0.25) {
        const k1 = Math.min(0.85, 0.45 * (Number.isFinite(k.strength) ? k.strength : 1))
        this.phase = wrap01(this.phase + err * k1)
      }
    }
    this.kicks.length = 0
    return this
  }

  /** 0..1 tempo feature (60..180 BPM); 0 means "no tempo locked" for the shader. */
  get tempo() {
    if (!(this.bpmExact > 0)) return 0
    return Math.min(1, Math.max(0, (this.bpmExact - BPM_MIN) / (BPM_MAX - BPM_MIN)))
  }

  /** 0..1 bar phase, 0 at the first beat of the bar (assumes 4/4). */
  get bar() {
    return ((this.beats % this.beatsPerBar) + this.phase) / this.beatsPerBar
  }

  get locked() {
    return this.bpmExact > 0
  }
}

// EnvelopeTempo — main-thread BPM + onset taps from the raw PCM blocks (no AudioWorklet: the
// worklet analyzer cracked iOS playback). Fed with ScriptProcessorNode blocks:
//   pushBlock(channelData, blockTimeSeconds) -> low-passes (~140 Hz, kick band), takes the energy
//   of 512-sample sub-blocks (~10.7 ms), half-wave rectifies the energy jump as a novelty curve,
//   flags onsets (novelty > max(0.25, 6x running mean)) as kicks for the PLL, and keeps 8 s of
//   novelty in a ring.
//   estimate() -> autocorrelation of the novelty curve over lags 0.333..0.75 s (180..80 BPM),
//   parabolic peak refinement, half-tempo preference, stability gate across calls.
export class EnvelopeTempo {
  constructor(sampleRate, hop = 512, maxSecs = 8) {
    this.sr = sampleRate
    this.hop = hop
    this.a = 1 - Math.exp((-2 * Math.PI * 140) / sampleRate)
    this.cap = Math.ceil((sampleRate * maxSecs) / hop) + 2
    this.nov = new Float32Array(this.cap)
    this.history = []
    this.bpm = 0
    this.confidence = 0
    this.reset()
  }

  reset() {
    this.nov.fill(0)
    this.pos = 0
    this.filled = 0
    this.lp = 0
    this.prevE = 0
    this.mean = 0.001
    this.onsets = []
    this.history.length = 0
    this.bpm = 0
    this.confidence = 0
    return this
  }

  /** Feed one PCM block. `blockTime` = audio-clock time (s) of the END of the block. */
  pushBlock(ch, blockTime) {
    const hop = this.hop
    const sr = this.sr
    const nSub = Math.floor(ch.length / hop)
    const tStart = blockTime - ch.length / sr
    for (let k = 0; k < nSub; k++) {
      const off = k * hop
      let sum = 0
      for (let i = 0; i < hop; i++) {
        this.lp += this.a * (ch[off + i] - this.lp)
        sum += this.lp * this.lp
      }
      const e = sum / hop
      const nov = e > this.prevE * 1.8 + 1e-5 ? Math.min(1, (e - this.prevE) / (e + 0.01)) : 0
      this.prevE = e
      this.nov[this.pos] = nov
      this.pos = (this.pos + 1) % this.cap
      if (this.filled < this.cap) this.filled++
      this.mean += (nov - this.mean) * 0.002
      if (nov > Math.max(0.25, this.mean * 6)) {
        this.onsets.push({ t: tStart + ((k + 1) * hop) / sr, s: Math.min(1, nov * 2) })
        if (this.onsets.length > 16) this.onsets.shift()
      }
    }
  }

  /** Pending onset markers { t, s } (kicks for the PLL); emptied by the caller. */
  drainOnsets() {
    const o = this.onsets
    this.onsets = []
    return o
  }

  /** Locked tempo { bpm, confidence } or null while the estimate is missing / unstable. */
  estimate() {
    const N = this.filled
    if (N < this.cap * 0.7) return null
    const cap = this.cap
    const lin = new Float32Array(N)
    for (let i = 0; i < N; i++) lin[i] = this.nov[(this.pos - N + i + cap) % cap]
    let m = 0
    for (let i = 0; i < N; i++) m += lin[i]
    m /= N
    let e0 = 0
    for (let i = 0; i < N; i++) {
      const d = lin[i] - m
      e0 += d * d
    }
    if (e0 <= 1e-9) return null
    const hopSec = this.hop / this.sr
    const Lmin = Math.max(4, Math.round(0.333 / hopSec))
    const Lmax = Math.min(Math.round(0.75 / hopSec), N - 8)
    if (Lmax <= Lmin) return null
    const rs = new Float32Array(Lmax - Lmin + 1)
    let bestI = 0
    let bestW = 0
    for (let L = Lmin; L <= Lmax; L++) {
      let s = 0
      for (let i = 0; i + L < N; i++) s += (lin[i] - m) * (lin[i + L] - m)
      const r = s / e0
      rs[L - Lmin] = r
      // mild tempo prior around 120 BPM (0.55 octave): sub-harmonic peaks of sparse/quiet
      // sections (e.g. 79.5) lose against the real 120.2 peak
      const pen = Math.exp(-0.5 * Math.pow(Math.log2(60 / (L * hopSec) / 120) / 0.55, 2))
      const w = r * pen
      if (w > bestW) {
        bestW = w
        bestI = L - Lmin
      }
    }
    let r0 = rs[bestI]
    if (r0 < 0.1) {
      this.confidence = Math.round(Math.max(0, r0) * 100) / 100
      return null
    }
    // parabolic refinement around the peak
    let L = Lmin + bestI
    if (bestI > 0 && bestI < rs.length - 1) {
      const y1 = rs[bestI - 1]
      const y2 = rs[bestI]
      const y3 = rs[bestI + 1]
      const den = y1 - 2 * y2 + y3
      if (Math.abs(den) > 1e-9) L += Math.max(-0.5, Math.min(0.5, (0.5 * (y1 - y3)) / den))
    }
    let bpm = 60 / (L * hopSec)
    while (bpm < 80) bpm *= 2
    while (bpm > 180) bpm /= 2
    // prefer the slower of two octave readings when it explains the novelty almost as well
    const halfBpm = bpm / 2
    if (halfBpm >= 80) {
      const hi = Math.round((60 / halfBpm) / hopSec) - Lmin
      if (hi >= 0 && hi < rs.length && rs[hi] >= r0 * 0.82) {
        bpm = halfBpm
        r0 = rs[hi]
      }
    }
    this.confidence = Math.round(Math.max(0, Math.min(1, r0)) * 100) / 100
    const hist = this.history
    hist.push(bpm)
    if (hist.length > 4) hist.shift()
    const agree = hist.filter((x) => Math.abs(x - bpm) <= 1.5)
    if (agree.length < 3) return null
    const sorted = [...agree].sort((a, b) => a - b)
    this.bpm = Math.round(sorted[sorted.length >> 1] * 10) / 10
    return { bpm: this.bpm, confidence: this.confidence }
  }
}
