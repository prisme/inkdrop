<p align="center">
  <img src="docs/banner.png" alt="INKDROP — an audio-reactive ink drop written in Blood" width="100%">
</p>

<p align="center">
  <a href="https://audio-reactive-webgpu.jeremy-saintprix.workers.dev"><b>▶ Play it in the browser</b></a>
  &nbsp;·&nbsp;
  <a href="docs/x-demo.mp4"><b>🎬 15-second demo video (sound on)</b></a>
  &nbsp;·&nbsp;
  <a href="#built-with-blood"><b>Built with Blood</b></a>
</p>

<p align="center">
  <img alt="Blood 0.0.27" src="https://img.shields.io/badge/Blood-0.0.27-e01e32?style=flat-square">
  <img alt="DSP: wasm32" src="https://img.shields.io/badge/DSP-wasm32-f3efe6?style=flat-square">
  <img alt="WebGPU · WGSL" src="https://img.shields.io/badge/render-WebGPU%20%C2%B7%20one%20WGSL%20shader-9c938d?style=flat-square">
  <img alt="no AudioWorklets" src="https://img.shields.io/badge/audio%20path-no%20AudioWorklets-e01e32?style=flat-square">
  <img alt="runs on an iPhone" src="https://img.shields.io/badge/runs%20on%20iPhone-60%20fps-f3efe6?style=flat-square">
</p>

# INKDROP

