// ORB look sheet: 2 modes (rows: knot, contour) x 4 audio states (columns), portrait 9:16 cells.
//   node tools/vgpu_orb_sheet.mjs [--out preview/orb-sheet.png] [--w 324 --h 576]
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { prepareShader } from '@vgpu/wgsl/prepare'
import { effect, init, target } from 'vgpu/node'
import { buildSet } from './vgpu_common.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (name, fb) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : fb
}
const W = opt('--w', 324), H = opt('--h', 576)
const outIdx = args.indexOf('--out')
const OUT = outIdx >= 0 ? args[outIdx + 1] : 'preview/orb-sheet.png'
const SCENE = 'orb'

const STATES = [
  { name: 'silence', t: 1.25, feat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'beat', t: 1.25, feat: [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, 0.02, 0.05] },
  { name: 'mid', t: 3.0, feat: [0.55, 0.5, 0.6, 0.3, 0.3, 0.4, 0.45, 0.51, 0.55, 0.3] },
  { name: 'drop', t: 2.5, feat: [0.78, 0.62, 0.74, 0.52, 0.65, 0.5, 0.56, 0.62, 0.18, 0.3] },
]
const MODES = [0, 1]

const cfg = JSON.parse(readFileSync(path.join(root, 'web', 'shaders', SCENE + '.json'), 'utf8'))
const wgsl = readFileSync(path.join(root, 'web', 'shaders', SCENE + '.wgsl'), 'utf8')
const gpu = await init()
const tg = target(gpu, { size: [W, H] })
const sheet = new PNG({ width: STATES.length * W, height: MODES.length * H })
const fx = effect(gpu, prepareShader(wgsl), {
  label: 'orb',
  entry: { fragment: 'shader_fs' },
  set: buildSet(cfg, STATES[0].feat, { mode: MODES[0], time: STATES[0].t, w: W, h: H }),
})
let r = 0
for (const mode of MODES) {
  let c = 0
  for (const st of STATES) {
    fx.set(buildSet(cfg, st.feat, { mode, time: st.t, w: W, h: H }))
    fx.draw(tg)
    const px = Uint8Array.from(await tg.color.read({ mipLevel: 0, region: 'all' }))
    let sum = 0
    for (let i = 0; i < px.length; i += 4) sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255
    process.stdout.write(`mode ${mode} ${st.name.padEnd(7)} mean ${(sum / (W * H)).toFixed(3)}\n`)
    for (let y = 0; y < H; y++) {
      sheet.data.set(px.subarray(y * W * 4, y * W * 4 + W * 4), ((r * H + y) * sheet.width + c * W) * 4)
    }
    c++
  }
  r++
}
gpu.dispose()
writeFileSync(path.join(root, OUT), PNG.sync.write(sheet))
console.log('sheet', OUT, `${sheet.width}x${sheet.height}`)
