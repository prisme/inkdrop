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
// @shader name("Magnetosphere") tags(space, magnetosphere, animated)
// @about("Earth's magnetosphere: dipole field lines squeezed by the solar wind, bow shock, aurora oval, plasma tail and reconnection. Bass swells the belts, treble shimmers the aurora, the beat fires substorms.")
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
  // @folder("Magnetosphere")
  // @range(0, 2) step(0.01) default(1) label("Gain")
  gain: f32,
  // @enum(field, aurora, storm) default(field)
  mode: u32,
  // @range(0.2, 2.5) step(0.01) default(1) label("Warp")
  warp: f32,
  // @color default(#ff2d95) label("Hot")
  hot: vec3f,
  // @color default(#3fd8ff) label("Cold")
  cold: vec3f,
  // @color default(#03050f) label("Abyss")
  abyss: vec3f,
}

// Dipole L-shell in the meridian plane: field lines are level sets of L = r / sin^2(theta),
// theta measured from the magnetic axis (+y). Returns (L, sin(theta)).
fn lshell(q: vec2f) -> vec2f {
  let r = length(q) + 0.0001;
  let th = atan2(abs(q.x), q.y);
  let sn = sin(th);
  return vec2f(r / max(sn * sn, 0.0006), sn);
}

fn starfield(p: vec2f, t: f32) -> f32 {
  let g = floor(p * 110.0);
  let h = hash12(g);
  let tw = 0.55 + 0.45 * sin(t * (0.8 + h * 3.0) + h * 37.0);
  return step(0.993, h) * tw;
}

