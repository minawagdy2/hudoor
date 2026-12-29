"""Builds the app icons from assets/logo.png (gold + brown)."""
from PIL import Image, ImageDraw

BROWN = (58, 33, 18, 255)      # #3a2112
GOLD = (201, 162, 39, 255)     # #c9a227
CREAM = (250, 246, 239, 255)

logo = Image.open('assets/logo.png').convert('RGBA')


def icon(size, pad_ratio, bg=BROWN, ring=True, out='icon.png'):
    im = Image.new('RGBA', (size, size), bg)
    d = ImageDraw.Draw(im)
    if ring:
        w = max(2, int(size * 0.018))
        d.ellipse((w, w, size - w, size - w), outline=GOLD, width=w)
    inner = int(size * (1 - 2 * pad_ratio))
    lg = logo.resize((inner, inner), Image.LANCZOS)
    off = (size - inner) // 2
    im.alpha_composite(lg, (off, off))
    im.convert('RGB').save(out)
    print('wrote', out, size)


icon(192, 0.08, out='icon-192.png')
icon(512, 0.08, out='icon-512.png')
icon(512, 0.17, out='icon-maskable-512.png')
