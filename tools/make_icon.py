"""Vynoriq Enhance app icon, made the same way as desktop/_make_icon.py:
the notch tile shape and the V badge come from an existing official app icon; only the colour and the centre glyph change.
Usage: python make_icon.py <src_app_icon.png> <out.ico>"""
import sys
from PIL import Image, ImageDraw

src, out = sys.argv[1], sys.argv[2]
W = 512
base = Image.open(src).convert('RGBA').resize((W, W), Image.LANCZOS)
alpha = base.split()[3]

# cyan -> blue -> violet diagonal, like the app accent
grad = Image.new('RGBA', (W, W))
stops = [(0.0, (63, 245, 236)), (0.55, (91, 140, 255)), (1.0, (139, 125, 255))]
px = grad.load()
for y in range(W):
    for x in range(W):
        t = (x * 0.45 + y * 0.55) / (W - 1)
        for i in range(len(stops) - 1):
            t0, c0 = stops[i]; t1, c1 = stops[i + 1]
            if t <= t1:
                f = (t - t0) / (t1 - t0); break
        px[x, y] = tuple(int(c0[k] + (c1[k] - c0[k]) * f) for k in range(3)) + (255,)
tile = Image.new('RGBA', (W, W), (0, 0, 0, 0)); tile.paste(grad, (0, 0), alpha)

# glyph, drawn at 2x and scaled down for smooth edges
S = 2
g = Image.new('RGBA', (W * S, W * S), (0, 0, 0, 0)); d = ImageDraw.Draw(g)
s = lambda *v: [int(c * S) for c in v]
wht = (255, 255, 255, 255)
# back frame (the "before": soft, faded)
d.rounded_rectangle(s(98, 150, 318, 330), 26 * S, fill=(255, 255, 255, 95))
# front frame (the "after": crisp white screen)
d.rounded_rectangle(s(140, 188, 380, 384), 28 * S, fill=wht)
# play triangle in deep blue
d.polygon([tuple(s(236, 238)), tuple(s(236, 334)), tuple(s(312, 286))], fill=(52, 72, 200, 255))
# sparkles (enhance)
def star(cx, cy, r, col):
    k = r * 0.28
    d.polygon([tuple(s(cx, cy - r)), tuple(s(cx + k, cy - k)), tuple(s(cx + r, cy)), tuple(s(cx + k, cy + k)),
               tuple(s(cx, cy + r)), tuple(s(cx - k, cy + k)), tuple(s(cx - r, cy)), tuple(s(cx - k, cy - k))], fill=col)
star(372, 150, 46, wht)
star(420, 232, 22, (255, 255, 255, 230))
g = g.resize((W, W), Image.LANCZOS)
from PIL import ImageFilter
sh = Image.new('RGBA', (W, W), (20, 24, 80, 0)); sh.putalpha(g.split()[3].point(lambda v: int(v * 0.45)))
sh = sh.filter(ImageFilter.GaussianBlur(14))
tile.alpha_composite(sh, (6, 14))
tile.alpha_composite(g)

# keep the official V badge from the source icon (bottom right)
m = Image.new('L', (W, W), 0); ImageDraw.Draw(m).ellipse([346, 346, 512, 512], fill=255)
tile.paste(base, (0, 0), m)
tile.save(out.replace('.ico', '.png'))
tile.save(out, sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('ok', out)
