// One-off frame: node tools/vgpu_frame.mjs <scene> <mode> <phase> <out.png> [t] [level bass mid treble beat flux centroid tempo phase bar...]
// Renders a single state on the GPU (vgpu) - handy to look at a mode at a given beat phase.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { prepareShader } from '@vgpu/wgsl/prepare'
import { effect, init, target } from 'vgpu/node'
import { buildSet } from './vgpu_common.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [scene = 'inkdrop', modeArg = '0', phaseArg = '0.5', out = '/tmp/frame.png', tArg = '1.25', ...rest] = process.argv.slice(2)
const W = 360, H = 224
const feat = [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, Number(phaseArg), 0.05]
if (rest.length >= 10) rest.slice(0, 10).forEach((v, i) => (feat[i] = Number(v)))
const cfg = JSON.parse(readFileSync(path.join(root, 'web', 'shaders', scene + '.json'), 'utf8'))
const wgsl = readFileSync(path.join(root, 'web', 'shaders', scene + '.wgsl'), 'utf8')
const gpu = await init()
const tg = target(gpu, { size: [W, H] })
const fx = effect(gpu, prepareShader(wgsl), { label: 'x', entry: { fragment: 'shader_fs' }, set: buildSet(cfg, feat, { mode: Number(modeArg), time: Number(tArg), w: W, h: H }) })
fx.draw(tg)
const px = Uint8Array.from(await tg.color.read({ mipLevel: 0, region: 'all' }))
const png = new PNG({ width: W, height: H }); png.data.set(px); writeFileSync(out, PNG.sync.write(png))
gpu.dispose(); console.log('wrote', out)
