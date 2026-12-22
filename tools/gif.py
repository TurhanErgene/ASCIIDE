"""Turn the frames of tools/demo.mjs into a GIF.

usage: python tools/gif.py frames.json out.gif
"""
import json
import sys
from PIL import Image, ImageDraw, ImageFont
from shot import DEFAULT_BG, DEFAULT_FG, color

SIZE = 15
FONT = ImageFont.truetype('C:/Windows/Fonts/consola.ttf', SIZE)
BOLD = ImageFont.truetype('C:/Windows/Fonts/consolab.ttf', SIZE)
CW, CH, PAD, STRIP = round(FONT.getlength('M')), round(SIZE * 1.22), 10, 34


def draw(f, cols, rows):
    w = cols * CW + PAD * 2
    img = Image.new('RGB', (w, rows * CH + PAD * 2 + STRIP), DEFAULT_BG)
    d = ImageDraw.Draw(img)
    for y, row in enumerate(f['cells']):
        for x, (text, fg, bg, flags) in enumerate(row):
            a, b = color(fg, DEFAULT_FG), color(bg, DEFAULT_BG)
            if 'i' in flags:
                a, b = b, a
            if 'd' in flags:
                a = tuple(int(v * 0.6) for v in a)
            px, py = PAD + x * CW, PAD + y * CH
            if b != DEFAULT_BG:
                d.rectangle([px, py, px + CW - 1, py + CH - 1], fill=b)
            if text and text != ' ':
                d.text((px, py + 1), text, font=BOLD if 'b' in flags else FONT, fill=a)
    c = f['cursor']
    if c:
        px, py = PAD + c['x'] * CW, PAD + c['y'] * CH
        d.rectangle([px, py + CH - 3, px + CW - 1, py + CH - 1], fill=(230, 230, 230))
    y = rows * CH + PAD * 2
    d.rectangle([0, y, w, y + STRIP], fill=(28, 28, 28))
    d.text((w / 2, y + STRIP / 2), f['caption'], font=BOLD, fill=(255, 175, 0), anchor='mm')
    return img


def main():
    data = json.load(open(sys.argv[1], encoding='utf8'))
    images = [draw(f, data['cols'], data['rows']) for f in data['frames']]
    # One palette for all of them, so nothing flickers.
    sheet = Image.new('RGB', (images[0].width, images[0].height * len(images)))
    for i, im in enumerate(images):
        sheet.paste(im, (0, i * images[0].height))
    pal = sheet.quantize(96, dither=Image.Dither.NONE)
    out = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in images]
    out[0].save(sys.argv[2], save_all=True, append_images=out[1:], duration=[f['ms'] for f in data['frames']], loop=0, optimize=False, disposal=1)


if __name__ == '__main__':
    main()