// Mode 0 — cross-section: dayside on the left (sun), tail on the right.
fn field_layer(p: vec2f, tt: f32, phase: f32, bass: f32, mid: f32, treb: f32, pulse: f32, lock: f32, energy: f32, bar: f32, warp: f32, hotc: vec3f, coldc: vec3f, darkc: vec3f) -> vec3f {
  let re = 0.070;
  let qe = p - vec2f(0.08, 0.0);
  let rr = length(qe) + 0.0001;
  // Dayside squeezed, nightside stretched into the tail (warp scales the stretch).
  let kx = 1.0 + (0.55 + 0.55 * warp) * smoothstep(0.03, 0.60, qe.x) - 0.14 * smoothstep(0.02, 0.42, -qe.x);
  let ky = 1.0 + 0.10 * smoothstep(0.05, 0.70, qe.x) + 0.05 * smoothstep(0.05, 0.35, -qe.x);
  let q = vec2f(qe.x / kx, qe.y * ky);
  let ls = lshell(q);
  let le = ls.x / re;
  let sn = ls.y;
  let outside = smoothstep(re * 0.96, re * 1.06, rr);
  let polfade = smoothstep(0.06, 0.26, sn);
  // Field lines: iso-L shells, spaced ~0.45 R_E, with dots streaming along theta.
  let v = (le - 1.0) * (10.0 + 4.0 * warp);
  let line = pow(0.5 + 0.5 * cos(v + 0.25 * sin(tt * 0.5) + bar * 1.5), 11.0 - 4.0 * treb);
  let th2 = atan2(abs(q.x), q.y);
  let flow = pow(0.5 + 0.5 * sin(th2 * 16.0 - tt * (2.0 + 3.2 * mid) + le * 2.4), 4.0);
  let lcol = mix(coldc, hotc, smoothstep(2.2, 7.5, le));
  let farfade = 1.0 - 0.65 * smoothstep(7.0, 15.0, le);
  var c = lcol * line * (0.28 + 0.72 * flow) * (0.75 + 0.5 * energy) * outside * polfade * farfade;
  // Plasma sheet in the tail and the reconnection glow, migrating tailward through the beat.
  let sh = exp(-pow(qe.y / (0.030 + 0.030 * bass), 2.0)) * smoothstep(0.10, 0.34, qe.x);
  c += mix(coldc, hotc, 0.75) * sh * 0.35 * (0.6 + 0.4 * sin(qe.x * 9.0 - tt * (1.5 + 2.0 * mid)));
  let dxr = vec2f(qe.x - (0.22 + 0.26 * phase), qe.y);
  let xg = exp(-length(vec2f(dxr.x * 0.9, dxr.y * 3.4)) * 22.0) * (0.35 + 0.85 * pulse * lock);
  c += mix(hotc, vec3f(1.0), 0.45) * xg * 0.9;
  // Magnetopause and bow shock parabolas on the dayside.
  let fm = qe.x + (0.30 - 0.03 * bass) + 1.0 * qe.y * qe.y;
  let gm = abs(fm) / sqrt(1.0 + 4.0 * qe.y * qe.y);
  let mp = exp(-gm * 85.0) * step(qe.x, 0.02) * (0.55 + 0.35 * treb);
  let fs = qe.x + (0.46 + 0.05 * bass) + 1.5 * qe.y * qe.y;
  let gs = abs(fs) / sqrt(1.0 + 9.0 * qe.y * qe.y);
  let shock = exp(-gs * 60.0) * (0.45 + 0.55 * pulse * lock) * (0.6 + 0.5 * treb);
  c += coldc * mp * 0.75 + mix(hotc, vec3f(1.0), 0.35) * shock * 0.85 * (0.65 + 0.5 * energy);
  // Solar wind streaks blowing in from the left, deflected around the shock.
  let outw = smoothstep(0.0, 0.12, fs);
  let streak = pow(0.5 + 0.5 * sin(qe.y * 150.0 + 0.35 * sin(qe.x * 6.0 - tt * 1.2)), 5.0);
  let windx = 0.5 + 0.5 * sin(qe.x * 16.0 - tt * (3.0 + 4.0 * mid) + sin(qe.y * 11.0) * 1.6 + bar * TAU);
  let wind = streak * windx * outw * smoothstep(-0.75, -0.45, qe.x) * 0.55;
  c += mix(coldc, hotc, 0.25) * wind * (0.35 + 0.5 * mid);
  // Van Allen belts: two flattened rings around the equator, breathing with the bass.
  let bq = vec2f(qe.x, qe.y * 2.7);
  let br = length(bq - vec2f(0.03, 0.0)) / re;
  let belt = exp(-pow((br - 1.6) / 0.17, 2.0)) + 0.55 * exp(-pow((br - 2.5) / 0.22, 2.0));
  c += mix(coldc, hotc, 0.30) * belt * (0.15 + 0.38 * bass) * (0.7 + 0.3 * pulse * lock);
  // Earth: lit crescent (sun on the left), continents patch, atmosphere limb, aurora rings.
  let disc = 1.0 - smoothstep(re - 0.005, re + 0.004, rr);
  let n = qe / rr;
  let sunl = max(0.0, dot(n, normalize(vec2f(-0.80, 0.30))));
  let dayl = smoothstep(0.0, 0.65, sunl);
  let ocean = mix(darkc * 2.2 + vec3f(0.0, 0.01, 0.03), vec3f(0.05, 0.32, 0.55), dayl);
  let land = fbm(qe * 26.0 + vec2f(3.1, 1.7), 2);
  let surf = mix(ocean, vec3f(0.10, 0.42, 0.24), smoothstep(0.52, 0.62, land) * dayl * 0.8);
  c = mix(c, surf, disc);
  let limb = exp(-abs(rr - re * 1.03) * 70.0) * (1.0 - 0.6 * disc);
  c += coldc * limb * (0.45 + 0.4 * energy);
  let capn = smoothstep(0.78, 0.97, abs(n.y));
  let ring = exp(-pow((rr - re * 1.10) / (0.016 + 0.012 * bass), 2.0)) * capn;
  let shim = 0.55 + 0.45 * sin(atan2(qe.x, qe.y) * 22.0 + tt * (2.4 + 2.0 * treb) + bar * TAU);
  c += mix(coldc, hotc, 0.55) * ring * shim * (0.55 + 0.55 * treb) * (0.7 + 0.5 * pulse * lock);
  return c;
}

