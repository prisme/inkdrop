#!/usr/bin/env python3
"""Write samples/beat-loop.wav: a small 120 BPM mono test loop (kick, hats, bass, lead) generated
with the stdlib `wave` module. No ffmpeg needed on this machine.

    python3 tools/make_test_wav.py
"""
import math
import os
import random
import struct
import wave

SR = 44100
BPM = 120
BEAT = 60.0 / BPM
SECONDS = 4.0
N = int(SR * SECONDS)
buf = [0.0] * N
rng = random.Random(7)


def add(start_s, samples):
    i0 = int(start_s * SR)
    for k, v in enumerate(samples):
        if i0 + k < N:
            buf[i0 + k] += v


def kick():
    n = int(0.32 * SR)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / SR
        f = 45.0 + 110.0 * math.exp(-t * 28.0)
        phase += 2 * math.pi * f / SR
        env = math.exp(-t * 9.0)
        out.append(0.9 * math.sin(phase) * env)
    return out


def hat():
    n = int(0.05 * SR)
    out = []
    prev = 0.0
    for i in range(n):
        t = i / SR
        white = rng.uniform(-1, 1)
        hp = white - prev
        prev = white
        out.append(0.18 * hp * math.exp(-t * 90.0))
    return out


def bass(freq, dur=0.42):
    n = int(dur * SR)
    out = []
    for i in range(n):
        t = i / SR
        env = min(1.0, t / 0.01) * math.exp(-t * 6.0)
        v = math.sin(2 * math.pi * freq * t) + 0.5 * math.sin(4 * math.pi * freq * t) + 0.25 * math.sin(6 * math.pi * freq * t)
        out.append(0.22 * v * env)
    return out


def lead(freq, dur=0.18):
    n = int(dur * SR)
    return [0.22 * math.sin(2 * math.pi * freq * i / SR) * math.exp(-i / SR * 14.0) for i in range(n)]


K, H = kick(), hat()
bass_notes = [55.0, 55.0, 65.41, 49.0, 55.0, 55.0, 73.42, 49.0]
for b in range(8):
    t = b * BEAT
    add(t, K)
    add(t + BEAT * 0.5, H)
    add(t + BEAT * 0.25, H)
    add(t + BEAT * 0.75, H)
    add(t, bass(bass_notes[b]))
    if b % 2 == 0:
        add(t + BEAT * 0.5, lead(1318.5))
        add(t + BEAT * 0.75, lead(1760.0, 0.12))

peak = max(abs(v) for v in buf) or 1.0
pcm = b''.join(struct.pack('<h', int(max(-1.0, min(1.0, v / peak * 0.92)) * 32767)) for v in buf)

os.makedirs('samples', exist_ok=True)
with wave.open('samples/beat-loop.wav', 'wb') as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm)
print('wrote samples/beat-loop.wav', len(pcm) // 2, 'frames,', round(len(pcm) / SR / 2, 2), 's, peak-normalised')
