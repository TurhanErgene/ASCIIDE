"""Render a screen dump (from test/drive.mjs) to a PNG, like a terminal would.

usage: python tools/shot.py dump.json out.png [title]
"""
import json
import sys
from collections import Counter
from PIL import Image, ImageDraw, ImageFont

# Windows Terminal "Campbell" scheme for the 16 base colours.
BASE = ['0c0c0c', 'c50f1f', '13a10e', 'c19c00', '0037da', '881798', '3a96dd', 'cccccc',
        '767676', 'e74856', '16c60c', 'f9f1a5', '3b78ff', 'b4009e', '61d6d6', 'f2f2f2']
DEFAULT_FG = (204, 204, 204)
DEFAULT_BG = (12, 12, 12)


def palette(n):
    if n < 16:
        h = BASE[n]
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    if n < 232:
        n -= 16
        steps = [0, 95, 135, 175, 215, 255]
        return (steps[n // 36], steps[(n // 6) % 6], steps[n % 6])
    v = 8 + (n - 232) * 10
    return (v, v, v)


def color(c, default):
    mode, value = c
    if mode == 'p':
        return palette(value)
    if mode == 'rgb':
        return ((value >> 16) & 255, (value >> 8) & 255, value & 255)
    return default


def main():
    dump = json.load(open(sys.argv[1], encoding='utf8'))
    out = sys.argv[2]
    size = 18
    font = ImageFont.truetype('C:/Windows/Fonts/consola.ttf', size)
    bold = ImageFont.truetype('C:/Windows/Fonts/consolab.ttf', size)
    cw = round(font.getlength('M'))
    ch = round(size * 1.22)
    pad = 16
    rows, cols = len(dump['cells']), dump['cols']
    # A theme paints its own background: use it for the edge as well.
    seen = Counter(tuple(cell[2]) for row in dump['cells'] for cell in row)
    edge = color(seen.most_common(1)[0][0], DEFAULT_BG)
    img = Image.new('RGB', (cols * cw + pad * 2, rows * ch + pad * 2), edge)
    d = ImageDraw.Draw(img)
    for y, row in enumerate(dump['cells']):
        for x, cell in enumerate(row):
            text, fg, bg, flags = cell
            f = color(fg, DEFAULT_FG)
            b = color(bg, DEFAULT_BG)
            if 'i' in flags:
                f, b = b, f
            if 'd' in flags:
                f = tuple(int(v * 0.6) for v in f)
            px, py = pad + x * cw, pad + y * ch
            if b != edge:
                d.rectangle([px, py, px + cw - 1, py + ch - 1], fill=b)
            if text and text != ' ':
                d.text((px, py + 1), text, font=bold if 'b' in flags else font, fill=f)
    cur = dump.get('cursor')
    if cur:
        px, py = pad + cur['x'] * cw, pad + cur['y'] * ch
        d.rectangle([px, py + ch - 3, px + cw - 1, py + ch - 1], fill=dump.get('cursorColor') or (230, 230, 230))
    img.save(out)


if __name__ == '__main__':
    main()
