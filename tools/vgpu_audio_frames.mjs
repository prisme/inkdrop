// Offline audio-reactive render, no browser:
//   samples/*.wav --(web/dsp.wasm, the same Blood analyser as the live host)--> 7 features @ 60 fps
//                 --(vgpu + Dawn on web/shader.wgsl)--> PNG frames + contact sheet
//
//   node tools/vgpu_audio_frames.mjs [samples/beat-loop.wav] [--shader reactor] [--mode 0]
//                                   [--every 20] [--from 0] [--length 0] [--out preview/frames]
//
// Writes <out>/frame-XXX.png (every `every` frames) and <out>/sheet.png.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { prepareShader } from '@vgpu/wgsl/prepare'
import { effect, init, target } from 'vgpu/node'
import { analyzeChannelData } from 'realtime-bpm-analyzer/node'
import { FEATURES, buildSet } from './vgpu_common.mjs'
import { TempoTracker } from '../web/tempo.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const opt = (name, fb) => {
  const i = argv.indexOf(name)
  return i >= 0 ? Number(argv[i + 1]) : fb
}
const wavPath = argv.find((a) => a.endsWith('.wav')) || path.join(root, 'samples', 'beat-loop.wav')
const EVERY = opt('--every', 20)
const MODE = opt('--mode', 0)
const FROM = opt('--from', 0)
const LENGTH = opt('--length', 0)
const strOpt = (name, fb) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fb
}
const SHADER = strOpt('--shader', 'reactor')
const OUT_REL = strOpt('--out', 'preview/frames')
const FPS = 60
const W = 360
const H = 225

// ---------------------------------------------------------------- WAV (16-bit PCM)
function readWav(file) {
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
  if (!fmt || !data || (fmt.format !== 1 && fmt.format !== 0xfffe) || fmt.bits !== 16) throw new Error('expected 16-bit PCM WAV')
  const step = fmt.channels * 2
  const n = Math.floor(data.size / step)
  const pcm = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let acc = 0
    for (let c = 0; c < fmt.channels; c++) acc += dv.getInt16(data.off + i * step + c * 2, true)
    pcm[i] = acc / fmt.channels / 32768
  }
  return { sampleRate: fmt.sampleRate, pcm }
}

const wav = readWav(wavPath)

// ---------------------------------------------------------------- Blood wasm analyser (same ABI as the browser)
const wasm = (await WebAssembly.instantiate(readFileSync(path.join(root, 'web', 'dsp.wasm')))).instance.exports
wasm.__wasm_call_ctors?.()
const inPtr = wasm.blood_alloc(4096 * 4, 16) >>> 0
const outPtr = wasm.blood_alloc(8 * 4, 16) >>> 0
const handle = wasm.ar_new(wav.sampleRate)

let cursor = 0
function pushChunk(n) {
  const take = Math.max(0, Math.min(n, wav.pcm.length - cursor))
  const view = new Float32Array(wasm.memory.buffer, inPtr, Math.max(take, 1))
  for (let i = 0; i < take; i++) view[i] = wav.pcm[cursor + i]
  if (take > 0) wasm.ar_push(handle, inPtr, take)
  cursor += take
  return take
}
function features() {
  if (wasm.ar_frame(handle, 1 / FPS, outPtr, 8) !== 7) throw new Error('ar_frame failed')
  const v = new Float32Array(wasm.memory.buffer, outPtr, 8)
  return FEATURES.slice(0, 7).map((_, i) => v[i]) // the wasm writes the 7 spectral lanes only
}

// ---------------------------------------------------------------- vgpu render
const cfg = JSON.parse(readFileSync(path.join(root, 'web', 'shaders', `${SHADER}.json`), 'utf8'))
const wgsl = readFileSync(path.join(root, 'web', 'shaders', `${SHADER}.wgsl`), 'utf8')
const gpu = await init()
const out = target(gpu, { size: [W, H] })
const fx = effect(gpu, prepareShader(wgsl), {
  label: 'scene-' + SHADER,
  entry: { fragment: 'shader_fs' },
  set: buildSet(cfg, [0, 0, 0, 0, 0, 0, 0], { mode: MODE, time: 0, w: W, h: H }),
})

const framesDir = path.join(root, OUT_REL)
mkdirSync(framesDir, { recursive: true })
// Tempo: offline reading of the whole WAV (same engine as the live analyzer), then the shared
// phase-locked tracker advances per frame from the wasm beat markers.
const reading = await analyzeChannelData(wav.pcm, wav.sampleRate)
const tracker = new TempoTracker()
if (reading) {
  tracker.setBpm(reading.bpmExact ?? reading.bpm, reading.bpm)
  console.log(`offline tempo: bpm ${reading.bpm} (exact ${reading.bpmExact.toFixed(2)}, confidence ${reading.confidence === null ? 'n/a' : reading.confidence.toFixed(2)})`)
} else {
  console.log('offline tempo: no reading — tempo/phase/bar stay 0')
}

