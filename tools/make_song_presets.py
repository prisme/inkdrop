#!/usr/bin/env python3
"""Build the bundled song presets (web/songs/*.m4a + index.json) from the decoded WAVs.

    python3 tools/make_song_presets.py [--tracks DIR] [--secs 30] [--xfade 0.25]

Each preset is a **seamless loop** of the user's own Dustempo material: 30 s cut on the beat grid,
no fade to silence anywhere — the first `xfade` seconds of the loop are the audio that naturally
follows the cut (the track beyond 30 s) crossfaded into the head, so wrapping from the last sample
to the first is continuous. (The old version faded each end over 0.35 s: every 30 s the music
dropped to silence and came back — heard as the track being "chopped" on loop.)

Encoded to AAC 96 kbps mono with macOS afconvert (ffmpeg Homebrew is broken on this machine) —
kept small on purpose: a phone decodes ~4 MB of PCM per preset while WebGPU is rendering. The
manifest pairs every song with the scene/mode that suited it, so tapping a preset on a phone loads
both the music and the visual.
"""
import argparse
import array
import json
import math
import os
import subprocess
import sys
import tempfile
import wave

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "songs")
DEFAULT_TRACKS = os.path.expanduser("~/.hermes/profiles/shaders/cache/scratch/tracks")

# (id, source wav, start s, label, title, scene, mode) — order = order of the buttons
PRESETS = [
    ("muller", "muller.wav", 0.0, "Thomas Muller remix", "Dustempo — Thomas Muller remix", "inkdrop", 1),
    ("dustempo", "dustempo.wav", 108.0, "Dustempo", "Cycle of Sound — Dustempo", "inkdrop", 0),
    ("atum", "atum_dustempo.wav", 60.0, "ATUM remix", "Dustempo — ATUM remix", "inkdrop", 2),
]


def cut(src, dst, start, secs, xfade=0.25):
    """Cut `secs` from `src` at `start` and make it loop seamlessly (tail-into-head crossfade)."""
    with wave.open(src, "rb") as w:
        sr, ch, sw, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
        if sw != 2:
            sys.exit(f"{src}: expected 16-bit PCM")
        s0 = int(round(start * sr))
        nfr = min(int(round(secs * sr)), n - s0)
        nf = max(0, min(int(round(xfade * sr)), nfr // 4, n - s0 - nfr))
        w.setpos(s0)
        raw = array.array("h")
        raw.frombytes(w.readframes(nfr + nf))
    a = array.array("h", raw[: nfr * ch])
    # Wrap continuity: the last sample of the loop (a[nfr-1]) is followed by a[0]. Set a[0] to
    # raw[nfr] (what naturally follows the cut) and blend back into the original head over nf:
    #   a[i] = raw[nfr + i] * (1 - g) + raw[i] * g,   g = i / nf
    for i in range(nf):
        g = i / nf
        for c in range(ch):
            a[i * ch + c] = int(raw[(nfr + i) * ch + c] * (1.0 - g) + raw[i * ch + c] * g)
    probe = a[::97]
    rms = (sum(x * x for x in probe) / max(1, len(probe))) ** 0.5 / 32768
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
    ap.add_argument("--xfade", type=float, default=0.25)
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    manifest = []
    for pid, wav, start, label, title, scene, mode in PRESETS:
        src = os.path.join(args.tracks, wav)
        if not os.path.exists(src):
            sys.exit(f"missing {src}")
        with tempfile.TemporaryDirectory() as td:
            tmp = os.path.join(td, pid + ".wav")
            sr, ch, dur, rms = cut(src, tmp, start, args.secs, args.xfade)
            dst = os.path.join(OUT, pid + ".m4a")
            cmd = ["afconvert", "-f", "m4af", "-d", "aac", "-b", "96000", "-c", str(ch), tmp, dst]
            subprocess.run(cmd, check=True)
        kb = os.path.getsize(dst) // 1024
        print(f"{pid:9s} {start:6.1f}s +{dur:4.1f}s  {sr} Hz x{ch}  rms {20 * math.log10(max(rms, 1e-9)):5.1f} dBFS  loop xfade {args.xfade:.2f}s -> {kb} Ko")
        manifest.append({"id": pid, "label": label, "title": title, "bpm": 120, "scene": scene, "mode": mode, "secs": int(dur), "file": f"songs/{pid}.m4a"})
    with open(os.path.join(OUT, "index.json"), "w") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("wrote", os.path.join(OUT, "index.json"))


if __name__ == "__main__":
    main()
