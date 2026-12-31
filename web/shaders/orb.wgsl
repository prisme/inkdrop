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
// @shader name("ORB") tags(light, generative, audio, animated)
// @about("White light on black: a 3:4:5 Lissajous knot whose highlight sweeps the curve on every beat, or the level sets of an inverse-square light on a breathing dome. #000000 · #ffffff · #9cc4ff")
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
  // @folder("Light")
  // @range(0, 2) step(0.01) default(1) label("Gain")
  gain: f32,
  // @enum(knot, contour) default(knot)
  mode: u32,
  // @range(0.2, 2.5) step(0.01) default(1) label("Swirl")
  warp: f32,
  // @color default(#ffffff) label("Light")
  hot: vec3f,
  // @color default(#9cc4ff) label("Bloom")
  cold: vec3f,
  // @color default(#000000) label("Void")
  abyss: vec3f,
}

fn rotx(p: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

fn roty(p: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

// The surface the light lives on: a dome of radius sqrt(1.69) with three angular lumps; the
// lumps breathe with the bass (lump) and turn a quarter turn per bar (turns).
fn dome(x: vec2f, lump: f32, turns: f32) -> f32 {
  let R2: f32 = 1.69;
  let h0 = sqrt(max(R2 - dot(x, x), 0.0));
  let th = atan2(x.y, x.x) + turns * TAU;
  let lumps = 0.17 * cos(2.0 * th + 0.80) + 0.10 * cos(3.0 * th - 1.20) + 0.06 * cos(5.0 * th + 0.30);
  return h0 * (1.0 + lumps * lump * smoothstep(0.0, 0.55, h0)) * 0.9;
}

// Mode knot: a 3:4:5 Lissajous curve drawn as a thin tube — 201 sample points, nearest segment
// per pixel. Audio: tube width ← level, highlight sweeps the curve once per beat (phase),
// tilt ← bass, shape breathes with mid, size with bass, glow with the beat pulse.
// Returns (core, halo).
fn knot_light(v: vec2f, tt: f32, hp: f32, bass: f32, mid: f32, treb: f32, level: f32, phase: f32, pulse: f32, lock: f32, energy: f32, bar: f32) -> vec2f {
  let N: i32 = 200;
  let ya = 0.62 + 0.22 * tt + 0.50 * bass + 0.26 * sin(bar * TAU);
  let pi_ = 1.72 + 0.15 * tt + 0.30 * mid;
  let amp = 0.52 + 0.07 * bass + 0.05 * mid * sin(tt * 0.9);
  let ph = 0.50 * bass * sin(tt * 0.7);
  // the hot spot orbits the curve once per beat
  let ha = phase * TAU + 0.6;
  let Lw = vec3f(0.86 * cos(ha), 0.62 * sin(ha), 1.45);
  var dmin = 1e9;
  var gdist = 1.0;
  var prev = vec2f(0.0);
  for (var i: i32 = 0; i <= N; i += 1) { if (shaderIterationBudget >= 256u) { break; } shaderIterationBudget++; 
    let t = f32(i) / f32(N) * TAU;
    var q = vec3f(sin(3.0 * t + ph), sin(4.0 * t), sin(5.0 * t - ph)) * amp;
    q = rotx(q, pi_);
    q = roty(q, ya);
    let z = q.z + 3.30;
    let s = vec2f(0.70 * q.x / z, -q.y / z) * 2.85 + vec2f(0.039, 0.013);
    if (i > 0) {
      let pa = v - prev;
      let ba = s - prev;
      let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-7), 0.0, 1.0);
      let dd = length(pa - ba * h);
      if (dd < dmin) {
        dmin = dd;
        gdist = length(q - Lw);
      }
    }
    prev = s;
  }
  // thin anti-aliased core, bloom, hot spot
  let lw = (1.15 + 1.55 * level) / hp;
  let core = clamp(1.0 - dmin / lw, 0.0, 1.0);
  let glow = 0.78 * exp(-dmin * 900.0) + 0.30 * exp(-dmin * 110.0);
  let I = 0.55 + 1.75 / (1.0 + gdist * gdist * 4.5);
  let env = 0.55 + 0.50 * level + 0.55 * pulse * lock;
  let k = (core * 0.85 * I + glow * (0.45 + 0.35 * I)) * env * 1.45;
  let rr = length(v);
  let skirt = exp(-dmin * hp * 0.30) * (0.20 + 0.55 * I);
  let fog = (0.95 * skirt + 0.55 * exp(-dmin * 120.0) + 0.030 / (1.0 + rr * rr * 3.5) * (0.45 + 0.90 * energy)) * env * 1.45;
  return vec2f(k, fog);
}

