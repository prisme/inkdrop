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
// @shader name("Copper Bars") tags(demoscene, copper, animated)
// @about("Amiga copper raster bars and Kefrens ribbons: the 1986 copper list, replayed by bass, mid and the beat.")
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
  // @folder("Copper")
  // @range(0, 2) step(0.01) default(1) label("Gain")
  gain: f32,
  // @enum(kefrens, raster, spectrum) default(kefrens)
  mode: u32,
  // @range(0.2, 2.5) step(0.01) default(1) label("Warp")
  warp: f32,
  // @color default(#ff7a1f) label("Copper")
  hot: vec3f,
  // @color default(#ffe6b0) label("Flare")
  cold: vec3f,
  // @color default(#0a0507) label("Abyss")
  abyss: vec3f,
}

fn ramp(v: f32, hotc: vec3f, coldc: vec3f, darkc: vec3f) -> vec3f {
  let a = mix(darkc * 1.4, hotc, smoothstep(0.0, 0.55, v));
  return mix(a, coldc, smoothstep(0.62, 1.0, v));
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
  let beat = clamp(params.beat, 0.0, 1.0);
  let level = clamp(params.level, 0.0, 1.0);
  let tempo = clamp(params.tempo, 0.0, 1.0);
  let phase = clamp(params.phase, 0.0, 1.0);
  let bar = clamp(params.bar, 0.0, 1.0);
  let lock = smoothstep(0.0, 0.06, tempo);
  let drive = 1.0 + (tempo - 0.5) * 0.9 * lock;
  let pulse = pow(0.5 + 0.5 * cos(phase * TAU), 4.0);
  let energy = 0.30 * bass + 0.34 * mid + 0.20 * treb + 0.16 * level;
  let tt = t * drive;
  let r0 = length(p);
  var col = darkc * (0.5 + 0.6 * exp(-r0 * 1.8));

  // Vertical bars: 16 columns across the short side.
  let gx = (p.x + 0.8) * 10.0;
  let bi = floor(gx) - 8.0;
  let f = fract(gx) - 0.5;
  let yb = -0.30;
  // Kefrens ribbon (mode 0): bars centred on a travelling double sine, one phase per bar.
  let kp = bi * 0.42;
  let kcy = 0.19 * sin(kp + tt * 1.2) + 0.07 * sin(kp * 1.9 - tt * 0.8 + bass * 2.4);
  let khh = 0.055 + 0.060 * mid + 0.030 * bass + 0.020 * pulse * lock;
  let top_k = kcy + khh;
  let bot_k = kcy - khh;
  // Spectrum bars (mode 2): three band lobes across the columns, jittered per bar.
  let u = (bi + 8.5) / 16.0;
  let e1 = exp(-pow((u - 0.20) * 5.0, 2.0));
  let e2 = exp(-pow((u - 0.52) * 4.6, 2.0));
  let e3 = exp(-pow((u - 0.84) * 5.4, 2.0));
  let env = bass * e1 + mid * e2 + treb * e3;
  let jit = 0.35 + 0.65 * hash11(bi * 1.73 + 9.5);
  let top_s = yb + 0.05 + (env * jit * 0.62 + 0.10 * beat) * (0.55 + 0.45 * level);
  let top = select(top_s, top_k, params.mode == 0u);
  let bot = select(yb, bot_k, params.mode == 0u);
  let edge = 1.0 - smoothstep(0.33, 0.45, abs(f));
  let height = max(top - bot, 0.001);
  let vv = clamp((p.y - bot) / height, 0.0, 1.0);
  let inside = edge * step(bot, p.y) * step(p.y, top);
  // Kefrens bars glow from their centre line, spectrum bars climb from the floor.
  let gv = select(vv, 1.0 - abs(vv * 2.0 - 1.0), params.mode == 0u);
  let grad = ramp(gv, hotc, coldc, darkc) * (0.72 + 0.62 * gv);
  let tip = coldc * exp(-abs(vv * 2.0 - 1.0) * 14.0) * 0.55;
  // Floor reflection: mirror about the baseline, with a ripple that scales with mid.
  let my = 2.0 * yb - p.y;
  let my2 = my + 0.010 * sin(p.y * 34.0 + tt * 2.2) * (0.35 + mid);
  let vr = clamp((my2 - bot) / height, 0.0, 1.0);
  let inref = edge * step(yb - 0.36, p.y) * step(p.y, yb) * step(bot, my2) * step(my2, top);
  let refl = ramp(vr, hotc, coldc, darkc) * exp(-(yb - p.y) * 8.0) * 0.55;
  let vertical = (grad + tip) * inside * (0.55 + 0.55 * energy) + refl * inref * (0.5 + 0.4 * level);

  // Raster copper bars (mode 1): 9 horizontal bars drifting on a per-row sine.
  let gy = (p.y + 0.5) * 9.0;
  let ri = floor(gy);
  let rf = fract(gy) - 0.5;
  let cy = 0.24 * sin(ri * 0.9 + tt * 1.4 + bass * 1.6) + 0.08 * sin(ri * 1.7 - tt * 0.9);
  let th = 0.16 + 0.08 * mid + 0.06 * pulse * lock;
  let rd = (rf - cy) / th;
  let rv2 = clamp(1.0 - abs(rd), 0.0, 1.0);
  let rmask = step(abs(rd), 1.0) * (1.0 - smoothstep(0.82, 1.0, abs(rd)));
  let rast = ramp(rv2, hotc, coldc, darkc) * (0.55 + 0.7 * rv2) * rmask * (0.6 + 0.5 * energy);

  let outv = select(vertical, rast, params.mode == 1u);
  col += outv * params.gain;
  col += hotc * beat * 0.10 * exp(-r0 * 1.4) * params.gain;
  // Per-bar copper drift: a slow diagonal shimmer, then CRT scanlines and vignette.
  col += coldc * 0.05 * (0.5 + 0.5 * sin(p.x * 3.0 + p.y * 4.0 + tt * 0.4 + bar * TAU)) * exp(-r0 * 2.0);
  col *= 0.88 + 0.12 * sin(px.y * PI);
  col *= 1.0 - 0.42 * smoothstep(0.30, 0.70, r0);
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
