#!/usr/bin/env python3
"""Build the bundled song presets (web/songs/*.m4a + index.json) from the decoded WAVs.

    python3 tools/make_song_presets.py [--tracks DIR] [--secs 45]

Each preset is a seamless-ish excerpt (30 s, short fades) of the user's own Dustempo material,
encoded to AAC 96 kbps mono with macOS afconvert (ffmpeg Homebrew is broken on this machine) —
kept small on purpose: a phone decodes ~4 MB of PCM per preset while WebGPU is rendering. The manifest pairs
every song with the scene/mode that suited it in docs/tracks.md, so tapping a preset on a phone
loads both the music and the visual.
"""
import argparse
import array
import json
import os
import subprocess
import sys
import tempfile
import wave

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "songs")
DEFAULT_TRACKS = os.path.expanduser("~/.hermes/profiles/shaders/cache/scratch/tracks")

# (id, source wav, start s, label, title, scene, mode)
PRESETS = [
    ("dustempo", "dustempo.wav", 108.0, "Dustempo", "Cycle of Sound — Dustempo (excerpt)", "inkdrop", 0),
    ("muller", "muller.wav", 250.0, "Thomas Muller remix", "Dustempo — Thomas Muller remix (excerpt)", "inkdrop", 1),
    ("atum", "atum_dustempo.wav", 60.0, "ATUM remix", "Dustempo — ATUM remix (excerpt)", "inkdrop", 2),
]


def cut(src, dst, start, secs, fade=0.35):
    with wave.open(src, "rb") as w:
        sr, ch, sw, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
        if sw != 2:
            sys.exit(f"{src}: expected 16-bit PCM")
        s0 = int(start * sr)
        nfr = min(int(secs * sr), n - s0)
        w.setpos(s0)
        raw = w.readframes(nfr)
    a = array.array("h")
    a.frombytes(raw)
    nf = int(fade * sr)
    for i in range(nf):  # linear fade in / out on every channel
        g = i / nf
        for c in range(ch):
            a[i * ch + c] = int(a[i * ch + c] * g)
            a[(nfr - 1 - i) * ch + c] = int(a[(nfr - 1 - i) * ch + c] * g)
    rms = (sum(x * x for x in a[:: max(1, len(a) // 20000)]) / max(1, len(a[:: max(1, len(a) // 20000)]))) ** 0.5 / 32768
    with wave.open(dst, "wb") as o:
        o.setnchannels(ch)
        o.setsampwidth(2)
        o.setframerate(sr)
        o.writeframes(a.tobytes())
    return sr, ch, nfr / sr, rms


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tracks", default=DEFAULT_TRACKS)
    ap.add_argument("--secs", type=float, default=30.0)
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    manifest = []
    for pid, wav, start, label, title, scene, mode in PRESETS:
        src = os.path.join(args.tracks, wav)
        if not os.path.exists(src):
            sys.exit(f"missing {src}")
        with tempfile.TemporaryDirectory() as td:
            tmp = os.path.join(td, pid + ".wav")
            sr, ch, dur, rms = cut(src, tmp, start, args.secs)
            dst = os.path.join(OUT, pid + ".m4a")
            cmd = ["afconvert", "-f", "m4af", "-d", "aac", "-b", "96000", "-c", str(ch), tmp, dst]
            subprocess.run(cmd, check=True)
        kb = os.path.getsize(dst) // 1024
        print(f"{pid:9s} {start:6.1f}s +{dur:4.1f}s  {sr} Hz x{ch}  rms {20 * __import__('math').log10(max(rms, 1e-9)):5.1f} dBFS  -> {kb} Ko")
        manifest.append({"id": pid, "label": label, "title": title, "bpm": 120, "scene": scene, "mode": mode, "secs": int(dur), "file": f"songs/{pid}.m4a"})
    with open(os.path.join(OUT, "index.json"), "w") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("wrote", os.path.join(OUT, "index.json"))


if __name__ == "__main__":
    main()