**A drop of blood-red ink hangs in the dark, swells with the low end of the music and throws a ring on
every beat — printed dot by dot, on a 2 px halftone cell, in Blood's red / white / black.** A spectral
analyser written in [Blood](https://blood-lang.org) (compiled to wasm32) plus a tempo tracker feed
**one** WGSL shader on WebGPU through a **112-byte uniform**.

**▶ Play:** <https://audio-reactive-webgpu.jeremy-saintprix.workers.dev> — click the red *Play the demo*
plate (Chrome/Edge 113+ or Safari 26+; also runs on iPhone). Source: this repo, `main`.

| | |
| :---: | :---: |
| ![drop mode](docs/readme-drop.png) | ![storm mode](docs/readme-storm.png) |
| **`drop`** — the drop and one wavefront per beat that breaks into stipple | **`storm`** — a field of halftone globes, each column listening to its band |
| ![fracture mode](docs/readme-fracture.png) | ![the app](docs/readme-app.png) |
| **`fracture`** — log-polar cracks running outward with the beat | the app: demo playing · About · controls · Features · Stats |

<p align="center">
  <img src="docs/readme-iphone.png" alt="INKDROP on an iPhone (390×844)" width="300">
  <br><sub>iPhone 390×844 · no AudioWorklet in the audio path · Mic tab hidden on iOS</sub>
</p>

## Highlights

- **Blood → wasm DSP** — Hann FFT 2048 (ring 4096, hop 1024), 3 bands, 7 features (level, bass, mid,
  treble, beat, flux, centroid), onset cooldown (`src/dsp/analyzer.blood`), exported through
  `ar_new / ar_push / ar_frame / ar_free` (`src/dsp/bridge.blood`).
- **Tempo on the main thread** — `EnvelopeTempo` (onset-novelty autocorrelation, 120 BPM prior,
  stability gate) locks the bpm in ~8 s and drives `tempo / phase / bar`. **No AudioWorklet anywhere
  in the audio path**: a 2048-frame ScriptProcessorNode taps the bus for analysis, the sound itself
  is never touched.
- **One shader, three modes** — drop · storm · fracture, written as `.blood`
  (`src/shaders/inkdrop.blood`) and generated to WGSL + JSON by `src/tools/gen.blood`. Ordered dither
  (bayer8 / ign), 2 px print cell, straight-sRGB inks `#dc1f3a` · `#f4ede4` · `#0a0a0a`.
- **112-byte uniform** — 10 audio lanes, `gain` (ink gain, 0–2), `mode`, `warp` (plate swirl,
  0.2–2.5), 3 colours. `gain` / `warp` sliders are live: denser/sparser dither, swirled plate.
- **5 beat-locked presets** — 60-beat seamless loops cut on a kick, RMS-normalised: Thomas Muller
  remix · Dustempo · Horizon · Metaphase 2 · Dessert leaves, each entering the mode it looks best in.
- **Verified, not assumed** — GPU (Dawn via vgpu) vs the Blood CPU reference: 3/3 states within
  2/255; 4 contract tests; `blood lint` clean; 60 fps on an iPhone; iOS emulation 390×844 with no
  horizontal scroll.

## Quick start

```sh
./build.sh                                 # blood check + test, gen web/shaders/*, dsp.wasm, smoke test, vgpu parity
python3 -m http.server 8791 --directory web
# open http://127.0.0.1:8791/  (Chrome/Edge 113+ or Safari 26+ for WebGPU)
```

Click the red **“Play the demo”** plate — or a track preset, the Mic tab (desktop only), or drop an
audio file.

**Deep dive:** [Aesthetic](#the-blood-aesthetic--red--white--black) ·
[Uniform](#uniform-contract-112-b-unchanged) · [Pipeline](#pipeline) ·
[Getting started](#getting-started) · [iPhone / iOS](#iphone--ios-safari-26-webgpu) ·
[Built with Blood](#built-with-blood) · [Debugging the audio](#debugging-the-audio-on-a-phone) ·
[Live](#live--cloudflare-workers-static-assets) · [Blood 0.0.27 notes](#blood-0027--what-to-know-v1-recap) ·
[Tree](#tree-v2) · [References](#references)

---

<details>
<summary><b>What is v2 — and where are the 7 v1 scenes?</b></summary>

**v2 replaces the 7-scene library with this single piece.** The seven v1 scenes are archived in
`archive/shaders/` (+ git history) — they are no longer compiled or served. Built with
**[Blood](https://blood-lang.org)** — [anomalyco/blood](https://github.com/anomalyco/blood) ·
[@blood_lang](https://x.com/blood_lang) · Blood 0.0.27.

</details>

The rest of this file is the full engineering record: the aesthetic spec, the pipeline, the iOS audio
history, and every verification behind the claims above.

## The Blood aesthetic — red / white / black

Taken from `anomalyco/blood` (`site/` folder): tokens in `site/builder/styles.css`, constants and
helpers of the finale shader `site/requiem/req_gpu_shaders.blood`, the OG card `site/card.png`, the
drum machine still `site/beat-still.png`, a capture of the blood-lang.org hero.

| role | hex | token / shader |
| --- | --- | --- |
| page background | `#0b0909` (`#0a0a0a` in the shader) | `--bg` / `BG` |
| panel | `#131010` · line `#2b2424` | `--surface` / `--line` |
| dark wine | `#1e0308` | `WINE_D` |
| wine | `#3d0610` | `WINE` |
| **blood red** | `#e01e32` (`#dc1f3a` in the shader) | `--accent` / `RED` |
| ember | `#ff4254` (`#f75c40` in shader) | `--ember` / `EMBER` |
| bone (paper white) | `#f3efe6` (`#f4ede4`) | `--ink` / `BONE` |
| secondary text | `#9c938d` | `--muted` |

Never pure white, never a smooth gradient: red is the accent (active tab, links, black-on-red chips,
hatched bars), white is warm, black is warm. Type: extra-bold condensed for the wordmark (`Anton` →
Impact as fallback for `OpenMono UC`), lowercase mono for body copy (`OpenMono Kinky` →
`ui-monospace`/SF Mono), spaced uppercase labels.

**The shader recipe** (ported into our WGSL subset):

```
ink(cov, th)  = step(th, cov)                      // ink or no ink: a hard dot, no smooth glow
lay(a, col, k) = mix(a, col, clamp(k, 0., 1.))     // stack one ink
by = bayer8(grid) · ig = ign(center + 0.37)        // ordered dither + interleaved gradient noise
```

- **2 CSS px print cell** (`cell = 2 · frame.dpr`): every pixel is one dot of the screen →
  `grid = floor(px / cell)`, the scene is evaluated at the centre of the cell.
- **layers**: `wine → red → bone` (+ `wineD`, `ember`) laid with `ink(coverage, threshold)` in that
  order; the drop body is a hard ink in its heat colour.
- **the drop** = `sd_drop` (bulb + tip, tangents — same construction as the finale's `sdDrop`),
  swells with `bass` + pulse (`throb = 1 + 0.22·pulse·lock + 0.10·bass`).
- **halo / corona** = dithered `exp(-sd/…)`, **never over the silhouette**; thickens on the beat.
- **wavefront** (one per beat): `rs = 0.085 + 0.50·phase`, razor ring `1 - smoothstep(0.0015,
  0.0075, |sd - rs|)`, bone crest → **breaks into stipple** as `fade = 1 - phase` decays.
- **motes** = cell hash (0.3 %) in an annulus band, ember colour, density ∝ `treble`.
- **storm**: 7×7 sphere grid (3×3 loop), each column listens to its band (bass left, treble right),
  shading `lit = dot(n, L)`, red body in halftone, bone cap `lit⁹`; the field turns one cell per bar.
- **fracture**: log-polar space (`u = angle/2π·24`, `v = log(r)·4.2`), hairline cracks on cell walls
  with 20 % of cells empty, `lead = 0.20 + 0.55·phase·(…)` → they run with the beat, white-hot tip,
  broken into stipple.
- **paper**: `grain(px, 0.035)` + vignette `1 - 0.45·smoothstep(0.30, 0.85, |p|)`; straight sRGB
  output (no tonemap: the inks stay exact — `#dc1f3a`, `#f4ede4`, `#0a0a0a`).
- `bar`: the drop stays upright (a ±5.7° sway); the plate around it turns (wavefront dither, storm
  field, cracks, motes).

## Uniform contract (112 B, unchanged)

`level, bass, mid, treble, beat, flux, centroid, tempo, phase, bar` (10 f32), then `gain` (ink gain,
0–2), `mode` (u32: 0 drop · 1 storm · 2 fracture), `warp` (plate swirl, 0.2–2.5), and 3 colours
`hot` `#dc1f3a`, `cold` `#f4ede4`, `abyss` `#0a0a0a`. Same WebGPU host as v1: `?scene=inkdrop` is still a valid deep link. Track presets
pick the mode and the moment: **Thomas Muller remix → storm** (first, from 0:00) · **Dustempo → storm**
(340 s, peak bass) · **Horizon → drop** (86 s, clean drop + halo) · **Metaphase 2 → fracture** (128 s,
the crack web — the 86 s web looked as good but its novelty was too weak to lock a tempo) · **Dessert leaves → fracture** (150 s, the widest cracks).

## Pipeline

```
mic / file / m4a preset ─► AudioContext ─┬─► bus ─► master (volume) ─► output                   (sound)
                                         │      └─► ScriptProcessorNode tap ─► ar.gen → dsp.wasm  (7 features)
                                         └─► EnvelopeTempo (main thread): novelty → bpm + onsets → PLL
dsp.wasm (Blood, spectre) ──ar_frame──► 10 monitors + params ──► 112 B uniform ──► WGSL (inkdrop) ─► WebGPU
```

DSP unchanged since v1 (`src/dsp/analyzer.blood`: Hann FFT 2048, ring 4096, hop 1024, 3 bands
30–220 / 220–1800 / 1.8–9 kHz, −60 dB floor, onset cooldown 130 ms, 7 features); `tempo/phase/bar`
come from the `web/tempo.js` PLL fed by `EnvelopeTempo` (main-thread novelty autocorrelation over the
tap blocks). The vendored `realtime-bpm-analyzer` 6.3.1 and `tap-worklet.js` stay only for
`debug.html` (they are AudioWorklets — see the iOS notes below). Host: `web/index.html` (Blood HUD:
drop wordmark + `BLOOD`, chips, red-underlined tabs, hatched bars, scrims), `web/app.js`,
`web/tempo.js`. `#diag` shows `running · 48000 Hz · base 21 ms` and `#diagTap` `tap N blocks · decode
N ms`; `window.__ar` exposes `snapshot()`, `playSong(id)`, `features`, `pump(n)`, etc.

## Getting started

```sh
./build.sh                       # blood check + test, gen web/shaders/*, dsp.wasm, wasm smoke, PNG, vgpu
python3 -m http.server 8791 --directory web
# open http://127.0.0.1:8791/ in Chrome/Edge 113+ or Safari 26+ (WebGPU)
```

Click the red **“Play the demo”** plate in the middle of the canvas (= Demo source: 4-on-floor kick,
hats, saw bass, pad; first click = AudioContext + gesture) — the plate comes back on Stop — or a tab
(Demo · Mic · File · Sound mutes the output — **Mic is removed on iOS**, see v2.17), a track preset, or drop a file.

![Play plate at boot](docs/shot-play.png)

The bottom bar is ordered **About · controls · Features · Stats** (v2.17): About is its own first
panel and is **open by default** (`<details open>`, red `−`/`+`), Features is open by default too, and
Stats is the last block, closed (`+`) until tapped. About: a plain-language sentence first, then the
technical detail (Blood → wasm DSP, tempo tracker, WGSL shader, 3 modes, links to the repo and
anomalyco/blood) — `docs/shot-order-desktop.png`, `docs/shot-order-iphone.png`.

**Gain & warp sliders (v2.18)**: since v2 the `gain` / `warp` uniform lanes were carried but never read
by the inkdrop shader (the sliders did nothing). Now `gain` (0–2) is the **ink gain**: it multiplies
every coverage (mode + halo/corona) before the dither threshold → sparser or denser dots; `warp`
(0.2–2.5) swirls the plate around the drop, a radius shear
`relw = rot2(rel, (warp − 1)·1.6·clamp(r, 0, 0.9))` passed to storm/fracture and the wavefront
segments — the drop silhouette and its halo keep using the unwarped `rel`, so the drop never smears.
Both at 1.0 reproduce the CPU reference exactly (vgpu parity 3/3, mean 0.005/255).
`docs/shot-gain-warp.png`: drop gain 0.4/1/2 · storm warp 0.5/1/2 · fracture warp 0.5/1/2.
Verified in-app: frozen scene, `pump(3)` — canvas mean R 76.2 at gain 1 → 18.2 at gain 0 (halo/ring
gone, drop only).

**Focus**: when the tab or the window loses focus (`window blur`, hidden `visibilitychange`), the
scene **and the sound** stop — `pauseScene()` cancels the pending tick (no rAF, no GPU work) and
suspends the AudioContext (`pauseAudioForFocus()` → `ctx.suspend()`; the source keeps its position —
a pause, not a Stop, and no “sound paused” banner since it is intentional). On return (`focus`,
visible tab) `resumeScene()` resumes the context (`resumeAudioForFocus()`) and restarts the loop (dt
re-based). A tab opened in the background starts paused; `__ar.scenePaused` / `__ar.audioFocusPaused`
expose the state and `__ar.pump(n)` forces a frame even while paused. Verified: blur → `audioState
suspended`, `audioFocusPaused true`, blocks 210→210, frames 132→132, banner empty; focus → running,
blocks 259→320, frames 156→180, `song:muller` kept, `bpm 120`; hidden/visible same.

**Stats card** (`section.stats#meta`, a `<details class="fold">` closed by default and the **last** block of the bottom bar; Features is the same fold but open by default: red `+` turns into `−`): `fps` (window average, frame time, window minimum), `render`
(resolution, adaptive quality, dpr, GPU), `bpm` (locked bpm + exact / conf / phase / bar), `audio`
(context state, sample rate, base latency, “tap to resume” warning) and `tap` (worklet blocks, decode
ms, or the worklet error). Top-right on desktop; in the flow under the wordmark on phones (visible on
mobile now) — `docs/shot-stats.png`, `docs/shot-iphone-stats.png`. `snapshot()` adds `fps`, `fpsMin`,
`frameMs`.

**One source at a time (v2.8)**: every source request (track, Demo, Mic, File, Stop) bumps
`sourceEpoch`; async flows capture it and abort after their awaits if a newer request superseded them
(`if (epoch !== sourceEpoch) return`), the decode is de-duplicated per track (`songCache.pending`),
and `stopSource()` runs again right before `src.start()`. Without that, two quick taps decoded twice
and **both `AudioBufferSourceNode`s started** — the same music playing twice, overlapping, with the
first one leaked (only the last cleanup was kept). Verified: 3 taps during a 400 ms simulated decode
→ 1 start (`song:muller`, `startedSources: 1`); `__ar.startedSources` is in `snapshot()`.

Tools: `blood run ar.gen.main` (WGSL + 3 CPU states), `node tools/vgpu_render.mjs [--write]` (Dawn
GPU vs CPU reference), `node tools/vgpu_modes_sheet.mjs` (3-mode sheet), `node tools/vgpu_frame.mjs
inkdrop 1 0.8 out.png` (one frame at a given phase), `npm run songs` (beat-aligned 60-beat seamless loops, AAC 96 kbps mono ~340–366 KB, RMS-normalised),
`npm run deploy`.

## iPhone / iOS (Safari 26+, WebGPU)

Two layouts: ≥ 760 px = HUD layered over the canvas; < 760 px = 16:10 canvas on top, panels flow
below, the page scrolls (390×844 emulation: `scrollWidth 390`, 780×488 px canvas at DPR 3, no
overflow).

- **viewport**: `viewport-fit=cover` + `env(safe-area-inset-*)`, `100dvh`,
  `apple-mobile-web-app-capable`, `theme-color #0b0909`, 180 px icon (halftone drop),
  `touch-action: manipulation`, buttons ≥ 40 px, slider thumbs 20×22 px.
- **iOS audio**: `navigator.audioSession.type = 'playback'` (the ringer switch no longer mutes it),
  `AudioContext.resume()` **synchronously in the gesture** before any `await` + a 1-sample silent
  buffer played in the gesture (classic unlock), auto-resume on `visibilitychange` / `pointerdown`,
  banner “Sound paused — tap to resume”.
- **Mic tab hidden on iOS (v2.17)**: `getUserMedia` never worked there (Safari refuses it in
  standalone and the prompt cannot be retried from the page) → the Mic button is removed at boot on
  iOS (`/iP(hone|ad|od)/` UA or MacIntel with touch) and wherever `navigator.mediaDevices.getUserMedia`
  is missing. Verified with the iPhone UA: tabs = Demo · File · Stop · Sound; desktop keeps Mic (4
  tabs). Also v2.17: bottom bar order About → controls → Features → Stats, About and Features open
  by default, Stats closed and last.
- **no AudioWorklet at all (v2.14)** — the decisive fix: on the phone `?worklet=0` (no tap worklet,
  no realtime-bpm-analyzer worklet) was the only clean configuration, so every worklet left the
  graph. The analysis tap is now a **`ScriptProcessorNode`** (main thread, 2048-frame blocks): a
  main-thread hitch can delay the features, **never the audible path** (`sources → bus → master →
  destination`; the tap hangs off the bus into a gain-0 sink). Tempo comes from `EnvelopeTempo`
  (`web/tempo.js`): 140 Hz low-pass, 512-sample sub-block energy, half-wave rectified novelty,
  autocorrelation over lags 0.333–0.75 s, mild 120 BPM prior (so sparse sections do not lock on the
  half-tempo peak), parabolic peak, stability gate (3 of 4 candidates within 1.5 BPM). Onsets above
  `max(0.25, 6× running mean)` become PLL kicks. Verified: locks in ~8 s — dustempo 119.5, atum
  120.5, muller 119.8 BPM; synthetic 120/124/90/150/132 all within ±0.5. `?worklet=0` still skips
  the tap (no features/tempo). History: v1 decoupled the sound from the worklet (bus → master vs
  bus → worklet → gain 0), v2.14 removed the worklet entirely.
- **presets authored around their visual result (v2.15)**: the presets are now cut where the inkdrop
  mode looks strongest, from the author's own tracks (Ghost Rythm, Alyotis, ATUM, CYCLE OF SOUND,
  First Cycle…). Process: convert to 16-bit mono WAV
  (`afconvert -f WAVE -d LEI16@44100 -c 1`), scan structure (`tools/track_structure.mjs`: level / bass
  / treble per 0.25 s, storm/quiet/treble hotspots), render 6 s contact sheets of 24 track×moment×mode
  candidates with the real analyser (`tools/vgpu_audio_frames.mjs`, `preview/cand/`), judge the
  sheets, keep five. Each preset: start **aligned on a kick** (strongest 140 Hz-band onset within
  ±1.2 s of the target), length **60 beats at the measured BPM** (120.02 / 120.03 / 122.06 / 125.00 /
  124.99 → 30.00 / 29.99 / 29.49 / 28.80 / 28.80 s), **RMS-normalised to −12 dBFS** (peak 0.97 wins:
  dessert lands at −18.3), 0.25 s tail-into-head crossfade. Final sheets rendered from the encoded
  m4a (`preview/final/`): muller storm · dustempo storm · horizon drop · metaphase fracture · dessert
  fracture. The old `atum` preset (ATUM remix of Dustempo — the same mix as `dustempo`) is gone,
  replaced by three distinct tracks. `#songs` wraps to a second line now that there are five buttons.
- **seamless preset loops (v2.12)**: the 30 s presets used to fade 0.35 s in and out, so every loop
  dropped to silence and came back ("chopped" every 30 s). `make_song_presets.py` now cuts **without
  any fade** and crossfades the *continuation* of the track (the audio past 30 s) into the head over
  `--xfade 0.25` s (`a[i] = raw[n+i]·(1−g) + raw[i]·g`), so the wrap is continuous. Verified on the
  decoded buffers: duration 30.000 s, head RMS ≈ body RMS (0.50 vs 0.51 on muller), seam jump
  0.003–0.010 vs typical sample step 0.06–0.20. Order of the buttons now follows the manifest:
  Thomas Muller remix, Dustempo, ATUM remix (v2.15: Thomas Muller remix, Dustempo, Horizon, Metaphase 2,
  Dessert leaves).
- **light on the phone (v2.5)**: presets cut to **30 s AAC 96 kbps** (~360 KB, ~5.8 MB PCM instead of
  8.6), **prefetched as raw bytes at boot**; decoded on demand while the render loop is **held**
  (`holdScene()` → `cancelTick()`, no GPU work while the decoder runs: it no longer competes with
  WebGPU); `ensureAudio()` resolves as soon as the **audible bus** exists — the analysis tap attaches
  in the background (`attachAnalysis()`), so a slow or failed tap never delays playback; the last decoded buffer is cached (LRU 1, phone memory); banner `Loading …` /
  `Decoding …` while working; `ctx.resume()` is re-asserted right before `src.start()`;
  `__ar.decodeMs` reports the decode time (35–75 ms for a 30 s preset on this Mac). Verified:
  prefetch = 3 m4a at boot (356–365 KB); `holdScene()` → frames 50→50→50, `releaseScene()` → 72→92;
  Thomas Muller tap → `storm`, running, `decodeMs 36–74`, 348 blocks, `bpm 120`; `?worklet=0` → song
  playing with `busRms 0.098`, blocks 0.
- **light shader on phones (v2.11)**: the shader used to compute **all three modes for every pixel**
  (`select(select(dc, sc, mode==1), fc, mode==2)`: a 9-iteration blob loop + the cracks even in
  `drop`) — that pegged the phone GPU and starved the audio (choppy playback, worst on long tracks).
  `inkdrop.blood` now branches with `if (params.mode == 1u) … else if (… == 2u) …` so only the active
  mode runs. vgpu/Dawn benchmark at 780×488 (M4): drop **0.48 → 0.10 ms/frame** (×4.8), fracture
  0.38 → 0.11, storm 0.39 → 0.35. Also: phone DPR cap **1.5** (canvas 780×488 → 585×366) and the tap
  posts **2048-frame blocks** (half the messages/clones).
- **glitch-free on iOS (v2.6)**: buffer clipping on the phone was hardware underruns — the
  `interactive` latency hint asks for a tiny hardware buffer (Chrome: `baseLatency` 5.3 ms, 256
  frames). The context now uses **`latencyHint: 'playback'`** (`baseLatency` 21.3 ms, 1024 frames —
  4× the margin; `?latency=interactive|balanced|playback` A/Bs on a phone); the tap was then an
  AudioWorklet made zero-alloc per block, and is a ScriptProcessorNode since v2.14. `?worklet=0`
  rules the tap out if a click remains; `snapshot()` exposes `audioLatencyHint`, `baseLatency`,
  `outputLatency`.
- **phone diagnostic**: the Stats card (`#diag` + `#diagTap`) — `running · 48000 Hz · base 21 ms`
  and `tap N blocks · decode 37 ms` (or `suspended · … · tap to resume`, `tap failed (…)`).
  For a systematic isolation there is **`/debug.html`** (see “Debugging the audio on a phone”).
- **GPU**: dpr capped at 2, 1600 px width, adaptive quality (fps < 27 → ×0.875, climbs back above
  52), resume on `device.lost`.
- **Tested**: iPhone emulation 390×844 DPR 3 touch Safari-iOS UA (local Metal browser) — boot, play
  plate centred in the canvas (163×40 at (113,102)), tap → `demo`, `audio running`, 141 blocks,
  46.8 fps; tap Thomas Muller remix → `song:muller` / `storm`, `audio running`, 412 blocks, `bpm 120`
  (`docs/shot-iphone-play.png`, `shot-iphone.png`). **Not tested on a physical iPhone** (Xcode 27.1
  without a Simulator runtime here): to be confirmed on the device.

## Built with Blood

[Blood](https://blood-lang.org) is a systems language that compiles to native code and WebAssembly
([github.com/anomalyco/blood](https://github.com/anomalyco/blood), [@blood_lang](https://x.com/blood_lang),
[Kit Langton](https://x.com/kitlangton) / [Anomaly](https://x.com/anomalyco)). Version used here:
**0.0.27** (`~/.blood/bin`; upgraded from 0.0.24 on 2026-12-30 — `blood pkg update` moved the
`package.lock` pins to `refs/tags/v0.0.27`, `web/dsp.wasm` rebuilt 30 440 → 40 511 o after the
`tracks` symlink was moved out of the package, WGSL/JSON output byte-identical, vgpu 3/3). What is
written in Blood in this repo:

| `.blood` source | what it does |
| --- | --- |
| `src/dsp/analyzer.blood` | Hann FFT 2048, ring 4096, 3 bands, 7 features, onset cooldown |
| `src/dsp/bridge.blood` | the `ar_new / ar_push / ar_frame` ABI the browser calls |
| `src/dsp/analyzer_tests.blood` | DSP unit tests (`blood test`) |
| `src/shaders/inkdrop.blood` | the source of the WGSL fragment shader (3 modes, dither, inks) |
| `src/shaders/catalog.blood` | the 1-scene catalog served as JSON |
| `src/tools/gen.blood` | generates `web/shaders/*.wgsl` + `.json` + the 3 CPU reference PNG states |
| `src/tools/contract_tests.blood` | 4 contract tests (uniform layout, sRGB, WGSL markers, determinism) |
| `src/tools/probe.blood` | wasm probe used by `wasm_smoke` |

The host (WebGPU pipeline, audio graph, DOM) is plain JS (`web/app.js`) — Blood owns the DSP and the
shader/generator side. Build: `./build.sh` → `blood check`, `blood test -k contract`,
`blood run ar.gen.main`, wasm32 build of `src/dsp` → `web/dsp.wasm`, `vgpu` parity (GPU vs CPU ≤ 2/255).
Demo reel for posts: `docs/x-demo.mp4` (15 s, drop → storm → fracture, sound on), post drafts in
`docs/x-post.md`.

## Debugging the audio on a phone

**https://…workers.dev/debug.html** (direct URL; no longer linked from the About block since v2.19). It adds one layer at a time
and measures the signal objectively (a probe worklet in series on the audible path):

| # | test | what it isolates |
| --- | --- | --- |
| 1 | sine → speakers (raw) | device / context only |
| 2 | sine through bus → master | the app's two gain nodes |
| 3 | sine + tap worklet | our `ar-tap` AudioWorklet |
| 4 | sine + tap + bpm analyzer | the realtime-bpm-analyzer AudioWorklet |
| 5 | preset loop → speakers (raw) | m4a decode + `AudioBufferSourceNode` loop |
| 6 | preset through bus → master | the audible graph |
| 7 | preset + tap worklet | + `ar-tap` |
| 8 | preset + tap + bpm analyzer | full audio chain minus wasm/WebGPU |

Meters: ctx state, sample rate, base/output latency, **clock ratio** (Δ`currentTime`/Δwall, 1.000
healthy, < 0.97 = the context is not rendering), **main-thread stall** (worst 50 ms-tick gap, warn
> 100 ms), **probe: silence** (longest run of exact zeros in 250 ms, warn > 2 ms), **probe: max
step** (biggest sample jump = click), **probe: peak**; latency hint selector (`playback` default,
`balanced`, `interactive`), STOP, unlock. Then compare the real app: `/` · `/?worklet=0` ·
`/?latency=interactive` with the Stats fold open. The first test that crackles names the culprit
layer; the meters say whether it is the graph (silence/step), the context (clock) or the main
thread (stall). Result on the phone: tests 3/4/7/8 (any AudioWorklet) crackle, `?worklet=0` is
clean → v2.14 removed every worklet from the app.

## Live — Cloudflare Workers (static assets)

**https://audio-reactive-webgpu.jeremy-saintprix.workers.dev**

`wrangler.jsonc`: script-less worker, `assets.directory = "./web"`; `web/_headers`: `no-cache` for
HTML/JS/shader JSON, 1 h for `dsp.wasm`, 24 h for `songs/*` and `vendor/*`. Deploy: `npm run deploy`
(= `npx wrangler deploy`, wrangler 4.177 as a devDependency, local OAuth). Check: `curl -sI …/dsp.wasm`
→ `application/wasm`; `curl -s …/songs/index.json`. Known trap: a freshly published asset can stay
404/stale for a few minutes (`error code: 1042`) → re-run `npx wrangler deploy` (it only re-uploads
the changes). The edge can hold a URL for a day, and a stale `/songs/index.json` names removed files
(a phone then taps a 404 — silence): every asset URL in `app.js` carries `?v=BUILD` (manifests, song
files, `dsp.wasm`, scene json, worklets, the vendor ESM) — **bump `BUILD` on every deploy that changes
assets**; `web/_headers` also forces `no-cache` on `/songs/index.json`.

## Blood 0.0.27 — what to know (v1 recap)

Home-made WGSL subset: no user matrices/structs/arrays, `for` loops allowed within a shared budget of
256 iterations/fragment, `select()` instead of `if` inside expressions, no `mod()` → `%`; prelude:
`hash11/12/22/33`, `rot2`, `noise`/`fbm`/`voronoi`, `ign`, `bayer4`, `bayer8`, `grain(px, amount)`.
Blood: no `let mut`, `mut` at the call site, no imports, `@export` + `ffi: Ffi { symbols }`, fetch
`{cache:'no-store'}`; `blood test` on CPU renders can exceed 30 s → `BLOOD_TEST_TIMEOUT_MS=120000`
(already in `build.sh`). Lint: 0 findings.

## Tree (v2)

```
src/shaders/inkdrop.blood     the piece: INKDROP_WGSL (@shader, 16 params, 3 modes)
src/shaders/catalog.blood     count() = 1, id_at(0) = "inkdrop", source() = INKDROP_WGSL
src/dsp/, src/tools/          DSP + tests (unchanged from v1)
archive/shaders/              the 7 v1 scenes (no longer compiled; v1 listening notes are kept local)
web/                          index.html (Blood HUD, English), debug.html + probe-worklet.js (audio debug),
                              app.js, tempo.js, tap-worklet.js + vendor/ (debug.html only)
web/shaders/inkdrop.{json,wgsl}, web/shaders/index.json    (* generated by ar.gen.main)
web/songs/{dustempo,muller,atum}.m4a + index.json (scene inkdrop, modes 0/1/2)
preview/contact-sheet.png     3-state sheet (silence | drop | rich)
preview/modes-sheet.png       3-mode sheet (drop | storm | fracture)
docs/banner.png, readme-*.png     README banner + gallery (canvas-only frames from the live app)
docs/shot-*.png               older screenshots + docs/x-demo.mp4, docs/x-post.md
tools/                        vgpu (incl. vgpu_frame.mjs), analyze_track.mjs, make_song_presets.py…
```

## Versioning (git)

One commit per step (`type: summary`), green tree before each commit (`./build.sh`). v1: 7 scenes
(commits `6bd7d2e` → `a0872fc` + the iOS audio fix); **v2: this piece.**

## References

- https://blood-lang.org — official site · https://github.com/anomalyco/blood — source · https://x.com/blood_lang — @blood_lang (aesthetic, Requiem finale, beat machine; the language itself)
- `anomalyco/blood` → `site/builder/styles.css`, `site/requiem/req_gpu_shaders.blood`, `site/card.png`,
  `site/beat-still.png`, `pkg/shader/library.blood` (WGSL prelude: `bayer8`, `ign`, `grain`)
- `@blood_lang`, `@kitlangton` on X (Blood demos)
- vgpu (Vercel Labs) for headless GPU validation (Dawn/Metal)
- realtime-bpm-analyzer 6.3.1 (Apache-2.0) — licence in `web/vendor/realtime-bpm-analyzer.LICENSE.md`
  (used by `debug.html` only since v2.14)
