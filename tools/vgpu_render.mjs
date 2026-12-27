// Headless GPU verification of the whole scene library (web/shaders/*.wgsl) with vgpu (Dawn).
//
//   node tools/vgpu_render.mjs [--write] [--tol 2.0] [--shader <id>]
//
// For each scene in web/shaders/index.json, vgpu reflects the assembled WGSL that the browser
// host compiles, fills both bindings by name (`frame`, `params`) at the exact frame the CPU
// reference used (pkg/shader render_cpu: dpr 1, pointer 0.5/0.5, seed 0, 360x224) and diffs it
// against preview/cpu/<id>-<state>.png. Exit code 1 if GPU and CPU disagree.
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
const shaderIdx = args.indexOf('--shader')
const only = shaderIdx >= 0 ? args[shaderIdx + 1] : null

const W = 360
const H = 224

// Same three states `blood run ar.gen.main` renders on the CPU reference (src/tools/gen.blood).
const states = [
  { name: 'silence', time: 1.25, mode: 0, feat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'drop', time: 1.25, mode: 0, feat: [0.86, 0.92, 0.58, 0.28, 0.9, 0.45, 0.42, 0.51, 0.18, 0.05] },
  { name: 'rich', time: 2.5, mode: 1, feat: [0.78, 0.62, 0.74, 0.52, 0.65, 0.5, 0.56, 0.62, 0.55, 0.3] },
]

const manifest = JSON.parse(readFileSync(path.join(root, 'web', 'shaders', 'index.json'), 'utf8'))
const list = only ? manifest.filter((m) => m.id === only) : manifest
if (!list.length) {
  console.error(`unknown scene: ${only} (have: ${manifest.map((m) => m.id).join(', ')})`)
  process.exit(1)
}

const gpu = await init()
const outDir = path.join(root, 'preview')
if (writePngs) mkdirSync(path.join(outDir, 'vgpu'), { recursive: true })
const out = target(gpu, { size: [W, H] })
console.log(`vgpu headless · ${W}x${H} · ${list.length} scene(s) · ${gpu.adapterInfo?.description || 'Dawn'}`)

let failed = 0
let total = 0
for (const meta of list) {
  const wgsl = readFileSync(path.join(root, 'web', meta.wgsl), 'utf8')
  const cfg = JSON.parse(readFileSync(path.join(root, 'web', meta.json), 'utf8'))
  const fx = effect(gpu, prepareShader(wgsl), {
    label: 'scene-' + meta.id,
    entry: { fragment: 'shader_fs' },
    set: buildSet(cfg, states[0].feat, { ...states[0], w: W, h: H }),
  })
  for (const st of states) {
    total++
    const name = `${meta.id}-${st.name}`
    fx.set(buildSet(cfg, st.feat, { ...st, w: W, h: H }))
    fx.draw(out)
    const pixels = await out.color.read({ mipLevel: 0, region: 'all' })
    if (writePngs) {
      const png = new PNG({ width: W, height: H })
      png.data.set(pixels)
      writeFileSync(path.join(outDir, 'vgpu', `${name}.png`), PNG.sync.write(png))
    }
    const cpuPath = path.join(outDir, 'cpu', `${name}.png`)
    if (!existsSync(cpuPath)) {
      console.log(`??   ${name.padEnd(24)} — no CPU reference at preview/cpu/${name}.png (run ./build.sh or blood run ar.gen.main)`)
      failed++
      continue
    }
    const cpu = PNG.sync.read(readFileSync(cpuPath))
    const d = diffRgb(pixels, cpu.data, W * H)
    const ok = d.mean <= TOL_MEAN
    if (!ok) failed++
    console.log(
      `${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(24)} mean |Δ| ${d.mean.toFixed(3).padStart(6)}/255 · max ${String(d.max).padStart(3)} · pixels >8: ${d.over8Pct.toFixed(2)}%`,
    )
  }
}
gpu.dispose()
if (failed) {
  console.error(`\n${failed}/${total} frame(s) failed: GPU output drifted from the CPU reference (mean tolerance ${TOL_MEAN}/255).`)
  process.exit(1)
}
console.log(`\nGPU (Dawn via vgpu) matches the pkg/shader CPU reference within ${TOL_MEAN}/255 on all ${total} frames (${list.length} scenes × 3 states).`)
