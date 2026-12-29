# X post — INKDROP (Blood demo)

Format follows the recent Blood community demo posts: one-line hook → hard numbers → “Sound on” →
Play / Code links → @blood_lang (+ thanks to @kitlangton @anomalyco). Media: `docs/x-demo.mp4`
(15 s, 720×450, h264 + aac, sound on) — drop (Horizon) → storm (Thomas Muller remix) → fracture
(Metaphase 2). Rendered offline with the real analyser (`vgpu_audio_frames.mjs`, 30 fps) from the
encoded presets.

## A — short version (fits 280 with links counted as 23 chars)

```
One ink drop, printed dot by dot, in Blood.

a Blood FFT → wasm · one WGSL shader · 112-byte uniform · 3 modes · 5 tracks, beat-locked · 60 fps on an iPhone

Sound on 🩸 @blood_lang

↳ audio-reactive-webgpu.jeremy-saintprix.workers.dev
↳ github.com/prisme/inkdrop
```

262 chars raw · 262 counted by X (limit 280).

## B — long version (Premium-style, like the recent demos)

```
They named a programming language Blood. So I made an ink drop that listens to music.

A spectral analyser written in Blood (Hann FFT 2048, 3 bands, beat/flux/centroid) compiles to wasm32 and drives one WGSL inkdrop shader — a halftone drop in Blood's red/white/black, three modes (drop · storm · fracture), a 112-byte uniform, 60 fps on an iPhone. Five presets cut from my own tracks (Dustempo, Horizon, Metaphase, Dessert), beat-locked, seamless loops; zero AudioWorklets left in the audio path, because the phone cracked until they went.

Sound on 🩸

Play: audio-reactive-webgpu.jeremy-saintprix.workers.dev
Code: github.com/prisme/inkdrop

@blood_lang @kitlangton @anomalyco
```

678 chars.

## C — reply to pin under it (optional thread)

```
the Blood side: the analyser (FFT 2048, 7 features, ring 4096), the ABI bridge, the WGSL/JSON generator, the shader source itself (inkdrop.blood) and 4 contract tests are all .blood files → compiled with Blood 0.0.24 to wasm32 / WGSL. The host (WebGPU pipeline, audio graph, DOM) is plain JS.

every preset is cut on a kick, 60 beats at the measured bpm, RMS-normalised, tail-into-head crossfade → seamless loops. bpm is estimated on the main thread from the same PCM (onset-novelty autocorrelation).
```

## Alt text for the video

```
Red ink drop on black paper, halftone dither, bone-white highlights. 0-5 s: drop with a dotted wavefront ring pulsing on the beat (horizon, drop mode). 5-10 s: a field of red halftone droplets crowding around the drop (Thomas Muller remix, storm). 10-15 s: radial cracks growing outward from the drop (Metaphase 2, fracture).
```

## Links

- Play: https://audio-reactive-webgpu.jeremy-saintprix.workers.dev
- Code: https://github.com/prisme/inkdrop
- Blood: https://blood-lang.org · https://github.com/anomalyco/blood · @blood_lang
