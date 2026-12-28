// Coarse structure scan of 16-bit WAV tracks: level / bass / treble per 0.25 s + candidate windows.
//   node tools/track_structure.mjs tracks/*.wav [--win 10]
// Prints a level sparkline and the 3 best 10 s windows for the three inkdrop moods:
//   storm   (loud + bass heavy)  ·  drop (steady mid-level groove)  ·  fracture (quiet, treble rich)
import { readFileSync } from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const opt = (n, fb) => {
  const i = argv.indexOf(n)
  return i >= 0 ? Number(argv[i + 1]) : fb
}
const WIN = opt('--win', 10)
const files = argv.filter((a) => a.endsWith('.wav'))
const SPARK = ' .:-=+*#%@'

function readWav(file) {
  const b = readFileSync(file)
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let off = 12
  let fmt = null
  let data = null
  while (off + 8 <= b.length) {
    const id = String.fromCharCode(b[off], b[off + 1], b[off + 2], b[off + 3])
    const size = dv.getUint32(off + 4, true)
    if (id === 'fmt ') fmt = { channels: dv.getUint16(off + 10, true), sampleRate: dv.getUint32(off + 12, true), bits: dv.getUint16(off + 22, true) }
    else if (id === 'data') data = { off: off + 8, size }
    off += 8 + size + (size & 1)
  }
  if (!fmt || fmt.bits !== 16) throw new Error(file + ': 16-bit PCM expected')
  const step = fmt.channels * 2
  const n = Math.floor(data.size / step)
  const pcm = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let acc = 0
    for (let c = 0; c < fmt.channels; c++) acc += dv.getInt16(data.off + i * step + c * 2, true)
    pcm[i] = acc / fmt.channels / 32768
  }
  return { sr: fmt.sampleRate, pcm }
}

for (const file of files) {
  const { sr, pcm } = readWav(file)
  const hop = Math.round(sr * 0.25)
  const n = Math.floor(pcm.length / hop)
  const rms = new Float32Array(n)
  const low = new Float32Array(n)
  const high = new Float32Array(n)
  const a = 1 - Math.exp((-2 * Math.PI * 150) / sr)
  let lp = 0
  for (let w = 0; w < n; w++) {
    let sr2 = 0
    let sl = 0
    let sh = 0
    for (let i = 0; i < hop; i++) {
      const x = pcm[w * hop + i]
      lp += a * (x - lp)
      const hi = x - lp
      sr2 += x * x
      sl += lp * lp
      sh += hi * hi
    }
    rms[w] = Math.sqrt(sr2 / hop)
    low[w] = Math.sqrt(sl / hop)
    high[w] = Math.sqrt(sh / hop)
  }
  const W = WIN * 4
  const mean = (arr, s, l) => {
    let t = 0
    for (let i = s; i < s + l && i < arr.length; i++) t += arr[i]
    return t / Math.min(l, arr.length - s)
  }
  const seg = []
  const gmax = Math.max(...rms)
  for (let s = 0; s + W <= n; s += 4) {
    const R = mean(rms, s, W)
    const L = mean(low, s, W)
    const H = mean(high, s, W)
    seg.push({ s: s * 0.25, R, L, H, storm: R * L, quiet: -R, treble: (H / (R + 1e-4)) * R })
  }
  const top = (key, k = 3) => [...seg].sort((x, y) => y[key] - x[key]).slice(0, k).map((o) => `${o.s.toFixed(1)}s`)
  const dur = pcm.length / sr
  const line = []
  const cols = 100
  for (let c = 0; c < cols; c++) {
    const v = mean(rms, Math.floor((c * n) / cols), Math.max(1, Math.floor(n / cols)))
    line.push(SPARK[Math.min(9, Math.floor((v / (gmax + 1e-9)) * 9.99))])
  }
  const db = (x) => (20 * Math.log10(x + 1e-9)).toFixed(1)
  console.log(`\n${path.basename(file)}  ${dur.toFixed(0)}s  rms ${db(mean(rms, 0, n))} dB  max ${db(gmax)}`)
  console.log('  ' + line.join(''))
  console.log(`  storm@ ${top('storm').join(' ')}   quiet@ ${top('quiet').join(' ')}   treble@ ${top('treble').join(' ')}`)
}