// Mode contour: iso-contours of the light distance r on the dome, painted as dashed loops around
// the source. Audio: the camera dollies in on every beat (pulse → z small → one huge loop), then
// the loops shrink to a point; the dolly depth follows the energy, line spacing ← treble, the
// source drifts with the centroid, the dome's lumps breathe with the bass. Returns (core, halo).
fn contour_light(v: vec2f, hp: f32, bass: f32, mid: f32, treb: f32, level: f32, cent: f32, pulse: f32, lock: f32, energy: f32, bar: f32) -> vec2f {
  let drive = clamp(0.45 * level + 0.35 * mid + 0.30 * bass, 0.0, 1.0);
  let z = 0.38 + (0.85 + 3.2 * drive) * (1.0 - 0.86 * pulse * lock);
  let S: f32 = 7.30;
  let c = vec2f(0.065, 0.02);
  let sc = S / z;
  let x = (v - c) / sc;
  let lump = 0.85 + 0.55 * bass;
  let turns = 0.25 * bar;
  let P = vec3f(x, dome(x, lump, turns));
  let Lxy = vec2f(-0.70 + 0.55 * cent, 0.06);
  let L = vec3f(Lxy, dome(Lxy, lump, turns) + 0.11);
  let r = length(P - L);
  let rmin = 0.11;
  let delta = 0.105 - 0.045 * treb;
  let u = (r - rmin) / delta;
  let f = abs(fract(u + 0.5) - 0.5) * delta;
  let dpx = f * sc * hp;
  var cov = clamp(1.55 - dpx, 0.0, 1.0);
  // dash pattern along each loop (~6 px dashes, ~4 px gaps, in screen space)
  let phi = atan2(x.y - Lxy.y, x.x - Lxy.x);
  let rho = length(x - Lxy);
  let nd = max(8.0, rho * TAU / 0.016);
  let uu = phi / TAU * nd + floor(u) * 0.37;
  cov = cov * (1.0 - smoothstep(0.30, 0.44, abs(fract(uu) - 0.5)));
  let I = 0.55 / (r * r * r + 0.035);
  // the source itself: hot core + cross flare, at its screen position
  let sL = Lxy * sc + c;
  let dg = v - sL;
  let rr = length(dg) * z / S;
  var glow = 0.30 * exp(-rr * rr * 900.0) / (0.35 + rr * rr * 0.6);
  glow = glow + 0.016 / (1.0 + rr * rr * 60.0);
  glow = glow + 0.05 * exp(-abs(dg.y) * 420.0) * exp(-abs(dg.x) * 4.0);
  glow = glow + 0.06 * exp(-abs(dg.x) * 500.0) * exp(-abs(dg.y) * 5.0);
  let env = 0.35 + 0.65 * pulse * lock + 0.35 * energy;
  let lines = cov * I * 1.25;
  let skirt = exp(-dpx * 0.42) * I * 0.55;
  return vec2f((lines * 1.15 + glow * 0.45) * env * 2.5, (lines * 0.50 + skirt + glow) * env * 2.5);
}

fn shade(uv: vec2f, px: vec2f) -> vec4f {
  let t = frame.time;
  let res = frame.resolution;
  let mn = min(res.x, res.y);
  // light space: v is ±1 across the short side (same frame as the ORB-117 study stills)
  let p = vec2f((px.x - 0.5 * res.x) / mn, (0.5 * res.y - px.y) / mn);
  let hp = 0.5 * res.y;
  let v = p * 2.0;

  let bass = clamp(params.bass, 0.0, 1.0);
  let mid = clamp(params.mid, 0.0, 1.0);
  let treb = clamp(params.treble, 0.0, 1.0);
  let level = clamp(params.level, 0.0, 1.0);
  let tempo = clamp(params.tempo, 0.0, 1.0);
  let phase = clamp(params.phase, 0.0, 1.0);
  let bar = clamp(params.bar, 0.0, 1.0);
  let cent = clamp(params.centroid, 0.0, 1.0);
  let lock = smoothstep(0.0, 0.06, tempo);
  let drive = 1.0 + (tempo - 0.5) * 0.9 * lock;
  let pulse = pow(0.5 + 0.5 * cos(phase * TAU), 4.0);
  let energy = 0.30 * bass + 0.34 * mid + 0.20 * treb + 0.16 * level;
  let tt = t * drive;
  let gain = clamp(params.gain, 0.0, 2.0);
  let warp = clamp(params.warp, 0.2, 2.5);
  // swirl slider: shear that grows with the radius (warp 1 → untouched)
  let swirl = (warp - 1.0) * 1.6 * clamp(length(p), 0.0, 0.9);
  let vw = rot2(p, swirl) * 2.0;

  // Only the active mode runs (a branch, not a select: both modes are heavy).
  var core = 0.0;
  var halo = 0.0;
  if (params.mode == 0u) {
    let a = knot_light(vw, tt, hp, bass, mid, treb, level, phase, pulse, lock, energy, bar);
    core = a.x;
    halo = a.y;
  } else {
    let a = contour_light(vw, hp, bass, mid, treb, level, cent, pulse, lock, energy, bar);
    core = a.x;
    halo = a.y;
  }

  // spark dust (treble): sparse twinkling points on a v-space lattice
  let dc = 0.016;
  let gi = floor(v / dc);
  let hd = hash12(gi + 7.3);
  let h2 = hash22(gi + 1.7);
  let dd = length(v - (gi + 0.5 + (h2 - 0.5) * 0.7) * dc) * hp;
  let sp = step(0.9968 - 0.014 * treb, hd) * (0.40 + 0.60 * sin(tt * (1.5 + hd * 5.0) + hd * 40.0)) * exp(-dd * dd * 0.8);
  halo = halo + sp * (0.18 + 0.55 * treb);

  // filmic roll-off, additive light over the void, 8-bit dither against banding
  let c0 = 1.0 - exp(-max(core, 0.0) * 1.15 * gain);
  let c1 = 1.0 - exp(-max(halo, 0.0) * 1.15 * gain);
  var col = params.abyss;
  col = col + params.cold * (c1 * 0.62);
  col = col + params.hot * c0;
  col = col + vec3f((hash12(px + 0.5) - 0.5) / 255.0);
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
