"""Background art for the built-in student card: 60 x 90 mm at 300 dpi.
Deliberately no text — the Arabic name and QR are laid over it as HTML so
they stay crisp and editable."""
from PIL import Image, ImageDraw

W_MM, H_MM, DPI = 60, 90, 300
W = int(W_MM / 25.4 * DPI)
H = int(H_MM / 25.4 * DPI)

CREAM = (253, 248, 238)
CREAM2 = (250, 241, 223)
GOLD = (201, 162, 39)
GOLD_D = (168, 132, 42)
BROWN = (77, 44, 23)

im = Image.new('RGB', (W, H), CREAM)
d = ImageDraw.Draw(im)

# soft vertical wash
for y in range(H):
    t = y / H
    c = tuple(int(CREAM[i] + (CREAM2[i] - CREAM[i]) * t) for i in range(3))
    d.line([(0, y), (W, y)], fill=c)

def mm(v):
    return int(v / 25.4 * DPI)

# outer gold frame
d.rectangle([mm(3), mm(3), W - mm(3), H - mm(3)], outline=GOLD, width=mm(1.1))
# inner hairline
d.rectangle([mm(5.2), mm(5.2), W - mm(5.2), H - mm(5.2)], outline=GOLD_D, width=max(1, mm(0.25)))

# corner flourishes
def corner(x, y, sx, sy):
    L = mm(7)
    d.line([(x, y + sy * L), (x, y), (x + sx * L, y)], fill=GOLD, width=mm(0.8))
    d.line([(x + sx * mm(1.6), y + sy * mm(1.6)), (x + sx * mm(5), y + sy * mm(1.6))], fill=GOLD_D, width=max(1, mm(0.3)))
    d.line([(x + sx * mm(1.6), y + sy * mm(1.6)), (x + sx * mm(1.6), y + sy * mm(5))], fill=GOLD_D, width=max(1, mm(0.3)))

corner(mm(5.2), mm(5.2), 1, 1)
corner(W - mm(5.2), mm(5.2), -1, 1)
corner(mm(5.2), H - mm(5.2), 1, -1)
corner(W - mm(5.2), H - mm(5.2), -1, -1)

# rule under the centre's name block
y1 = mm(33)
d.line([(mm(9), y1), (W - mm(9), y1)], fill=GOLD, width=mm(0.5))
d.ellipse([W // 2 - mm(0.9), y1 - mm(0.9), W // 2 + mm(0.9), y1 + mm(0.9)], fill=GOLD)

# rule above the code
y2 = mm(84)
d.line([(mm(12), y2), (W - mm(12), y2)], fill=GOLD_D, width=max(1, mm(0.3)))

im.save('assets/card-bg.png')
print('wrote assets/card-bg.png', im.size)
