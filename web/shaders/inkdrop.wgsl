var<private> shaderIterationBudget: u32; // shader host block: the frame uniform every shader reads as `frame.`.
struct Frame {
  resolution: vec2f,
  time: f32,
  dpr: f32,
  pointer: vec2f,
  seed: f32,
  pad0: f32,
}
@group(0) @binding(0) var<uniform> frame: Frame;
// shader prelude: helpers every shader may call. Integer hashing only (pcg3d), so the GPU and
// the CPU reference agree bit for bit on the noise lattice.

const PI: f32 = 3.14159265;
const TAU: f32 = 6.28318531;

// Jarzynski & Olano, "Hash Functions for GPU Rendering" (2020).
fn pcg3d(v0: vec3u) -> vec3u {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v = v ^ (v >> vec3u(16u));
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

fn u01(h: u32) -> f32 {
  return f32(h >> 8u) * (1.0 / 16777216.0);
}

fn cell_u(p: vec2f) -> vec2u {
  return vec2u(vec2i(floor(p)) + vec2i(32768));
}

fn hash12(p: vec2f) -> f32 {
  let h = pcg3d(vec3u(cell_u(p), 7919u));
  return u01(h.x);
}

fn hash22(p: vec2f) -> vec2f {
  let h = pcg3d(vec3u(cell_u(p), 104729u));
  return vec2f(u01(h.x), u01(h.y));
}

fn hash32(p: vec2f) -> vec3f {
  let h = pcg3d(vec3u(cell_u(p), 1299709u));
  return vec3f(u01(h.x), u01(h.y), u01(h.z));
}

fn hash11(x: f32) -> f32 {
  let h = pcg3d(vec3u(u32(i32(floor(x)) + 32768), 15485863u, 2u));
  return u01(h.x);
}

fn hash13(p: vec3f) -> f32 {
  let h = pcg3d(vec3u(vec3i(floor(p)) + vec3i(32768)));
  return u01(h.x);
}

fn hash33(p: vec3f) -> vec3f {
  let h = pcg3d(vec3u(vec3i(floor(p)) + vec3i(32768)) ^ vec3u(0x9e3779b9u));
  return vec3f(u01(h.x), u01(h.y), u01(h.z));
}

// Value noise, 0..1, quintic fade.
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = hash12(i);
  let b = hash12(i + vec2f(1.0, 0.0));
  let c = hash12(i + vec2f(0.0, 1.0));
  let d = hash12(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn grad2(i: vec2f, f: vec2f) -> f32 {
  let a = hash12(i) * TAU;
  return dot(vec2f(cos(a), sin(a)), f);
}

// Gradient noise, about -0.7..0.7, quintic fade.
fn gnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = grad2(i, f);
  let b = grad2(i + vec2f(1.0, 0.0), f - vec2f(1.0, 0.0));
  let c = grad2(i + vec2f(0.0, 1.0), f - vec2f(0.0, 1.0));
  let d = grad2(i + vec2f(1.0, 1.0), f - vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn grad3(i: vec3f, f: vec3f) -> f32 {
  let g = hash33(i) * 2.0 - 1.0;
  return dot(normalize(g + vec3f(0.0001, 0.0, 0.0)), f);
}

// 3D gradient noise (the third axis is usually time), about -0.8..0.8.
fn gnoise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let n000 = grad3(i, f);
  let n100 = grad3(i + vec3f(1.0, 0.0, 0.0), f - vec3f(1.0, 0.0, 0.0));
  let n010 = grad3(i + vec3f(0.0, 1.0, 0.0), f - vec3f(0.0, 1.0, 0.0));
  let n110 = grad3(i + vec3f(1.0, 1.0, 0.0), f - vec3f(1.0, 1.0, 0.0));
  let n001 = grad3(i + vec3f(0.0, 0.0, 1.0), f - vec3f(0.0, 0.0, 1.0));
  let n101 = grad3(i + vec3f(1.0, 0.0, 1.0), f - vec3f(1.0, 0.0, 1.0));
  let n011 = grad3(i + vec3f(0.0, 1.0, 1.0), f - vec3f(0.0, 1.0, 1.0));
  let n111 = grad3(i + vec3f(1.0, 1.0, 1.0), f - vec3f(1.0, 1.0, 1.0));
  let x00 = mix(n000, n100, u.x);
  let x10 = mix(n010, n110, u.x);
  let x01 = mix(n001, n101, u.x);
  let x11 = mix(n011, n111, u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}

// Fractal sum of gradient noise, about -1..1.
fn fbm(p0: vec2f, octaves: i32) -> f32 {
  var p = p0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < octaves; i++) { if (shaderIterationBudget >= 256u) { break; } shaderIterationBudget++; 
    s += a * gnoise(p);
    p = vec2f(p.x * 1.6 + p.y * 1.2, p.y * 1.6 - p.x * 1.2) + vec2f(17.13, 9.71);
    a *= 0.5;
  }
  return s * 1.4;
}

fn rot2(p: vec2f, a: f32) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * p.x - s * p.y, s * p.x + c * p.y);
}

