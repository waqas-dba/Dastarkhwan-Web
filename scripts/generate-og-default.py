#!/usr/bin/env python3
"""Regenerates public/og-default.png (1200x630 branded link-preview card, D-144).

The PNG itself is not committed (snapshot pushes carry UTF-8 only); the API
host serves an embedded copy at /og-default.png. Run this only for split
static hosting that needs the file beside the SPA. Requires Pillow.
"""
import glob
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
img = Image.new("RGB", (W, H), (20, 90, 70))  # brand #145A46
d = ImageDraw.Draw(img)
d.rectangle([0, H - 28, W, H], fill=(217, 154, 43))  # saffron #D99A2B
d.ellipse([W - 340, -180, W + 180, 340], outline=(217, 154, 43), width=10)
d.ellipse([W - 260, -100, W + 100, 260], outline=(247, 246, 242), width=4)

fonts = glob.glob("/usr/share/fonts/**/*.ttf", recursive=True)


def font(size, bold=False):
    cands = [f for f in fonts if ("Bold" in f) == bold and "DejaVu" in f] or fonts
    return ImageFont.truetype(cands[0], size)


d.text((90, 190), "Dastarkhwan", font=font(104, True), fill=(247, 246, 242))
d.text((94, 330), "Online ordering for restaurants and cafés", font=font(42), fill=(247, 246, 242))
d.text((94, 395), "See the menu. Order in minutes.", font=font(42), fill=(217, 154, 43))
img.quantize(colors=64, method=Image.MEDIANCUT).save("public/og-default.png", optimize=True)
print("wrote public/og-default.png")
