// Offline analysis of a track through the same pipeline as the live host:
//   WAV (16-bit PCM, any channels folded to mono)
//     → BPM reading      : realtime-bpm-analyzer/node  (analyzeChannelData)
//     → spectral features: web/dsp.wasm (Blood) at 60 fps  (level bass mid treble beat flux centroid)
//     → TempoTracker     : web/tempo.js, kicks = rising edges of the wasm `beat` feature
//
//   node tools/analyze_track.mjs tracks/*.wav [--max-seconds 600] [--json]
//
// Prints one line per track: BPM reading (+ confidence), onset rate, feature means, and the grid
// fit R (1 = all the flux on the beat, ~0 = spread evenly / off-grid).

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyzeChannelData } from 'realtime-bpm-analyzer/node'
import { TempoTracker } from '../web/tempo.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const opt = (name, fb) => {
  const i = argv.indexOf(name)
  return i >= 0 ? Number(argv[i + 1]) : fb
}
const maxSeconds = opt('--max-seconds', 600)
const asJson = argv.includes('--json')
const files = argv.filter((a) => !a.startsWith('--') && !(Number.isFinite(Number(a)) && argv[argv.indexOf(a) - 1] === '--max-seconds'))

// ---------------------------------------------------------------- WAV 16-bit PCM reader
export function readWav(file) {
  const b = readFileSync(file)
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let off = 12
  let fmt = null
  let data = null
  while (off + 8 <= b.length) {
    const id = String.fromCharCode(b[off], b[off + 1], b[off + 2], b[off + 3])
    const size = dv.getUint32(off + 4, true)
    if (id === 'fmt ') {
      fmt = {
        format: dv.getUint16(off + 8, true),
        channels: dv.getUint16(off + 10, true),
        sampleRate: dv.getUint32(off + 12, true),
        bits: dv.getUint16(off + 22, true),
      }
    } else if (id === 'data') {
      data = { off: off + 8, size }
    }
    off += 8 + size + (size & 1)
  }
  if (!fmt || !data || (fmt.format !== 1 && fmt.format !== 0xfffe) || fmt.bits !== 16) {
    throw new Error(`${file}: expected 16-bit PCM WAV (format ${fmt?.format}, ${fmt?.bits} bits)`)
  }
  const step = fmt.channels * 2
  const frames = Math.min(Math.floor(data.size / step), Math.floor(maxSeconds * fmt.sampleRate))
  const pcm = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let acc = 0
    for (let c = 0; c < fmt.channels; c++) acc += dv.getInt16(data.off + i * step + c * 2, true)
    pcm[i] = acc / fmt.channels / 32768
  }
  return { sampleRate: fmt.sampleRate, pcm, channels: fmt.channels, fullFrames: Math.floor(data.size / step) }
}

// ---------------------------------------------------------------- wasm analyser
const wasm = (await WebAssembly.instantiate(readFileSync(path.join(root, 'web', 'dsp.wasm')))).instance.exports
wasm.__wasm_call_ctors?.()
const inPtr = wasm.blood_alloc(4096 * 4, 16) >>> 0
const outPtr = wasm.blood_alloc(8 * 4, 16) >>> 0
const FEATURES = ['level', 'bass', 'mid', 'treble', 'beat', 'flux', 'centroid']

function analyzePcm(sr, pcm) {
  const FPS = 60
  const handle = wasm.ar_new(sr)
  const hop = sr / FPS
  const total = Math.floor((pcm.length / sr) * FPS)
  const stats = Object.fromEntries(FEATURES.map((k) => [k, { sum: 0, max: 0 }]))
  const beatTimes = []
  const flux = new Float32Array(total)
  let cursor = 0
  let acc = 0
  let prevBeat = 0
  for (let f = 0; f < total; f++) {
    acc += hop
    const advance = Math.floor(acc)
    acc -= advance
    const take = Math.max(0, Math.min(advance, pcm.length - cursor))
    if (take > 0) {
      const view = new Float32Array(wasm.memory.buffer, inPtr, take)
      view.set(pcm.subarray(cursor, cursor + take))
      wasm.ar_push(handle, inPtr, take)
    }
    cursor += take
    wasm.ar_frame(handle, 1 / FPS, outPtr, 7)
    const v = new Float32Array(wasm.memory.buffer, outPtr, 7)
    for (let k = 0; k < 7; k++) {
      stats[FEATURES[k]].sum += v[k]
      if (v[k] > stats[FEATURES[k]].max) stats[FEATURES[k]].max = v[k]
    }
    if (v[4] > 0.5 && prevBeat <= 0.5) beatTimes.push(f / FPS)
    prevBeat = v[4]
    flux[f] = v[5]
  }
  wasm.ar_reset(handle)
  wasm.ar_free(handle)
  const mean = Object.fromEntries(FEATURES.map((k) => [k, stats[k].sum / Math.max(total, 1)]))
  const max = Object.fromEntries(FEATURES.map((k) => [k, stats[k].max]))
  return { mean, max, beatTimes, flux, frames: total }
}