// Centred, aspect-correct coordinates: y up, the short side spans -0.5..0.5.
fn aspect_uv(px: vec2f) -> vec2f {
  let r = frame.resolution;
  let m = min(r.x, r.y);
  return vec2f(px.x - 0.5 * r.x, 0.5 * r.y - px.y) / m;
}

fn srgb_to_linear(c: vec3f) -> vec3f {
  let lo = c / 12.92;
  let hi = pow((max(c, vec3f(0.0)) + 0.055) / 1.055, vec3f(2.4));
  return select(hi, lo, c <= vec3f(0.04045));
}

fn linear_to_srgb(c: vec3f) -> vec3f {
  let x = max(c, vec3f(0.0));
  let lo = x * 12.92;
  let hi = 1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, x <= vec3f(0.0031308));
}

fn linear_to_oklab(c: vec3f) -> vec3f {
  let l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  let m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  let s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  let l_ = pow(max(l, 0.0), 1.0 / 3.0);
  let m_ = pow(max(m, 0.0), 1.0 / 3.0);
  let s_ = pow(max(s, 0.0), 1.0 / 3.0);
  return vec3f(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_);
}

fn oklab_to_linear(c: vec3f) -> vec3f {
  let l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  let m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  let s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  let l = l_ * l_ * l_;
  let m = m_ * m_ * m_;
  let s = s_ * s_ * s_;
  return vec3f(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}

fn srgb_to_oklab(c: vec3f) -> vec3f {
  return linear_to_oklab(srgb_to_linear(c));
}

fn oklab_to_srgb(c: vec3f) -> vec3f {
  return linear_to_srgb(oklab_to_linear(c));
}

// Perceptual blend of two sRGB colours.
fn mix_oklab(a: vec3f, b: vec3f, t: f32) -> vec3f {
  return oklab_to_srgb(mix(srgb_to_oklab(a), srgb_to_oklab(b), t));
}

// Inigo Quilez's cosine palette.
fn palette(t: f32, a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> vec3f {
  return a + b * cos(TAU * (c * t + d));
}

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

// Jimenez's interleaved gradient noise, 0..1, per device pixel.
fn ign(px: vec2f) -> f32 {
  let p = floor(px);
  return fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
}

fn bayer2(p: vec2u) -> u32 {
  let x = p.x & 1u;
  let y = p.y & 1u;
  return ((x ^ y) << 1u) | y;
}

// Ordered-dither thresholds in 0..1.
fn bayer4(px: vec2f) -> f32 {
  let p = vec2u(floor(px));
  let v = bayer2(p) * 4u + bayer2(p >> vec2u(1u));
  return (f32(v) + 0.5) / 16.0;
}

fn bayer8(px: vec2f) -> f32 {
  let p = vec2u(floor(px));
  let v = bayer2(p) * 16u + bayer2(p >> vec2u(1u)) * 4u + bayer2(p >> vec2u(2u));
  return (f32(v) + 0.5) / 64.0;
}

// Signed film grain from the pixel grid (does not swim when the box scales).
fn grain(px: vec2f, amount: f32) -> f32 {
  let h = pcg3d(vec3u(vec2u(floor(px)), u32(frame.seed) + 77u));
  return (u01(h.x) + u01(h.y) - 1.0) * amount;
}

fn sd_round_box(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
// @shader name("Inkdrop") tags(blood, ink, halftone, animated)
// @about("A drop of blood-red ink hangs in the dark, swells with the music and throws a ring on every beat — printed dot by dot. #0a0a0a · #dc1f3a · #f4ede4")
struct Params {
  // @folder("Audio")
  // @monitor label("Level")
  level: f32,
  // @monitor label("Bass")
  bass: f32,
  // @monitor label("Mid")
  mid: f32,
  // @monitor label("Treble")
  treble: f32,
  // @monitor label("Beat")
  beat: f32,
  // @monitor label("Flux")
  flux: f32,
  // @monitor label("Centroid")
  centroid: f32,
  // @monitor label("Tempo")
  tempo: f32,
  // @monitor label("Phase")
  phase: f32,
  // @monitor label("Bar")
  bar: f32,
  // @folder("Ink")
  // @range(0, 2) step(0.01) default(1) label("Gain")
  gain: f32,
  // @enum(drop, storm, fracture) default(drop)
  mode: u32,
  // @range(0.2, 2.5) step(0.01) default(1) label("Warp")
  warp: f32,
  // @color default(#dc1f3a) label("Red")
  hot: vec3f,
  // @color default(#f4ede4) label("Bone")
  cold: vec3f,
  // @color default(#0a0a0a) label("Paper")
  abyss: vec3f,
}

// Ink or no ink: coverage against a dither threshold (0..1). Hard dots, no smooth glow.
fn ink(cov: f32, th: f32) -> f32 {
  return step(th, cov);
}

// Lay one ink over the accumulated print.
fn lay(a: vec3f, col: vec3f, k: f32) -> vec3f {
  return mix(a, col, clamp(k, 0.0, 1.0));
}

// The drop's silhouette: a bulb (radius r1 at the origin) and a tip (radius r2 at y = h),
// joined by their tangents. Same construction as the Requiem finale's sdDrop.
fn sd_drop(q: vec2f, r1: f32, r2: f32, h: f32) -> f32 {
  let px = abs(q.x);
  let py = q.y;
  let b = (r1 - r2) / h;
  let a = sqrt(max(1.0 - b * b, 0.0));
  let k = px * (-b) + py * a;
  if (k < 0.0) {
    return length(vec2f(px, py)) - r1;
  }
  if (k > a * h) {
    return length(vec2f(px, py - h)) - r2;
  }
  return px * a + py * b - r1;
}

// Mode storm: a field of halftone globes (shaded spheres printed in dots), each globe listening
// to the band matching its column (bass left, treble right). Returns (wine, red, bone) coverage.
fn storm_cov(rel: vec2f, tt: f32, bass: f32, mid: f32, treb: f32, pulse: f32, lock: f32, bar: f32) -> vec3f {
  var cw = 0.0;
  var cr = 0.0;
  var cb = 0.0;
  let gs = 7.0;
  let gq = rot2(rel, bar * TAU) * gs;
  let base = floor(gq);
  let L = normalize(vec3f(-0.38, 0.55, 0.74));
  for (var j: i32 = -1; j <= 1; j += 1) { if (shaderIterationBudget >= 256u) { break; } shaderIterationBudget++; 
    for (var i: i32 = -1; i <= 1; i += 1) { if (shaderIterationBudget >= 256u) { break; } shaderIterationBudget++; 
      let ci = base + vec2f(f32(i), f32(j));
      let hh = hash22(ci + 3.7);
      let hr = hash12(ci * 2.3 + 11.0);
      let u = clamp(0.5 + ci.x / (gs * 1.6), 0.0, 1.0);
      let e1 = exp(-pow((u - 0.20) * 3.4, 2.0));
      let e2 = exp(-pow((u - 0.52) * 3.0, 2.0));
      let e3 = exp(-pow((u - 0.84) * 3.6, 2.0));
      let e = bass * e1 + mid * e2 + treb * e3;
      let keep = step(0.22, hr);
      let cpos = (ci + 0.5 + (hh - 0.5) * 0.55 + vec2f(sin(tt * (0.4 + hr * 0.7) + hr * 20.0), cos(tt * (0.35 + hh.x * 0.6) + hr * 13.0)) * 0.18) / gs;
      let dv = rot2(rel, bar * TAU) - cpos;
      let rad = 0.027 + 0.022 * e + 0.018 * pulse * lock + 0.010 * hr;
      let z2 = 1.0 - dot(dv, dv) / (rad * rad);
      let inside = step(0.0, z2);
      let z = sqrt(max(z2, 0.0));
      let lit = clamp(dot(vec3f(dv / rad, z), L), 0.0, 1.0);
      let cov = smoothstep(0.05, 0.75, lit) * keep * inside * (0.30 + 0.62 * e + 0.20 * pulse * lock);
      cw = max(cw, inside * keep * (1.0 - lit) * 0.42 * (0.30 + 0.60 * e));
      cr = max(cr, cov);
      cb = max(cb, inside * keep * pow(lit, 9.0) * (0.55 + 0.75 * e));
    }
  }
  return vec3f(cw, cr, cb);
}

// Mode fracture: cracks in the log-polar plane around the drop, running outward with the beat,
// broken into stipple, white-hot at the tip. Returns (wine, red, bone) coverage.
fn fracture_cov(rel: vec2f, tt: f32, phase: f32, pulse: f32, lock: f32, treb: f32, heat: f32, bar: f32) -> vec3f {
  let r = length(rel) + 0.0001;
  let ang = atan2(rel.y, rel.x);
  let n = 24.0;
  let u = (ang / TAU + 0.5) * n + bar * 7.0;
  let v = log(r + 0.04) * 4.2 + tt * 0.30;
  let fu = abs(fract(u) - 0.5);
  let fv = abs(fract(v) - 0.5);
  let lu = 1.0 - smoothstep(0.0, 0.07, 0.5 - fu);
  let lv = 1.0 - smoothstep(0.0, 0.07, 0.5 - fv);
  let line = max(lu, lv);
  let lead = 0.20 + 0.55 * phase * (0.75 + 0.45 * heat);
  let reach = step(r, lead);
  let tip = smoothstep(lead - 0.09, lead, r) * reach;
  let lit = exp(-r * 3.2) * (0.5 + 0.5 * heat);
  let cell = floor(vec2f(u, v));
  let gap = step(0.20, hash12(cell + 1.3));
  let crack = line * reach * gap * smoothstep(0.0, 0.05, r) * smoothstep(0.02, 0.07, r);
  let cw = crack * 0.90;
  let cr = crack * (0.35 + 0.80 * lit + 0.55 * tip);
  let cb = crack * max(tip * (0.30 + 0.70 * pulse * lock), exp(-r * 5.0) * heat * 0.8 + 0.25 * treb * tip);
  return vec3f(cw, cr, cb);
}

fn shade(uv: vec2f, px: vec2f) -> vec4f {
  let t = frame.time;
  let res = frame.resolution;
  let mn = min(res.x, res.y);
  // Chunky print cell (2 CSS px): every pixel is a dot of the halftone screen.
  let cell = max(floor(2.0 * frame.dpr), 1.0);
  let grid = floor(px / cell);
  let center = (grid + 0.5) * cell;
  let p = vec2f((center.x - 0.5 * res.x) / mn, (0.5 * res.y - center.y) / mn);
  let by = bayer8(grid);
  let ig = ign(center + 0.37);

  let bass = clamp(params.bass, 0.0, 1.0);
  let mid = clamp(params.mid, 0.0, 1.0);
  let treb = clamp(params.treble, 0.0, 1.0);
  let level = clamp(params.level, 0.0, 1.0);
  let tempo = clamp(params.tempo, 0.0, 1.0);
  let phase = clamp(params.phase, 0.0, 1.0);
  let bar = clamp(params.bar, 0.0, 1.0);
  let lock = smoothstep(0.0, 0.06, tempo);
  let drive = 1.0 + (tempo - 0.5) * 0.9 * lock;
  let pulse = pow(0.5 + 0.5 * cos(phase * TAU), 4.0);
  let energy = 0.30 * bass + 0.34 * mid + 0.20 * treb + 0.16 * level;
  let tt = t * drive;
  // Sliders (uniform gain / warp): gain = ink gain (how much ink the music prints), warp = swirl of
  // the plate around the drop. Both are 1.0 by default → identical to the reference states.
  let gain = clamp(params.gain, 0.0, 2.0);
  let warp = clamp(params.warp, 0.2,2.5);

  // Inks, laid as flat sRGB values like the Requiem finale (no tonemap, no smooth gradients).
  let bg = params.abyss;
  let red = params.hot;
  let bone = params.cold;
  let ember = mix(red, vec3f(1.0, 0.80, 0.55), 0.42);
  let wine = mix(bg, red, 0.42);
  let wineD = mix(bg, red, 0.16);

  // The drop stays upright (a slow sway), the plate around it turns one cell a bar.
  let rel = rot2(p - vec2f(0.0, -0.03), 0.10 * sin(bar * TAU));
  let r = length(rel) + 0.0001;
  // Plate coordinates: a swirl whose shear grows with the radius (warp 1 → rel untouched). The drop
  // silhouette and its halo stay on `rel`, so warping never smears the drop itself.
  let relw = rot2(rel, (warp - 1.0) * 1.6 * clamp(r, 0.0, 0.9));

  // The drop: bulb + tip, throbbing with the beat and the bass.
  let throb = 1.0 + 0.22 * pulse * lock + 0.10 * bass;
  let r1 = (0.070 + 0.030 * bass) * throb;
  let hgt = (0.24 + 0.06 * bass) * throb;
  let sd = sd_drop(rel, r1, 0.013, hgt);
  let aa = 1.5 * cell / mn;
  let body = 1.0 - smoothstep(-aa, aa, sd);
  let heat = clamp(0.14 + 0.75 * energy + 0.25 * pulse * lock, 0.0, 1.0);
  let hcol = mix(red, ember, clamp(heat * 0.85, 0.0, 1.0));

  var col = bg;

  // ---- mode coverage (before the drop, so the drop is printed over it)
  // drop mode: one razor wavefront per beat (radius from phase) + ember motes
  let angr = atan2(relw.y, relw.x);
  let rs = 0.085 + 0.50 * phase;
  let rl = abs(max(sd, 0.0) - rs);
  let seg = 0.55 + 0.45 * sin(angr * 7.0 + phase * 9.0 + tt * 0.6 + bar * TAU + sin(angr * 3.0 + rs * 30.0));
  let fade = 1.0 - phase;
  let ring = (1.0 - smoothstep(0.0015, 0.0075, rl)) * (0.35 + 0.65 * fade) * seg * step(0.0, sd);
  let hc = hash12(grid + vec2f(floor(tt * 2.0) + floor(bar * 3.0), 17.0));
  let band = smoothstep(0.06, 0.14, sd) * (1.0 - smoothstep(0.42, 0.58, sd));
  let mote = step(0.9972 - 0.008 * treb, hc) * band * (0.40 + 0.60 * sin(tt * 5.0 + hc * 40.0)) * (0.35 + 0.65 * treb);
  let dc = vec3f(ring * 0.55 + mote * 0.25, ring * (0.50 + 0.40 * heat) + mote * 0.35, ring * ring * fade * fade * (0.25 + 0.9 * heat + 0.6 * treb));
  // Only evaluate the active mode: all three used to be computed for every pixel (a 9-iteration
  // blob loop + the cracks even in `drop`), which pegged the phone GPU and starved audio.
  var cov = dc;
  if (params.mode == 1u) {
    cov = storm_cov(relw, tt, bass, mid, treb, pulse, lock, bar);
  } else if (params.mode == 2u) {
    cov = fracture_cov(relw, tt, phase, pulse, lock, treb, heat, bar);
  }
  // ink gain: scales every coverage before it meets the dither threshold (denser or sparser dots)
  cov = clamp(cov * gain, vec3f(0.0), vec3f(1.0));
  col = lay(col, wineD, ink(cov.x * 0.5, by));
  col = lay(col, wine, ink(cov.x, ig));
  col = lay(col, red, ink(cov.y, by));
  col = lay(col, bone, ink(cov.z, ig));

  // ---- halo + corona, never over the silhouette (stippled, they thicken on the beat)
  let breath = 0.12 + 0.55 * pulse * lock + 0.35 * energy;
  let halo = exp(-max(sd, 0.0) / (0.018 + 0.030 * pulse * lock + 0.020 * energy)) * breath * smoothstep(0.0, 0.010, sd);
  let cor = exp(-max(sd - 0.004, 0.0) / (0.008 + 0.020 * heat + 0.020 * pulse * lock)) * smoothstep(0.002, 0.010, sd);
  col = lay(col, wine, ink((halo * 0.9 + cor * 0.9) * gain, by));
  col = lay(col, red, ink((halo * (0.30 + 0.55 * heat) + cor * (0.35 + 0.50 * heat)) * gain, ig));
  col = lay(col, bone, ink((halo * halo * (0.25 + 0.90 * pulse * lock) + cor * cor * (0.20 + 0.9 * treb)) * gain, by));

  // ---- the drop itself: hard ink in its heat colour, white-hot stipple inside the bulb
  col = lay(col, hcol, body);
  let hl = smoothstep(r1 * 0.62, 0.0, length(rel - vec2f(-r1 * 0.36, -r1 * 0.28)));
  col = lay(col, bone, ink(hl * (0.35 + 0.65 * heat + 0.40 * pulse * lock), by) * body);

  // ---- paper: vignette + film grain, straight sRGB out
  let vg = 1.0 - 0.45 * smoothstep(0.30, 0.85, length(p));
  col = col * vg + vec3f(grain(px, 0.035));
  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}

// shader entry points: a fullscreen triangle, straight-alpha (shader_fs) and premultiplied
// (shader_fs_pm, for a browser canvas) outputs.
@group(0) @binding(1) var<uniform> params: Params;

@vertex
fn shader_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn shader_fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Keep binding 1 in WebGPU's auto layout even for a parameter-free shade.
  _ = params;
  return clamp(shade(pos.xy / frame.resolution, pos.xy), vec4f(0.0), vec4f(1.0));
}

@fragment
fn shader_fs_pm(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Keep binding 1 in WebGPU's auto layout even for a parameter-free shade.
  _ = params;
  let c = clamp(shade(pos.xy / frame.resolution, pos.xy), vec4f(0.0), vec4f(1.0));
  return vec4f(c.rgb * c.a, c.a);
}