// Mode 1 — polar view of the auroral oval: curtains of rays, a substorm bulge travelling around.
fn aurora_layer(p: vec2f, tt: f32, phase: f32, bass: f32, mid: f32, treb: f32, pulse: f32, lock: f32, energy: f32, bar: f32, warp: f32, hotc: vec3f, coldc: vec3f) -> vec3f {
  let r = length(p) + 0.0001;
  let a = atan2(p.y, p.x) + bar * TAU;
  // Oval radius: periodic harmonics (no seam), swells with the bass, bulge from the substorm.
  let harm = 0.5 * sin(a * 3.0 + tt * 0.7) + 0.3 * sin(a * 7.0 - tt * 1.3) + 0.2 * sin(a * 13.0 + tt * 2.1);
  let seg = exp(-pow(sin((a + tt * 0.6) * 0.5) / 0.42, 2.0));
  let R0 = 0.225 + 0.045 * bass + 0.030 * harm + 0.035 * seg * (0.4 + 0.6 * pulse * lock);
  let band = exp(-pow((r - R0) / (0.052 + 0.022 * mid + 0.03 * bass), 2.0));
  let rays = pow(0.5 + 0.5 * sin(a * (34.0 + 12.0 * warp) + 2.6 * sin(a * 5.0 + tt * 0.5) + tt * (2.2 + 3.0 * treb)), 3.2 - 1.2 * treb);
  let green = vec3f(0.20, 1.0, 0.55);
  let edge = clamp((r - R0) / (0.075 + 0.03 * mid) * 0.5 + 0.5, 0.0, 1.0);
  let fringe = mix(green, mix(hotc, coldc, 0.30), smoothstep(0.30, 0.95, edge));
  var c = fringe * band * (0.30 + 0.70 * rays) * (0.55 + 0.55 * energy) * (0.75 + 0.45 * seg);
  // Inner cap: icy contours and polar glow. Outer: faint halo ring and the bulge's wake.
  let cap = 1.0 - smoothstep(R0 - 0.16, R0 - 0.03, r);
  c += coldc * cap * (0.05 + 0.06 * pow(0.5 + 0.5 * sin(r * 120.0 - tt * 1.4 + phase * TAU), 8.0));
  c += mix(coldc, hotc, 0.4) * exp(-r * 13.0) * (0.35 + 0.25 * pulse * lock);
  c += mix(green, hotc, 0.5) * 0.12 * exp(-abs(r - R0 - 0.11) * 40.0) * (0.4 + 0.6 * seg);
  return c;
}

