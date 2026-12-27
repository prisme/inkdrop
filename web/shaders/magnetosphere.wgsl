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
// @shader name("Magnetosphere") tags(hodgin, particles, additive, animated)
// @about("Homage to Robert Hodgin's Magnetosphere (the 2007 iTunes visualizer): five charges pull and push a field of glowing particles, each one listening to its own band of the spectrum.")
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
  // @enum(swarm, filaments, bloom) default(swarm)
  mode: u32,
  // @range(0.2, 2.5) step(0.01) default(1) label("Warp")
  warp: f32,
  // @color default(#ff7a3a) label("Hot")
  hot: vec3f,
  // @color default(#4dffc3) label("Cold")
  cold: vec3f,
  // @color default(#04060c) label("Abyss")
  abyss: vec3f,
}

// Charge k (0..4) position at time tt in the rotated frame. Charges 0, 2, 4 attract (+),
// charges 1, 3 repel (-). r scales the orbits (the Warp control).
fn chpos(k: f32, tt: f32, rot: f32, r: f32) -> vec2f {
  if k == 0.0 { return vec2f(sin(tt * 0.62 + rot + 0.30), cos(tt * 0.48 + rot + 1.10)) * 0.30 * r; }
  if k == 1.0 { return vec2f(sin(tt * 0.41 + rot + 2.40), cos(tt * 0.57 + rot + 0.20)) * 0.38 * r; }
  if k == 2.0 { return vec2f(sin(tt * 0.83 + rot + 4.00), cos(tt * 0.71 + rot + 2.90)) * 0.24 * r; }
  if k == 3.0 { return vec2f(sin(tt * 0.35 + rot + 1.20), cos(tt * 0.33 + rot + 4.40)) * 0.42 * r; }
  return vec2f(sin(tt * 1.10 + rot + 5.10), cos(tt * 0.95 + rot + 3.70)) * 0.18 * r;
}

