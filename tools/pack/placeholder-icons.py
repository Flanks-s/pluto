#!/usr/bin/env python3
"""S0402-02 (lane pack): draw the placeholder app icon and write build/icon.icns and build/icon.ico.

    python3 tools/pack/placeholder-icons.py        (macOS: needs /usr/bin/iconutil; Python standard library only)

A placeholder until the Logo session's final art (the user chose Pluto's logo, 12-04 17:54): a pale planet on a dark
rounded square. The final art replaces the two files the build reads, nothing else changes:
  build/icon.icns  macOS, every size of an .iconset (16, 32, 128, 256, 512 at 1x and 2x, so up to 1024 px)
  build/icon.ico   Windows, 16, 24, 32, 48, 64, 128 (32-bit BMP) and 256 (PNG); the exe, the installer and the
                   shortcuts all use it. electron-builder takes both as they are (no conversion, no icon-tool download).
"""
import math
import os
import struct
import subprocess
import sys
import tempfile
import zlib

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
BUILD = os.path.join(ROOT, 'build')


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def render(size):
    """RGBA rows for one size, drawn on a 1024 design grid with one-pixel-wide analytic edges."""
    k = size / 1024.0
    cx = cy = 512.0
    half, radius = 412.0, 185.0  # the macOS icon grid's rounded square (824 of 1024)
    pr = 270.0                   # the planet
    lx, ly, lz = -0.55, -0.6, 0.58
    ln = math.sqrt(lx * lx + ly * ly + lz * lz)
    lx, ly, lz = lx / ln, ly / ln, lz / ln
    rows = []
    for py in range(size):
        row = bytearray()
        y = (py + 0.5) / k
        for px in range(size):
            x = (px + 0.5) / k
            # Rounded square: signed distance, coverage over one device pixel.
            qx, qy = abs(x - cx) - (half - radius), abs(y - cy) - (half - radius)
            out = math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - radius
            a_bg = clamp(0.5 - out * k)
            if a_bg <= 0.0:
                row += b'\x00\x00\x00\x00'
                continue
            t = clamp((y - (cy - half)) / (2 * half))
            r, g, b = 0x26 + (0x0d - 0x26) * t, 0x2a + (0x0e - 0x2a) * t, 0x40 + (0x18 - 0x40) * t
            # Planet: lit sphere, a lighter heart-ish plain on its lower right.
            dx, dy = x - cx, y - cy
            d = math.hypot(dx, dy)
            a_p = clamp(0.5 - (d - pr) * k)
            if a_p > 0.0:
                nx, ny = dx / pr, dy / pr
                nz = math.sqrt(max(0.0, 1.0 - nx * nx - ny * ny))
                light = 0.28 + 0.85 * max(0.0, nx * lx + ny * ly + nz * lz)
                pr_, pg, pb = 0xc9, 0xb2, 0x96
                hx, hy = x - (cx + 70), y - (cy + 60)
                plain = clamp(0.5 - (math.hypot(hx * 0.9, hy * 1.15) - 120) * k * 0.25)
                pr_, pg, pb = pr_ + (0xf1 - pr_) * plain, pg + (0xe6 - pg) * plain, pb + (0xd3 - pb) * plain
                pr_, pg, pb = (clamp(c * light / 255.0) * 255.0 for c in (pr_, pg, pb))
                r, g, b = r + (pr_ - r) * a_p, g + (pg - g) * a_p, b + (pb - b) * a_p
            row += bytes((int(r + 0.5), int(g + 0.5), int(b + 0.5), int(a_bg * 255 + 0.5)))
        rows.append(bytes(row))
    return rows


def png(rows, size):
    raw = b''.join(b'\x00' + r for r in rows)

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def bmp_entry(rows, size):
    """32-bit BGRA DIB with its (empty) AND mask, as an .ico image stores it (bottom-up, height doubled)."""
    header = struct.pack('<IiiHHIIiiII', 40, size, size * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    pixels = b''.join(bytes(b for i in range(0, len(r), 4) for b in (r[i + 2], r[i + 1], r[i], r[i + 3]))
                      for r in reversed(rows))
    mask = b'\x00' * (((size + 31) // 32) * 4 * size)
    return header + pixels + mask


def main():
    if sys.platform != 'darwin':
        sys.exit('placeholder-icons.py needs macOS (iconutil writes the .icns)')
    os.makedirs(BUILD, exist_ok=True)
    cache = {}

    def rows_of(size):
        if size not in cache:
            cache[size] = render(size)
        return cache[size]

    with tempfile.TemporaryDirectory() as tmp:
        iconset = os.path.join(tmp, 'icon.iconset')
        os.mkdir(iconset)
        for base in (16, 32, 128, 256, 512):
            for scale in (1, 2):
                size = base * scale
                name = f'icon_{base}x{base}{"@2x" if scale == 2 else ""}.png'
                with open(os.path.join(iconset, name), 'wb') as f:
                    f.write(png(rows_of(size), size))
        subprocess.run(['/usr/bin/iconutil', '-c', 'icns', iconset, '-o', os.path.join(BUILD, 'icon.icns')], check=True)

    sizes = (16, 24, 32, 48, 64, 128, 256)
    images = [png(rows_of(s), s) if s == 256 else bmp_entry(rows_of(s), s) for s in sizes]
    offset = 6 + 16 * len(sizes)
    out = struct.pack('<HHH', 0, 1, len(sizes))
    for s, data in zip(sizes, images):
        out += struct.pack('<BBBBHHII', s % 256, s % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    with open(os.path.join(BUILD, 'icon.ico'), 'wb') as f:
        f.write(out + b''.join(images))
    for name in ('icon.icns', 'icon.ico'):
        print(name, os.path.getsize(os.path.join(BUILD, name)), 'bytes')


if __name__ == '__main__':
    main()
