// README stills for ORB: knot (drop state) and contour (mid state), portrait 360x640.
//   node tools/vgpu_orb_docs.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { prepareShader } from '@vgpu/wgsl/prepare'
import { effect, init, target } from 'vgpu/node'
import { buildSet } from './vgpu_common.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const W = 360, H = 640
const SHOTS = [
  { out: 'docs/readme-orb-knot.png', mode: 0, t: 1.25, feat: [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, 0.06, 0.05] },
  { out: 'docs/readme-orb-contour.png', mode: 1, t: 3.0, feat: [0.62, 0.55, 0.62, 0.34, 0.4, 0.42, 0.46, 0.51, 0.6, 0.3] },
]
const cfg = JSON.parse(readFileSync(path.join(root, 'web', 'shaders', 'orb.json'), 'utf8'))
const wgsl = readFileSync(path.join(root, 'web', 'shaders', 'orb.wgsl'), 'utf8')
const gpu = await init()
const tg = target(gpu, { size: [W, H] })
const fx = effect(gpu, prepareShader(wgsl), {
  label: 'orb',
  entry: { fragment: 'shader_fs' },
  set: buildSet(cfg, SHOTS[0].feat, { mode: SHOTS[0].mode, time: SHOTS[0].t, w: W, h: H }),
})
for (const s of SHOTS) {
  fx.set(buildSet(cfg, s.feat, { mode: s.mode, time: s.t, w: W, h: H }))
  fx.draw(tg)
  const px = Uint8Array.from(await tg.color.read({ mipLevel: 0, region: 'all' }))
  const png = new PNG({ width: W, height: H })
  png.data.set(px)
  writeFileSync(path.join(root, s.out), PNG.sync.write(png))
  console.log('wrote', s.out)
}
gpu.dispose()
