<p align="center">
  <img src="docs/banner.png" alt="INKDROP — an audio-reactive ink drop written in Blood" width="100%">
</p>

<p align="center">
  <a href="https://audio-reactive-webgpu.jeremy-saintprix.workers.dev"><b>Play it in the browser</b></a>
  &nbsp;·&nbsp;
  <a href="docs/x-demo.mp4">15-second demo video</a>
</p>

# INKDROP

A drop of blood-red ink hangs in the dark. It swells with the bass and throws a ring out on every
beat, all printed dot by dot on a two-pixel grid.

It's an audio-reactive WebGPU demo. A spectral analyser written in [Blood](https://blood-lang.org)
compiles to wasm32 and feeds its WGSL shaders through one 112-byte uniform.

Play: <https://audio-reactive-webgpu.jeremy-saintprix.workers.dev>. Click the red plate to start the
built-in loop. Desktop Chrome or Edge 113+, or Safari 26+; it runs on an iPhone too.

| | |
| :---: | :---: |
| ![drop mode](docs/readme-drop.png) | ![storm mode](docs/readme-storm.png) |
| drop: the drop and a wavefront per beat | storm: halftone globes, one frequency band per column |
| ![fracture mode](docs/readme-fracture.png) | ![the app](docs/readme-app.png) |
| fracture: cracks laid out in log-polar space, running with the beat | the app while the demo plays |

## What's in it

The analyser (`src/dsp/analyzer.blood`) is a Hann FFT of 2048 samples over a ring of 4096, with
three bands and seven features: level, bass, mid, treble, beat, flux, centroid. It exposes four
calls to JS: `ar_new`, `ar_push`, `ar_frame`, `ar_free`.

Tempo comes from `web/tempo.js` on the main thread, by autocorrelation of onset novelty. There is
no AudioWorklet in the audio path: a ScriptProcessorNode taps the bus and the sound itself is never
touched. That's what made it play cleanly on iOS.

The shader is `src/shaders/inkdrop.blood`. `src/tools/gen.blood` turns it into WGSL and a JSON
layout. Three modes: drop, storm, fracture. Ordered dither on a 2 px cell, flat sRGB inks
(`#dc1f3a`, `#f4ede4`, `#0a0a0a`). Two sliders: gain, for how much ink the music prints, and warp,
which swirls the plate around the drop.

Five presets ship with it, each a 60-beat loop cut on a kick: Thomas Muller remix and Dustempo for
storm, Horizon for drop, Metaphase 2 and Dessert leaves for fracture. Picking one also sets the mode.

A second scene, **ORB** (`src/shaders/orb.blood`), is the "self-lit shape unit" of terne's
ORB-117/16 (cuts 05 and 02) rewritten for audio: white additive light on black, no dither, the same
112-byte uniform. Two modes: *knot* — a 3:4:5 Lissajous curve in a thin glowing tube whose highlight
sweeps the curve once per beat (tube width ← level, tilt ← bass, shape ← mid, dust ← treble) — and
*contour* — the level sets of an inverse-square light `I = I0/r²` on a lumpy dome, the camera
dollying in on every beat so the dashed loops shrink to a point (spacing ← treble, source drifts
with the centroid, the dome's lumps breathe with the bass). Pick it with the scene tab.

| | | |
| :---: | :---: |
| ![ORB knot](docs/readme-orb-knot.png) | ![ORB contour](docs/readme-orb-contour.png) |
| ORB · knot: the Lissajous 3:4:5 tube, highlight at the beat | ORB · contour: level sets of I = I0/r² on the dome |

## Running it

```sh
./build.sh
python3 -m http.server 8791 --directory web
# http://127.0.0.1:8791/
```

`build.sh` runs `blood check` and `blood test`, regenerates the shader files, builds `web/dsp.wasm`,
smoke tests it in node, then compares the GPU render against the CPU reference with vgpu. You need
`blood` 0.0.27 on the PATH (`~/.blood/bin`) and `wasm-ld` (`brew install lld`).

In the page, the red plate plays a short built-in loop (kick, hats, saw bass, pad). The Mic tab is
desktop only; I removed it on iOS. The File tab takes any audio file.

## Written in Blood

Nine `.blood` files:

- `src/dsp/analyzer.blood`: FFT, bands, features, onset cooldown
- `src/dsp/bridge.blood`: the `ar_*` ABI the browser calls
- `src/dsp/analyzer_tests.blood`: tests for the analyser
- `src/shaders/inkdrop.blood`: the ink drop shader (drop, storm, fracture)
- `src/shaders/orb.blood`: the light unit (knot, contour)
- `src/shaders/catalog.blood`: scene list
- `src/tools/gen.blood`: WGSL and JSON generator
- `src/tools/contract_tests.blood`: contract tests
- `src/tools/probe.blood`: probe and parity checks

Everything around them (WebGPU host, audio graph, page, build scripts) is JS, HTML and Python.

## Elsewhere

- The long notes live in [docs/engineering.md](docs/engineering.md): colour spec, uniform layout,
  pipeline, iOS audio history and the measurements.
- On a phone, `/debug.html` tests the audio path one layer at a time.
- Blood: [blood-lang.org](https://blood-lang.org) · [anomalyco/blood](https://github.com/anomalyco/blood) · [@blood_lang](https://x.com/blood_lang)
