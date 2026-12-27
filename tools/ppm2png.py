#!/usr/bin/env python3
"""Convert the CPU reference PPM (P6) frames from `blood run ar.gen.main` to PNG and build a
contact sheet. Stdlib only (zlib + struct): no Pillow/numpy needed.

    python3 tools/ppm2png.py [preview/cpu]
"""
import glob
import os
import struct
import sys
import zlib


def read_ppm(path):
    with open(path, 'rb') as f:
        data = f.read()
    # header: P6\n<w> <h>\n255\n
    parts = []
    i = 0
    while len(parts) < 4:
        while data[i:i + 1].isspace():
            i += 1
        if data[i:i + 1] == b'#':
            while data[i:i + 1] not in (b'\n', b''):
                i += 1
            continue
        j = i
        while not data[j:j + 1].isspace():
            j += 1
        parts.append(data[i:j])
        i = j
    i += 1
    assert parts[0] == b'P6', 'not a P6 PPM'
    w, h = int(parts[1]), int(parts[2])
    return w, h, data[i:i + w * h * 3]


def png_bytes(w, h, rgb):
    raw = bytearray()
    stride = w * 3
    for y in range(h):
        raw.append(0)
        raw += rgb[y * stride:(y + 1) * stride]

    def chunk(tag, payload):
        return struct.pack('>I', len(payload)) + tag + payload + struct.pack('>I', zlib.crc32(tag + payload) & 0xffffffff)

    return (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(bytes(raw), 9))
            + chunk(b'IEND', b''))


def main():
    d = sys.argv[1] if len(sys.argv) > 1 else 'preview/cpu'
    ppms = sorted(glob.glob(os.path.join(d, '*.ppm')))
    frames = []
    for p in ppms:
        w, h, rgb = read_ppm(p)
        out = p[:-4] + '.png'
        with open(out, 'wb') as f:
            f.write(png_bytes(w, h, rgb))
        os.remove(p)
        frames.append((w, h, rgb))
        print('png', out)
    if not frames:
        return
    w, h, _ = frames[0]
    cols = 3  # one row per shader: silence | drop | rich
    rows = (len(frames) + cols - 1) // cols
    sheet = bytearray(b'\x0a\x0a\x10' * (w * cols * h * rows))
    sw = w * cols
    for k, (fw, fh, rgb) in enumerate(frames):
        ox, oy = (k % cols) * w, (k // cols) * h
        for y in range(fh):
            dst = ((oy + y) * sw + ox) * 3
            sheet[dst:dst + fw * 3] = rgb[y * fw * 3:(y + 1) * fw * 3]
    out = os.path.join(os.path.dirname(os.path.normpath(d)), 'contact-sheet.png')
    with open(out, 'wb') as f:
        f.write(png_bytes(sw, h * rows, bytes(sheet)))
    print('sheet', out, sw, h * rows)


if __name__ == '__main__':
    main()
