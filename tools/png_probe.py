#!/usr/bin/env python3
"""Minimal PNG reader (8-bit RGB/RGBA, all filter types) for pixel probes. Stdlib only.

    python3 tools/png_probe.py shot.png [x,y ...]
"""
import struct
import sys
import zlib


def read_png(path):
    data = open(path, 'rb').read()
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    pos = 8
    idat = bytearray()
    w = h = bits = ct = None
    while pos < len(data):
        ln, tag = struct.unpack('>I4s', data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if tag == b'IHDR':
            w, h, bits, ct = struct.unpack('>IIBB', body[:10])
        elif tag == b'IDAT':
            idat += body
        elif tag == b'IEND':
            break
    ch = {0: 1, 2: 3, 4: 2, 6: 4}[ct]
    stride = w * ch
    raw = zlib.decompress(bytes(idat))
    out = bytearray(h * stride)
    prev = bytearray(stride)
    p = 0
    for y in range(h):
        f = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if f == 1:
            for i in range(ch, stride):
                line[i] = (line[i] + line[i - ch]) & 255
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif f == 3:
            for i in range(stride):
                a = line[i - ch] if i >= ch else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif f == 4:
            for i in range(stride):
                a = line[i - ch] if i >= ch else 0
                b = prev[i]
                c = prev[i - ch] if i >= ch else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 255
        out[y * stride:(y + 1) * stride] = line
        prev = line
    return w, h, ch, out


if __name__ == '__main__':
    path = sys.argv[1]
    w, h, ch, px = read_png(path)
    print(f'{path}: {w}x{h} ch={ch}')
    probes = [tuple(map(int, a.split(','))) for a in sys.argv[2:]] or [(w // 2, h // 2), (w // 2 + h // 4, h // 2), (10, 10)]
    for x, y in probes:
        i = (y * w + x) * ch
        print(f'  ({x},{y}) rgb={px[i]},{px[i + 1]},{px[i + 2]}')
