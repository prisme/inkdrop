// Node smoke test for the compiled DSP module (no imports, freestanding wasm32-unknown-unknown).
//   node tools/wasm_smoke.mjs
// It feeds synthetic tones through the same ABI the browser host uses and checks the feature
// contract (band isolation, onset detection, handle safety).
import { readFile } from 'node:fs/promises'

const bytes = await readFile(new URL('../web/dsp.wasm', import.meta.url))
const mod = await WebAssembly.compile(bytes)
const imports = WebAssembly.Module.imports(mod)
if (imports.length) throw new Error('dsp.wasm must be freestanding, got imports: ' + JSON.stringify(imports))
const instance = await WebAssembly.instantiate(mod, {})
const e = instance.exports
e.__wasm_call_ctors?.()

const SR = 48000
const N = 2048
const names = ['level', 'bass', 'mid', 'treble', 'beat', 'flux', 'centroid']

const inPtr = e.blood_alloc(N * 4, 16) >>> 0
const outPtr = e.blood_alloc(8 * 4, 16) >>> 0

function pcmView(n) {
  return new Float32Array(e.memory.buffer, inPtr, n)
}

function frameOf(handle, dt = 0.016) {
  const k = e.ar_frame(handle, dt, outPtr, 8)
  if (k !== 7) throw new Error(`ar_frame wrote ${k} features`)
  const v = new Float32Array(e.memory.buffer, outPtr, 8)
  return Object.fromEntries(names.map((n, i) => [n, v[i]]))
}

function pushTone(handle, hz, amp, n = N) {
  const pcm = pcmView(n)
  for (let i = 0; i < n; i++) pcm[i] = Math.sin(2 * Math.PI * hz * (i / SR)) * amp
  const pushed = e.ar_push(handle, inPtr, n)
  if (pushed !== n) throw new Error(`ar_push consumed ${pushed} of ${n}`)
}

function settle(hz, amp, frames = 40) {
  const h = e.ar_new(SR)
  pushTone(h, hz, amp)
  let f
  for (let i = 0; i < frames; i++) f = frameOf(h)
  e.ar_free(h)
  return f
}

const results = []
function check(label, ok, detail) {
  results.push(ok)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`)
}
const fmt = (o) => Object.entries(o).map(([k, v]) => `${k}=${v.toFixed(3)}`).join(' ')

const bassTone = settle(100, 0.8)
check('100 Hz -> bass', bassTone.bass > 0.6 && bassTone.mid < 0.25 && bassTone.treble < 0.2, fmt(bassTone))
const midTone = settle(1000, 0.8)
check('1 kHz -> mid', midTone.mid > 0.6 && midTone.bass < 0.3, fmt(midTone))
const trebleTone = settle(5000, 0.8)
check('5 kHz -> treble', trebleTone.treble > 0.5 && trebleTone.centroid > 0.75, fmt(trebleTone))

const h = e.ar_new(SR)
pushTone(h, 0, 0)
let f = frameOf(h)
check('silence -> beat 0', f.beat < 0.01 && f.level < 0.01, fmt(f))
pushTone(h, 70, 0.9, 1024)
f = frameOf(h)
check('kick onset -> beat 1', f.beat > 0.99, fmt(f))
for (let i = 0; i < 40; i++) f = frameOf(h)
check('decay -> beat low', f.beat < 0.1, fmt(f))
check('ar_free', e.ar_free(h) === 1)
check('unknown handle is safe', e.ar_frame(123456n, 0.016, outPtr, 8) === 0)

const failed = results.filter((r) => !r).length
console.log(failed === 0 ? `\nall ${results.length} checks passed` : `\n${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
