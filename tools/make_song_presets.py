#!/usr/bin/env python3
"""Build the bundled song presets (web/songs/*.m4a + index.json) from the decoded WAVs.

    python3 tools/make_song_presets.py [--tracks DIR] [--beats 60] [--xfade 0.25] [--no-align]

Presets are authored around their **visual result**: each track/moment/mode was picked from vgpu
contact sheets rendered with the real analyser (preview/cand/*), so the music drives the inkdrop
mode it suits (drop = clean beat ring, storm = bass-heavy splatter, fracture = treble-rich cracks).

Every preset is a **seamless loop** of the user's own material:
  * start aligned on a kick (strongest low-band energy onset within ±1.2 s of the target second),
  * length = `--beats` beats at the track's measured BPM (60 beats → ~29–30 s), so the wrap lands on
    the same beat phase it started on,
  * no fade to silence: the first `xfade` seconds are the audio that naturally follows the cut
    (the track past the end) crossfaded into the head — wrapping from last sample to first is
    continuous (`a[i] = raw[n+r]·(1−g) + raw[i]·g`).

Encoded to AAC 96 kbps mono with macOS afconvert (no ffmpeg needed) —
kept small on purpose: a phone decodes ~4 MB of PCM per preset while WebGPU is rendering.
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
# Source WAVs are not shipped: decoded 16-bit mono PCM of your own tracks next to the repo in
# ../inkdrop-tracks (symlink it, or pass --tracks DIR / set PRESET_TRACKS). Kept outside the package:
# Blood 0.0.27 refuses to load a package that contains a symlink.
DEFAULT_TRACKS = os.environ.get("PRESET_TRACKS") or os.path.join(os.path.dirname(ROOT), "inkdrop-tracks")

# (id, wav, target s, label, title, scene, mode, bpm_exact, align_to_onset)
# order = order of the buttons.
PRESETS = [
    # Thomas mixer: from 0:00 (the very beginning), storm — the field of red droplets from the start.
    ("muller", "muller.wav", 0.0, "Thomas Muller remix", "Dustempo — Thomas Muller remix", "inkdrop", 1, 120.02, False),
    # dustempo @ 340 s: peak energy + bass (structure scan storm@347) → storm reads full.
    ("dustempo", "dustempo.wav", 340.0, "Dustempo", "Cycle of Sound — Dustempo", "inkdrop", 1, 120.03, True),
    # Horizon @ 86 s: the cleanest "big drop + dotted halo" frame of the drop-mode candidates.
    ("horizon", "cos_horizon.wav", 86.0, "Horizon", "Cycle of Sound — Horizon", "inkdrop", 0, 122.06, True),
    # Metaphase 2 @ 128 s: same radial/concentric crack web (the 86 s web was as good but its
    # low-band novelty is too weak to lock a tempo: r 0.05-0.11; at 128 s r 0.56 → live lock).
    ("metaphase", "atum_metaphase.wav", 128.0, "Metaphase 2", "ATUM — Metaphase 2 (ATUM remix)", "inkdrop", 2, 125.00, True),
    # Dessert leaves @ 150 s: the most striking crack web of all candidates → fracture.
    ("dessert", "ghost_dessert.wav", 150.0, "Dessert leaves", "Ghost Rythm — Dessert leaves", "inkdrop", 2, 124.99, True),
]


def beat_start(src, target, window=1.2, hop=256):
    """Time of the strongest low-band (140 Hz LP) energy onset within ±window of `target`."""
    with wave.open(src, "rb") as w:
        sr, ch, sw, n = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()
        if sw != 2:
            sys.exit(f"{src}: expected 16-bit PCM")
        pre = 0.05
        s0 = max(0, int((target - window - pre) * sr))
        s1 = min(n, int((target + window) * sr))
        w.setpos(s0)
        raw = array.array("h")
        raw.frombytes(w.readframes(s1 - s0))
    a = 1 - math.exp(-2 * math.pi * 140 / sr)
    lp = 0.0
    prev = 0.0
    best_t, best_nov = target, 0.0
    frame = hop * ch
    clean = 0.0  # silence floor so the first sub-block is not a fake onset
    for i in range(0, len(raw) - frame + 1, frame):
        seg = raw[i : i + frame : ch]
        ss = 0.0
        for v in seg:
            lp += a * (v / 32768.0 - lp)
            ss += lp * lp
        e = ss / hop
        nov = min(1.0, (e - prev) / (e + 0.01)) if e > prev * 1.8 + 1e-5 else 0.0
        prev = e
        t = (s0 + i + frame) / ch / sr
        if abs(t - target) <= window and nov > best_nov:
            best_nov, best_t = nov, t
    return max(0.0, best_t - 0.015), best_nov


def cut(src, dst, start, secs, xfade=0.25, norm_db=-12.0, peak=0.97):
    """Cut `secs` from `src` at `start`, loop seamlessly (tail-into-head crossfade), normalise.

    Normalisation matters across presets: the source masters sit from −7.7 to −22.5 dBFS RMS, so a
    quiet track (dessert leaves) played 15 dB under the others. Every preset is brought to
    `norm_db` dBFS RMS unless that would push the peak over `peak` (then the peak wins).
    """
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
    pk = max(1, max(abs(x) for x in probe)) / 32768
    gain = min((10 ** (norm_db / 20.0)) / max(rms, 1e-6), peak / max(pk, 1e-6))
    if abs(gain - 1.0) > 0.01:
        a = array.array("h", (max(-32768, min(32767, int(x * gain))) for x in a))
        rms *= gain
    with wave.open(dst, "wb") as o:
        o.setnchannels(ch)
        o.setsampwidth(2)
        o.setframerate(sr)
        o.writeframes(a.tobytes())
    return sr, ch, nfr / sr, rms


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tracks", default=DEFAULT_TRACKS)
    ap.add_argument("--beats", type=int, default=60)
    ap.add_argument("--xfade", type=float, default=0.25)
    ap.add_argument("--no-align", action="store_true", help="use the raw target seconds as start")
    ap.add_argument("--norm", type=float, default=-12.0, help="target RMS in dBFS (peak always wins)")
    ap.add_argument("--peak", type=float, default=0.97)
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    manifest = []
    for pid, wav, target, label, title, scene, mode, bpm_exact, align in PRESETS:
        src = os.path.join(args.tracks, wav)
        if not os.path.exists(src):
            sys.exit(f"missing {src}")
        start = target
        nov = 0.0
        if align and not args.no_align:
            start, nov = beat_start(src, target)
        secs = (args.beats * 60.0) / bpm_exact
        with tempfile.TemporaryDirectory() as td:
            tmp = os.path.join(td, pid + ".wav")
            sr, ch, dur, rms = cut(src, tmp, start, secs, args.xfade, args.norm, args.peak)
            dst = os.path.join(OUT, pid + ".m4a")
            cmd = ["afconvert", "-f", "m4af", "-d", "aac", "-b", "96000", "-c", str(ch), tmp, dst]
            subprocess.run(cmd, check=True)
        kb = os.path.getsize(dst) // 1024
        print(
            f"{pid:10s} {start:7.3f}s {'(onset ' + format(nov, '.2f') + ')' if nov else '(raw)     '} "
            f"{args.beats} beats @ {bpm_exact:.2f} = {dur:5.2f}s  rms {20 * math.log10(max(rms, 1e-9)):5.1f} dBFS "
            f"xfade {args.xfade:.2f}s -> {kb} Ko  mode {mode}"
        )
        manifest.append(
            {"id": pid, "label": label, "title": title, "bpm": round(bpm_exact), "scene": scene, "mode": mode, "secs": round(dur, 2), "file": f"songs/{pid}.m4a"}
        )
    with open(os.path.join(OUT, "index.json"), "w") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("wrote", os.path.join(OUT, "index.json"))


if __name__ == "__main__":
    main()
