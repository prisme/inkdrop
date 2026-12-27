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