const totalAll = Math.round((wav.pcm.length / wav.sampleRate) * FPS)
const hop = wav.sampleRate / FPS
const picks = []
let acc = 0
let peak = { bass: 0, beat: 0, treble: 0, mid: 0 }
const sums = { bass: 0, mid: 0, treble: 0, level: 0, beat: 0 }
let prevBeat = 0
const log = []
const f0 = Math.round(FROM * FPS)
const total = LENGTH ? Math.min(totalAll, f0 + Math.round(LENGTH * FPS)) : totalAll
if (FROM > 0) cursor = Math.floor(FROM * wav.sampleRate)

for (let f = f0; f < total; f++) {
  acc += hop
  const advance = Math.floor(acc)
  acc -= advance
  pushChunk(advance)
  const feat = features()
  const t = f / FPS
  sums.level += feat[0]; sums.bass += feat[1]; sums.mid += feat[2]; sums.treble += feat[3]; if (feat[4] > 0.5 && prevBeat <= 0.5) sums.beat++
  // Rising edge of the wasm beat feature = a beat marker on the audio clock (t).
  if (feat[4] > 0.5 && prevBeat <= 0.5) tracker.kick(feat[4], t)
  prevBeat = feat[4]
  tracker.advance(1 / FPS, t)
  const feat10 = [...feat, tracker.tempo, tracker.phase, tracker.bar]
  for (let k = 0; k < 10; k++) peak[FEATURES[k]] = Math.max(peak[FEATURES[k]] ?? 0, feat10[k])
  fx.set(buildSet(cfg, feat10, { mode: MODE, time: t, w: W, h: H }))
  fx.draw(out)
  if ((f - f0) % EVERY === 0) {
    const pixels = Uint8Array.from(await out.color.read({ mipLevel: 0, region: 'all' }))
    const png = new PNG({ width: W, height: H })
    png.data.set(pixels)
    const name = `frame-${String(f - f0).padStart(3, '0')}.png`
    writeFileSync(path.join(framesDir, name), PNG.sync.write(png))
    picks.push({ f, pixels, name, feat: feat10 })
    const r = (x) => x.toFixed(2)
    log.push(`${String(f).padStart(3)}  t=${t.toFixed(2)}s  bass ${r(feat[1])} mid ${r(feat[2])} treb ${r(feat[3])} beat ${r(feat[4])} flux ${r(feat[5])} cent ${r(feat[6])}  tempo ${r(feat10[7])} phase ${r(feat10[8])} bar ${r(feat10[9])}  bpm ${tracker.bpm.toFixed(0)}`)
  }
}
gpu.dispose()
wasm.ar_free(handle)

// contact sheet: 4 columns
const cols = 4
const rows = Math.ceil(picks.length / cols)
const sheet = new PNG({ width: cols * W, height: rows * H })
for (let k = 0; k < picks.length; k++) {
  const x0 = (k % cols) * W
  const y0 = Math.floor(k / cols) * H
  for (let y = 0; y < H; y++) {
    const src = y * W * 4
    sheet.data.set(picks[k].pixels.subarray(src, src + W * 4), ((y0 + y) * sheet.width + x0) * 4)
  }
}
writeFileSync(path.join(framesDir, 'sheet.png'), PNG.sync.write(sheet))

const n = Math.max(total - f0, 1)
console.log(`rendered ${total - f0} frames @ ${FPS} fps · scene ${SHADER} · ${path.relative(root, wavPath)} [${FROM.toFixed(1)}s → ${(total / FPS).toFixed(1)}s] (${wav.sampleRate} Hz)`)
console.log(`peaks: bass ${peak.bass.toFixed(2)} mid ${peak.mid.toFixed(2)} treble ${peak.treble.toFixed(2)} beat ${peak.beat.toFixed(2)} tempo ${peak.tempo.toFixed(2)} bpm ${tracker.bpm.toFixed(0)}`)
console.log(`means: level ${(sums.level / n).toFixed(2)} bass ${(sums.bass / n).toFixed(2)} mid ${(sums.mid / n).toFixed(2)} treble ${(sums.treble / n).toFixed(2)} · onsets ${(sums.beat / (n / FPS) * 60).toFixed(0)}/min`)
console.log(log.join('\n'))
console.log(`\nwrote ${picks.length} frames + sheet to ${OUT_REL}/ (${cols}x${rows} cells)`)