// Displacement field: radial pull plus tangential swirl around each charge. Strengths follow
// the bands (bass -> attractors, treble -> repulsors, mid -> the middle pair) and the beat pulse.
fn flow_at(p: vec2f, tt: f32, rot: f32, warp: f32, bass: f32, mid: f32, treb: f32, pulse: f32, lock: f32) -> vec2f {
  let R = 0.55 + 0.45 * warp;
  let s1 = 0.55 + 0.75 * bass + 0.25 * pulse * lock;
  let s2 = 0.45 + 0.65 * treb + 0.25 * pulse * lock;
  let s3 = 0.40 + 0.55 * mid;
  let s4 = 0.35 + 0.45 * bass;
  let s5 = 0.30 + 0.45 * treb;
  var f = vec2f(0.0);
  let c1 = chpos(0.0, tt, rot, R);
  let d1 = p - c1;
  let g1 = exp(-dot(d1, d1) * 9.0);
  f += (d1 * 0.22 + vec2f(-d1.y, d1.x) * 0.32) * (s1 * g1);
  let c2 = chpos(1.0, tt, rot, R);
  let d2 = p - c2;
  let g2 = exp(-dot(d2, d2) * 7.0);
  f -= (d2 * 0.24 + vec2f(-d2.y, d2.x) * 0.26) * (s2 * g2);
  let c3 = chpos(2.0, tt, rot, R);
  let d3 = p - c3;
  let g3 = exp(-dot(d3, d3) * 12.0);
  f += (d3 * 0.20 - vec2f(-d3.y, d3.x) * 0.28) * (s3 * g3);
  let c4 = chpos(3.0, tt, rot, R);
  let d4 = p - c4;
  let g4 = exp(-dot(d4, d4) * 6.0);
  f -= (d4 * 0.22 - vec2f(-d4.y, d4.x) * 0.24) * (s4 * g4);
  let c5 = chpos(4.0, tt, rot, R);
  let d5 = p - c5;
  let g5 = exp(-dot(d5, d5) * 14.0);
  f += (d5 * 0.24 + vec2f(-d5.y, d5.x) * 0.32) * (s5 * g5);
  return f;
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
  let tt = t * drive;
  let rot = bar * TAU;
  let R = 0.55 + 0.45 * params.warp;
  // Displacement field here; the particle lattice is sampled in the warped space q = p + flow.
  let flow = flow_at(p, tt, rot, params.warp, bass, mid, treb, pulse, lock);
  let q = p + flow;
  // Screen density of the lattice = det(J) = 1 + div(flow): swarms light up where the field
  // gathers the particles (attractors), voids darken around the repulsors (finite differences).
  let e = 0.03;
  let dxp = flow_at(p + vec2f(e, 0.0), tt, rot, params.warp, bass, mid, treb, pulse, lock).x;
  let dxm = flow_at(p - vec2f(e, 0.0), tt, rot, params.warp, bass, mid, treb, pulse, lock).x;
  let dyp = flow_at(p + vec2f(0.0, e), tt, rot, params.warp, bass, mid, treb, pulse, lock).y;
  let dym = flow_at(p - vec2f(0.0, e), tt, rot, params.warp, bass, mid, treb, pulse, lock).y;
  let gather = clamp(1.0 + (dxp - dxm + dyp - dym) / (2.0 * e) * 0.55, 0.40, 2.60);
  let gs = select(select(30.0, 24.0, params.mode == 1u), 9.0, params.mode == 2u);
  let gw = q * gs;
  let cell = floor(gw);
  let fdir = flow / (length(flow) + 1e-4);
  let sz = select(select(0.32, 0.22, params.mode == 1u), 0.30, params.mode == 2u);
  let gsc = select(select(1.0, 0.95, params.mode == 1u), 0.72, params.mode == 2u);
  var col = vec3f(0.0);
  for (var j: i32 = -1; j <= 1; j += 1) { if (shaderIterationBudget >= 256u) { break; } shaderIterationBudget++; 
    for (var i: i32 = -1; i <= 1; i += 1) { if (shaderIterationBudget >= 256u) { break; } shaderIterationBudget++; 
      let gi = cell + vec2f(f32(i), f32(j));
      let h = hash22(gi + 5.17);
      let hr = hash12(gi * 1.71 + 9.3);
      // Each particle listens to its own slice of the spectrum: bass on the left, treble right.
      let u = clamp(0.5 + gi.x / (gs * 1.6), 0.0, 1.0);
      let e1 = exp(-pow((u - 0.20) * 3.4, 2.0));
      let e2 = exp(-pow((u - 0.52) * 3.0, 2.0));
      let e3 = exp(-pow((u - 0.84) * 3.6, 2.0));
      let e = bass * e1 + mid * e2 + treb * e3;
      let wmix = clamp((e2 * 0.55 + e3) / max(e1 + e2 + e3, 0.001), 0.0, 1.0);
      let pc = mix(coldc, hotc, wmix);
      // Restless rest position inside the cell, then the field decides where the particle shows.
      // Size, brightness and presence vary per particle (hash), which breaks the lattice look.
      let home = gi + 0.5 + (h - 0.5) * 0.9 + vec2f(sin(tt * (0.5 + hr * 0.9) + hr * 30.0), cos(tt * (0.45 + h.y * 8.0) + hr * 17.0)) * 0.20;
      let dv = gw - home;
      let szp = sz * (0.55 + 0.95 * hr);
      let g0 = exp(-dot(dv, dv) / (szp * szp));
      // filaments: stretch the dot along the field direction (anisotropic gaussian)
      let par = dot(dv, fdir);
      let perp = dot(dv, vec2f(-fdir.y, fdir.x));
      let g1 = exp(-(par * par) / 1.44 - (perp * perp) / 0.05);
      let gg = select(select(g0, g1, params.mode == 1u), g0, params.mode == 2u);
      let br = (0.14 + 1.65 * e) * (0.72 + 0.45 * beat) * gsc * gather * step(0.28, hr) * (0.55 + 0.95 * h.x);
      // additive blending: coloured body + white-hot core
      col += pc * gg * br + vec3f(1.0) * gg * gg * br * 0.55;
    }
  }
  // The five charges: white-hot cores with coloured halos (big additive orbs in bloom mode).
  let big = params.mode == 2u;
  let cs = select(0.013, 0.075, big);
  let hk = select(26.0, 6.5, big);
  let amp = select(1.0, 0.52, big) * (0.72 + 0.55 * pulse * lock);
  let c1 = chpos(0.0, tt, rot, R);
  let d1 = p - c1;
  let x1 = exp(-dot(d1, d1) / (cs * cs));
  col += coldc * (x1 * 1.5 + exp(-length(d1) * hk) * 0.25) * amp + vec3f(1.0) * x1 * x1 * 0.85 * amp;
  let c2 = chpos(1.0, tt, rot, R);
  let d2 = p - c2;
  let x2 = exp(-dot(d2, d2) / (cs * cs));
  col += hotc * (x2 * 1.5 + exp(-length(d2) * hk) * 0.25) * amp + vec3f(1.0) * x2 * x2 * 0.85 * amp;
  let c3 = chpos(2.0, tt, rot, R);
  let d3 = p - c3;
  let x3 = exp(-dot(d3, d3) / (cs * cs));
  col += coldc * (x3 * 1.5 + exp(-length(d3) * hk) * 0.25) * amp + vec3f(1.0) * x3 * x3 * 0.85 * amp;
  let c4 = chpos(3.0, tt, rot, R);
  let d4 = p - c4;
  let x4 = exp(-dot(d4, d4) / (cs * cs));
  col += hotc * (x4 * 1.5 + exp(-length(d4) * hk) * 0.25) * amp + vec3f(1.0) * x4 * x4 * 0.85 * amp;
  let c5 = chpos(4.0, tt, rot, R);
  let d5 = p - c5;
  let x5 = exp(-dot(d5, d5) / (cs * cs));
  col += coldc * (x5 * 1.5 + exp(-length(d5) * hk) * 0.25) * amp + vec3f(1.0) * x5 * x5 * 0.85 * amp;
  // Background, vignette, tonemap, grain.
  let r0 = length(p);
  let bg = darkc * (0.55 + 0.45 * exp(-r0 * 1.7));
  let outv = (bg + col * params.gain) * (1.0 - 0.30 * smoothstep(0.45, 0.90, r0));
  let m = outv / (1.0 + outv * 0.55);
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
