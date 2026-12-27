// Shared helpers for the vgpu headless scripts: build the `set` bag that fills the two bindings
// of web/shader.wgsl (`frame` + `params`) from the generated shader.json defaults.

// The ten leading `Params` lanes owned by audio analysis: 7 from web/dsp.wasm (Blood) then
// tempo / phase / bar from web/tempo.js (host tempo tracker). Same order as ar.dsp.FEATURES +
// ar.dsp.TRACK_FEATURES, enforced by src/tools/contract_tests.blood.
export const FEATURES = ['level', 'bass', 'mid', 'treble', 'beat', 'flux', 'centroid', 'tempo', 'phase', 'bar']

/** The uniform values for one frame. `cfg` is web/shader.json (its `values` hold the defaults). */
export function buildSet(cfg, feat, { mode = 0, time = 0, w = 480, h = 300, gain, warp } = {}) {
  const d = cfg.values
  const params = {
    gain: gain ?? d.gain[0],
    mode,
    warp: warp ?? d.warp[0],
    hot: d.hot,
    cold: d.cold,
    abyss: d.abyss,
  }
  FEATURES.forEach((k, i) => (params[k] = feat[i] ?? 0))
  return {
    // Matches pkg/shader render_cpu: dpr 1, pointer 0.5/0.5, seed 0, pad 0.
    frame: { resolution: [w, h], time, dpr: 1, pointer: [0.5, 0.5], seed: 0, pad0: 0 },
    params,
  }
}

/** Mean / max absolute RGB difference between two RGBA byte buffers of w*h pixels. */
export function diffRgb(a, b, pixels) {
  let sum = 0
  let max = 0
  let over8 = 0
  for (let i = 0; i < pixels; i++) {
    let hi = 0
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i * 4 + c] - b[i * 4 + c])
      sum += d
      if (d > max) max = d
      if (d > hi) hi = d
    }
    if (hi > 8) over8++
  }
  return { mean: sum / (pixels * 3), max, over8Pct: (over8 / pixels) * 100 }
}
