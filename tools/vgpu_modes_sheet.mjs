// Every mode of every scene on one image: scenes (rows, manifest order) x modes (columns, up to
// the widest scene), same "drop" audio state and time, rendered on the GPU with vgpu (Dawn).
//
//   node tools/vgpu_modes_sheet.mjs [--out preview/modes-sheet.png] [--shader <id>]
//
// Writes the contact sheet and, unless --no-cells, preview/modes/<id>-m<0|1|2>.png.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { prepareShader } from '@vgpu/wgsl/prepare'
import { effect, init, target } from 'vgpu/node'
import { buildSet } from './vgpu_common.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const strOpt = (name, fb) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fb
}
const OUT = path.join(root, strOpt('--out', 'preview/modes-sheet.png'))
const ONLY = strOpt('--shader', null)
const NO_CELLS = args.includes('--no-cells')

const W = 360
const H = 224
const DROP = [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, 0.18, 0.05]
const TIME = 1.25

const manifest = JSON.parse(readFileSync(path.join(root, 'web', 'shaders', 'index.json'), 'utf8')).filter(
  (m) => !ONLY || m.id === ONLY,
)
const gpu = await init()
const out = target(gpu, { size: [W, H] })
const cellsDir = path.join(root, 'preview', 'modes')
if (!NO_CELLS) mkdirSync(cellsDir, { recursive: true })

const cols = Math.max(...manifest.map((m) => m.modes.length))
const sheet = new PNG({ width: cols * W, height: manifest.length * H })
let k = 0
for (const meta of manifest) {
  const wgsl = readFileSync(path.join(root, 'web', meta.wgsl), 'utf8')
  const cfg = JSON.parse(readFileSync(path.join(root, 'web', meta.json), 'utf8'))
  const fx = effect(gpu, prepareShader(wgsl), {
    label: 'scene-' + meta.id,
    entry: { fragment: 'shader_fs' },
    set: buildSet(cfg, DROP, { mode: 0, time: TIME, w: W, h: H }),
  })
  for (let mode = 0; mode < meta.modes.length; mode++) {
    fx.set(buildSet(cfg, DROP, { mode, time: TIME, w: W, h: H }))
    fx.draw(out)
    const px = Uint8Array.from(await out.color.read({ mipLevel: 0, region: 'all' }))
    const cell = new PNG({ width: W, height: H })
    cell.data.set(px)
    if (!NO_CELLS) writeFileSync(path.join(cellsDir, `${meta.id}-m${mode}.png`), PNG.sync.write(cell))
    const x0 = (k % cols) * W
    const y0 = Math.floor(k / cols) * H
    for (let y = 0; y < H; y++) {
      sheet.data.set(px.subarray(y * W * 4, y * W * 4 + W * 4), ((y0 + y) * sheet.width + x0) * 4)
    }
    k++
  }
  console.log(`${meta.id.padEnd(12)} modes: ${meta.modes.join(' | ')}`)
}
gpu.dispose()
mkdirSync(path.dirname(OUT), { recursive: true })
writeFileSync(OUT, PNG.sync.write(sheet))
console.log(`sheet ${path.relative(root, OUT)} ${sheet.width}x${sheet.height} (${manifest.length} scenes x up to ${cols} modes, drop state, t=${TIME})`)
