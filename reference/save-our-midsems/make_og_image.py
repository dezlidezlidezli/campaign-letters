"""
How og-image.png (the 1200x630 link-preview card) was made for Save Our Midsems.

Needs: pip install pillow fonttools brotli
Font: Archivo variable (OFL licence), e.g. from npm @fontsource-variable/archivo
      -> files/archivo-latin-wdth-normal.woff2 (axes: wght 100-900, wdth 62-125)

This is a reference, not the required approach. Rendering an HTML card with
Playwright and screenshotting it would keep the image in step with the page's
own CSS and is probably the better choice for the generator.
"""
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from PIL import Image, ImageDraw, ImageFont

VAR_FONT = "archivo-latin-wdth-normal.woff2"


def static_instance(path, out, **axes):
    font = instancer.instantiateVariableFont(TTFont(path), axes)
    font.flavor = None
    font.save(out)
    return out


cond_black = static_instance(VAR_FONT, "archivo-cond-black.ttf", wdth=62, wght=900)
medium = static_instance(VAR_FONT, "archivo-medium.ttf", wdth=100, wght=500)

W, H = 1200, 630
BLUE, WHITE = (33, 64, 196), (255, 255, 255)
im = Image.new("RGB", (W, H), BLUE)
d = ImageDraw.Draw(im, "RGBA")
big = ImageFont.truetype(cond_black, 230)
mid = ImageFont.truetype(medium, 40)
small = ImageFont.truetype(medium, 26)

x = 72
d.text((x, 40), "SAVE OUR", font=big, fill=WHITE)
d.text((x, 232), "MIDSEMS", font=big, fill=WHITE)
d.text((x, 452), "Keep exams out of the mid-semester break", font=mid, fill=WHITE)

# Semester strip: weeks 1-6, a two-week BREAK, weeks 7-12
top, h, cols = 532, 44, 14
sw = (W - 2 * x) / cols
labels = ["1", "2", "3", "4", "5", "6", None, None, "7", "8", "9", "10", "11", "12"]
d.rectangle([x, top, W - x, top + h], outline=(255, 255, 255, 140), width=2)
i = 0
while i < cols:
    x0 = x + i * sw
    if labels[i] is None:
        d.rectangle([x0, top, x0 + 2 * sw, top + h], fill=WHITE)
        tw = d.textlength("BREAK", font=small)
        d.text((x0 + sw - tw / 2, top + 8), "BREAK", font=small, fill=BLUE)
        i += 2
        continue
    if i > 0 and labels[i - 1] is not None:
        d.line([x0, top, x0, top + h], fill=(255, 255, 255, 90), width=1)
    tw = d.textlength(labels[i], font=small)
    d.text((x0 + sw / 2 - tw / 2, top + 8), labels[i], font=small, fill=(255, 255, 255, 200))
    i += 1

im.save("og-image.png", optimize=True)
