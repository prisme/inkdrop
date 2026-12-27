#!/bin/sh
# Full pipeline: check + test the Blood sources, generate the shader artifacts, build the wasm
# DSP module and smoke-test it in Node. Needs blood (0.0.24) on PATH (or in ~/.blood/bin) and
# wasm-ld (brew install lld).
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"

echo "== blood check"
blood check

echo "== blood test"
# the library render test loops over every scene on the CPU interpreter (~40 s with 7 scenes)
export BLOOD_TEST_TIMEOUT_MS="${BLOOD_TEST_TIMEOUT_MS:-120000}"
blood test

echo "== generate web/shaders/* (json + wgsl + index) + preview/cpu/*.ppm"
blood run ar.gen.main

echo "== build web/dsp.wasm (wasm32-unknown-unknown, cdylib)"
blood build ar.bridge.ar_root --target wasm32-unknown-unknown --emit cdylib -o web/dsp.wasm

echo "== node wasm smoke test"
node tools/wasm_smoke.mjs

if command -v python3 >/dev/null 2>&1; then
  python3 tools/ppm2png.py preview/cpu >/dev/null && echo "== preview PNGs updated (preview/cpu + preview/contact-sheet.png)"
fi

if [ -d node_modules/vgpu ]; then
  echo "== vgpu headless: GPU (Dawn) vs Blood CPU reference (every scene x 3 states)"
  node tools/vgpu_render.mjs
else
  echo "-- vgpu not installed (npm install): skipping the headless GPU check"
fi

echo "done. serve:  python3 -m http.server 8791 --directory web   then open http://127.0.0.1:8791/"
echo "offline audio render:  node tools/vgpu_audio_frames.mjs samples/beat-loop.wav --shader rotozoom --out preview/frames  -> preview/frames/"
