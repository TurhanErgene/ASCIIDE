import { T } from './theme.js';
import { strWidth } from './width.js';

// ASCII box. Focused boxes use '=' rails so focus reads even without colour.
//   +-[ title ]-----+      +=[ title ]=====+
//   |               |      |               |
//   +---------------+      +===============+
export function box(scr, r, focused) {
  const { x, y, w, h } = r;
  const st = focused ? T.borderFocus : T.border;
  const hz = focused ? '=' : '-';
  for (let i = 1; i < w - 1; i++) {
    scr.set(x + i, y, hz, st);
    scr.set(x + i, y + h - 1, hz, st);
  }
  for (let j = 1; j < h - 1; j++) {
    scr.set(x, y + j, '|', st);
    scr.set(x + w - 1, y + j, '|', st);
  }
  for (const [cx, cy] of [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1]]) scr.set(cx, cy, '+', st);
}

export function inner(r) {
  return { x: r.x + 1, y: r.y + 1, w: Math.max(0, r.w - 2), h: Math.max(0, r.h - 2) };
}

// Tabs drawn into a box's top rail: "+=[ 1:pwsh ]= 2:bash ==== hint =+".
// items: [{ label, active }]. Scrolls so the active tab stays visible.
export function tabs(scr, r, items, focused, hint = '') {
  const hintW = hint ? strWidth(hint) + 2 : 0;
  const start = r.x + 2;
  const end = r.x + r.w - 2 - hintW;
  const widths = items.map((it) => strWidth(it.label) + 2);
  let first = 0;
  const activeAt = Math.max(0, items.findIndex((it) => it.active));
  const span = (a, b) => widths.slice(a, b + 1).reduce((s, w) => s + w + 1, 0);
  while (first < activeAt && start + 2 + span(first, activeAt) > end) first++;
  let cx = start;
  if (first > 0) cx += scr.text(cx, r.y, '<', T.dim) + 1;
  for (let i = first; i < items.length; i++) {
    const it = items[i];
    if (cx + widths[i] > end) {
      scr.text(cx, r.y, '>', T.dim);
      break;
    }
    const text = it.active ? `[${it.label}]` : ` ${it.label} `;
    const st = it.active ? (focused ? T.tabActive : T.tabActiveDim) : T.tabInactive;
    cx += scr.text(cx, r.y, text, st) + 1;
  }
  if (hint) scr.text(r.x + r.w - 1 - hintW, r.y, ` ${hint} `, focused ? T.titleFocus : T.title);
}
