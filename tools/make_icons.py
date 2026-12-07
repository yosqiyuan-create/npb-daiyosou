"""アイコンを作る（黄と黒の地に野球ボール）"""
import os
from PIL import Image, ImageDraw
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def icon(size):
    s = 4
    S = size * s
    im = Image.new("RGB", (S, S), (20, 20, 20))
    d = ImageDraw.Draw(im)
    w = S // 9
    for i in range(-1, 12, 2):
        d.rectangle([i * w, 0, i * w + w - 1, S], fill=(244, 208, 0))
    r = int(S * 0.34)
    c = S // 2
    d.ellipse([c - r - S // 40, c - r - S // 40, c + r + S // 40, c + r + S // 40], fill=(20, 20, 20))
    d.ellipse([c - r, c - r, c + r, c + r], fill=(250, 250, 248))
    red = (200, 30, 40)
    lw = max(2, S // 70)
    d.arc([c - r - int(r * 0.9), c - r, c - r + int(r * 0.9), c + r], -60, 60, fill=red, width=lw)
    d.arc([c + r - int(r * 0.9), c - r, c + r + int(r * 0.9), c + r], 120, 240, fill=red, width=lw)
    return im.resize((size, size), Image.LANCZOS)
os.makedirs(os.path.join(ROOT, "icons"), exist_ok=True)
icon(192).save(os.path.join(ROOT, "icons", "icon-192.png"))
icon(512).save(os.path.join(ROOT, "icons", "icon-512.png"))
icon(180).save(os.path.join(ROOT, "icons", "apple-touch-icon.png"))
