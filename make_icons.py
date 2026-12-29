#!/usr/bin/env python3
from PIL import Image, ImageDraw

GREEN = (14, 92, 63)
GREEN2 = (18, 128, 90)
WHITE = (255, 255, 255)
GOLD = (201, 162, 39)

def rounded(size, radius_ratio=0.22):
    return Image.new('RGBA', (size, size), (0, 0, 0, 0))

def gradient(size):
    img = Image.new('RGB', (size, size), GREEN)
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(GREEN[0] + (GREEN2[0] - GREEN[0]) * t)
        g = int(GREEN[1] + (GREEN2[1] - GREEN[1]) * t)
        b = int(GREEN[2] + (GREEN2[2] - GREEN[2]) * t)
        d.line([(0, y), (size, y)], fill=(r, g, b))
    return img

def draw_mark(d, size, pad):
    """A QR-ish frame with a check inside."""
    s = size - 2 * pad
    x0, y0 = pad, pad
    unit = s / 10.0
    lw = max(2, int(unit * 0.9))
    # three corner finder squares
    for (cx, cy) in [(0, 0), (7, 0), (0, 7)]:
        bx, by = x0 + cx * unit, y0 + cy * unit
        d.rounded_rectangle([bx, by, bx + 3 * unit, by + 3 * unit], radius=unit * 0.5, outline=WHITE, width=lw)
    # check mark bottom-right
    pts = [
        (x0 + 5.2 * unit, y0 + 6.9 * unit),
        (x0 + 6.6 * unit, y0 + 8.4 * unit),
        (x0 + 9.4 * unit, y0 + 4.6 * unit),
    ]
    d.line(pts, fill=GOLD, width=int(lw * 1.35), joint='curve')

def make(size, pad_ratio, out):
    base = gradient(size)
    mask = Image.new('L', (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=255)
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    img.paste(base, (0, 0), mask)
    d = ImageDraw.Draw(img)
    draw_mark(d, size, int(size * pad_ratio))
    img.save(out)

make(512, 0.17, '/workspace/attendance/icon-512.png')
make(192, 0.17, '/workspace/attendance/icon-192.png')
make(512, 0.26, '/workspace/attendance/icon-maskable-512.png')
print('ok')