// Mode 2 — the tail: stretched field lines, the plasma sheet river, a reconnection X-point.
fn storm_layer(p: vec2f, tt: f32, phase: f32, bass: f32, mid: f32, treb: f32, pulse: f32, lock: f32, energy: f32, bar: f32, warp: f32, hotc: vec3f, coldc: vec3f) -> vec3f {
  let re = 0.055;
  let qe = p - vec2f(-0.62, 0.0);
  let rr = length(qe) + 0.0001;
  let kx = 1.0 + (1.8 + 1.4 * warp) * smoothstep(0.0, 0.7, qe.x);
  let q = vec2f(qe.x / kx, qe.y * (1.0 + 0.25 * smoothstep(0.0, 0.6, qe.x)));
  let ls = lshell(q);
  let le = ls.x / re;
  let sn = ls.y;
  let th2 = atan2(abs(q.x), q.y);
  let v = (le - 1.0) * 7.5;
  let line = pow(0.5 + 0.5 * cos(v + 0.2 * sin(tt * 0.6) + bar * 1.2), 9.0 - 3.0 * treb);
  let flow = pow(0.5 + 0.5 * sin(th2 * 10.0 - tt * (1.8 + 3.0 * mid) + le * 1.2), 4.0);
  let lcol = mix(coldc, hotc, smoothstep(1.5, 6.0, le));
  var c = lcol * line * (0.30 + 0.70 * flow) * (0.55 + 0.5 * energy) * smoothstep(0.07, 0.3, sn) * smoothstep(re, re * 1.4, rr);
  // Reconnection X-point: migrates tailward every beat. The plasma sheet opens a dark cavity
  // around it; two X arms and vertical jets flash on the beat.
  let dx = vec2f(qe.x - (0.16 + 0.34 * phase), qe.y);
  let xcav = exp(-length(vec2f(dx.x * 1.2, dx.y * 3.4)) * 14.0);
  // Plasma sheet: the hot river of the tail, turbulent, breathing with the bass.
  let fl = fbm(vec2f(qe.x * 1.8 - tt * (0.5 + 0.9 * mid), qe.y * 5.0), 3);
  let h = 0.040 + 0.045 * bass + 0.018 * sin(qe.x * 8.0 - tt * 2.0 + bar * TAU);
  let sheet = exp(-pow(qe.y / h, 2.0)) * smoothstep(0.02, 0.16, qe.x) * (0.25 + 0.95 * fl) * (1.0 - 0.70 * xcav);
  c += mix(hotc, vec3f(1.0), 0.35) * sheet * (0.55 + 0.5 * energy);
  let xg = exp(-length(vec2f(dx.x * 1.1, dx.y * 3.0)) * 20.0);
  let jet = exp(-abs(dx.x) * 80.0) * exp(-abs(dx.y) * 7.0);
  let arm = abs(abs(dx.y) - 0.34 * abs(dx.x));
  let xarms = exp(-arm * 95.0) * exp(-abs(dx.x) * 4.5);
  c += mix(hotc, vec3f(1.0), 0.5) * (xg * 0.45 + jet * 0.55 + xarms * 0.75) * (0.30 + 0.85 * pulse * lock);
  // Tailward dust stream.
  let g = vec2f(qe.x * 22.0 - tt * (5.0 + 5.0 * mid), qe.y * 52.0);
  let cell = floor(g);
  let hh = hash12(cell);
  let fp = fract(g) - 0.5;
  let dust = exp(-dot(fp, fp) * 36.0) * step(0.90, hh);
  c += mix(coldc, vec3f(1.0), 0.4) * dust * (0.35 + 0.4 * treb) * smoothstep(0.0, 0.2, qe.x);
  // Earth limb at the left edge.
  let limb = exp(-abs(rr - re) * 60.0) * (1.0 - smoothstep(re - 0.004, re + 0.004, rr));
  c += coldc * limb * 0.9;
  return c;
}

fn shade(uv: vec2f, px: vec2f) -> vec4f {
  let t = frame.time;
  let p = aspect_uv(px);
  let hotc = srgb_to_linear(params.hot);
  let coldc = srgb_to_linear(params.cold);
  let darkc = srgb_to_linear(params.abyss);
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
  let c0 = field_layer(p, tt, phase, bass, mid, treb, pulse, lock, energy, bar, params.warp, hotc, coldc, darkc);
  let c1 = aurora_layer(p, tt, phase, bass, mid, treb, pulse, lock, energy, bar, params.warp, hotc, coldc);
  let c2 = storm_layer(p, tt, phase, bass, mid, treb, pulse, lock, energy, bar, params.warp, hotc, coldc);
  let c = select(select(c0, c1, params.mode == 1u), c2, params.mode == 2u);
  let r0 = length(p);
  var col = darkc * (0.55 + 0.45 * exp(-r0 * 1.6));
  col += c * params.gain;
  // Stars, hidden where the magnetosphere already glows.
  let hide = clamp(luma(c) * 2.5, 0.0, 1.0);
  col += vec3f(starfield(p, tt)) * mix(coldc, vec3f(1.0), 0.55) * 0.55 * (1.0 - hide);
  col *= 1.0 - 0.35 * smoothstep(0.42, 0.85, r0);
  let m = col / (1.0 + col * 0.45);
  let outc = linear_to_srgb(clamp(m, vec3f(0.0), vec3f(1.0)));
  return vec4f(clamp(outc + vec3f(grain(px, 0.008)), vec3f(0.0), vec3f(1.0)), 1.0);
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
