// Tiny wcwidth: how many terminal columns a code point takes.
// 0 for combining marks, 2 for East Asian wide characters and emoji, else 1.

const WIDE = [
  [0x1100, 0x115f], [0x2329, 0x232a], [0x2e80, 0x303e], [0x3041, 0x33ff],
  [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xa000, 0xa4cf], [0xac00, 0xd7a3],
  [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f], [0x1f900, 0x1f9ff], [0x20000, 0x2fffd], [0x30000, 0x3fffd],
];
const ZERO = [
  [0x0300, 0x036f], [0x0483, 0x0489], [0x0591, 0x05bd], [0x0610, 0x061a],
  [0x064b, 0x065f], [0x200b, 0x200f], [0x20d0, 0x20ff], [0xfe00, 0xfe0f], [0xfe20, 0xfe2f],
];

function inRanges(cp, ranges) {
  for (const [a, b] of ranges) {
    if (cp < a) return false;
    if (cp <= b) return true;
  }
  return false;
}

export function charWidth(cp) {
  if (cp < 0x300) return 1;
  if (inRanges(cp, ZERO)) return 0;
  if (inRanges(cp, WIDE)) return 2;
  return 1;
}

export function strWidth(s) {
  let w = 0;
  for (const c of s) w += charWidth(c.codePointAt(0));
  return w;
}

// Cut a string to `max` columns, marking the cut with '~'.
export function truncate(s, max) {
  if (max <= 0) return '';
  if (strWidth(s) <= max) return s;
  let out = '';
  let w = 0;
  for (const c of s) {
    const cw = charWidth(c.codePointAt(0));
    if (w + cw > max - 1) break;
    out += c;
    w += cw;
  }
  return out + '~';
}
