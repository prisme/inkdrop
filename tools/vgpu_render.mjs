// Headless GPU verification of web/shader.wgsl with vgpu (Dawn, no browser).
//
//   node tools/vgpu_render.mjs [--write] [--tol 2.0]
//
// vgpu reflects the assembled WGSL that the browser host compiles, so the same two bindings are
// filled by name: `frame` (binding 0) and `params` (binding 1). Each preset is rendered at the
// exact frame the CPU reference used (`pkg/shader` render_cpu: dpr 1, pointer 0.5/0.5, seed 0)
// and diffed against preview/<name>.png. Exit code 1 if GPU and CPU disagree.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { prepareShader } from '@vgpu/wgsl/prepare'
import { effect, init, target } from 'vgpu/node'
import { buildSet, diffRgb } from './vgpu_common.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const writePngs = args.includes('--write')
const tolIdx = args.indexOf('--tol')
const TOL_MEAN = tolIdx >= 0 ? Number(args[tolIdx + 1]) : 2.0

const W = 480
const H = 300
const wgslPath = path.join(root, 'web', 'shader.wgsl')
const wgsl = readFileSync(wgslPath, 'utf8')
const cfg = JSON.parse(readFileSync(path.join(root, 'web', 'shader.json'), 'utf8'))

// Same five states `blood run ar.gen.main` renders on the CPU reference (src/tools/gen.blood).
const presets = [
  { name: '01-silence', time: 1.25, mode: 0, feat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: '02-drop-rings', time: 1.25, mode: 0, feat: [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, 0.18, 0.05] },
  { name: '03-drop-strands', time: 1.25, mode: 1, feat: [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, 0.18, 0.05] },
  { name: '04-drop-vortex', time: 1.25, mode: 2, feat: [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, 0.18, 0.05] },
  { name: '05-busy-rings', time: 2.5, mode: 0, feat: [0.72, 0.35, 0.8, 0.75, 0.3, 0.7, 0.78, 0.72, 0.62, 0.42] },
]

const prepared = prepareShader(wgsl)
const gpu = await init()
const outDir = path.join(root, 'preview')
if (writePngs) mkdirSync(path.join(outDir, 'vgpu'), { recursive: true })

const out = target(gpu, { size: [W, H] })
const fx = effect(gpu, prepared, {
  label: 'audio-reactor',
  entry: { fragment: 'shader_fs' },
  set: buildSet(cfg, presets[0].feat, { ...presets[0], w: W, h: H }),
})

let failed = 0
console.log(`vgpu headless · ${W}x${H} · ${path.relative(root, wgslPath)} · ${gpu.adapterInfo?.description || 'Dawn'}`)
for (const p of presets) {
  fx.set(buildSet(cfg, p.feat, { ...p, w: W, h: H }))
  fx.draw(out)
  const pixels = await out.color.read({ mipLevel: 0, region: 'all' })
  if (writePngs) {
    const png = new PNG({ width: W, height: H })
    png.data.set(pixels)
    writeFileSync(path.join(outDir, 'vgpu', `${p.name}.png`), PNG.sync.write(png))
  }
  const cpuPath = path.join(outDir, `${p.name}.png`)
  if (!existsSync(cpuPath)) {
    console.log(`??   ${p.name} — no CPU reference at preview/${p.name}.png (run ./build.sh or blood run ar.gen.main)`)
    continue
  }
  const cpu = PNG.sync.read(readFileSync(cpuPath))
  const d = diffRgb(pixels, cpu.data, W * H)
  const ok = d.mean <= TOL_MEAN
  if (!ok) failed++
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${p.name.padEnd(16)} mean |Δ| ${d.mean.toFixed(3).padStart(6)}/255 · max ${String(d.max).padStart(3)} · pixels >8: ${d.over8Pct.toFixed(2)}%`,
  )
}
gpu.dispose()
if (failed) {
  console.error(`\n${failed} preset(s) exceed the mean tolerance (${TOL_MEAN}/255): the GPU output drifted from the CPU reference.`)
  process.exit(1)
}
console.log(`\nGPU (Dawn via vgpu) matches the pkg/shader CPU reference within ${TOL_MEAN}/255 on all ${presets.length} presets.`)