// How much onset energy sits on the beat grid of the detected tempo: for every frame,
// phase = frac(t * bpm / 60) and weight = the positive rise of the flux envelope (an onset).
// The circular concentration R = |Σ w·e^{i2πφ}| / Σw is 1 when every onset is on the beat,
// ~0 when onsets are spread evenly (off-grid, syncopated or wrong bpm).
// gridOffset is the mean phase of that energy (where the "one" of the bar falls on the grid).
function gridFit(reading, flux) {
  if (!reading || !flux.length) return { R: 0, gridOffset: 0 }
  const bps = (reading.bpmExact ?? reading.bpm) / 60
  let sx = 0
  let sy = 0
  let sw = 0
  for (let f = 1; f < flux.length; f++) {
    // onset strength = positive rise of the smoothed flux envelope (an onset, not the tail)
    const w = Math.max(0, flux[f] - flux[f - 1])
    if (w <= 0.01) continue
    const a = 2 * Math.PI * ((f / 60) * bps % 1)
    sx += w * Math.cos(a)
    sy += w * Math.sin(a)
    sw += w
  }
  if (!sw) return { R: 0, gridOffset: 0 }
  const R = Math.hypot(sx / sw, sy / sw)
  const off = (((Math.atan2(sy, sx) / (2 * Math.PI)) % 1) + 1) % 1
  return { R: Math.round(R * 1000) / 1000, gridOffset: Math.round(off * 1000) / 1000 }
}

const rows = []
for (const file of files) {
  const t0 = Date.now()
  const wav = readWav(file)
  const dur = wav.pcm.length / wav.sampleRate
  const reading = await analyzeChannelData(wav.pcm, wav.sampleRate)
  const feats = analyzePcm(wav.sampleRate, wav.pcm)
  const grid = gridFit(reading, feats.flux)
  const onsetRate = feats.beatTimes.length / Math.max(dur, 1) * 60
  const row = {
    file: path.basename(file),
    seconds: Math.round(dur),
    fullSeconds: Math.round(wav.fullFrames / wav.sampleRate),
    sr: wav.sampleRate,
    bpm: reading?.bpm ?? null,
    bpmExact: reading ? Math.round((reading.bpmExact ?? reading.bpm) * 100) / 100 : null,
    confidence: reading?.confidence ?? null,
    candidates: reading ? reading.candidates.map((c) => c.bpm) : [],
    onsetsPerMin: Math.round(onsetRate),
    gridFit: grid,
    mean: Object.fromEntries(FEATURES.map((k) => [k, Math.round(feats.mean[k] * 1000) / 1000])),
    max: Object.fromEntries(FEATURES.map((k) => [k, Math.round(feats.max[k] * 1000) / 1000])),
    ms: Date.now() - t0,
  }
  rows.push(row)
}

if (asJson) {
  console.log(JSON.stringify(rows, null, 2))
} else {
  const f = (x) => (x === null ? ' n/a' : x.toFixed(2))
  console.log('track                       len  bpm  exact  conf  onset/min  gridR  gridOff  |  level bass  mid treb flux cent')
  for (const r of rows) {
    const name = r.file.replace(/\.wav$/i, '').padEnd(26).slice(0, 26)
    const m = r.mean
    console.log(
      `${name} ${String(r.seconds).padStart(4)}s ${String(r.bpm ?? '-').padStart(4)} ${String(r.bpmExact ?? '-').padStart(6)} ${f(r.confidence).padStart(5)} ${String(r.onsetsPerMin).padStart(9)} ${f(r.gridFit.R).padStart(6)} ${f(r.gridFit.gridOffset).padStart(8)}  |  ${m.level.toFixed(2)} ${m.bass.toFixed(2)} ${m.mid.toFixed(2)} ${m.treble.toFixed(2)} ${m.flux.toFixed(2)} ${m.centroid.toFixed(2)}`,
    )
  }
}
