// Completion for the editor: words from the open files and the language's
// keywords, plus whatever a language server suggests (see lsp.js).
import { T } from './theme.js';
import { strWidth, truncate } from './width.js';

const WORD = /[\p{L}\p{N}_$]/u;
const WORDS_RE = /[\p{L}_$][\p{L}\p{N}_$]{2,}/gu;
const MAX_LINES = 20000; // per file, so huge files stay fast
const SHOW = 8;

// Common names worth offering before they appear in any open file.
const BUILTINS = {
  py: 'True False None self print len range enumerate isinstance dict list tuple set str int float bool open super Exception ValueError',
  verilog: '$display $monitor $finish $stop $time $random $readmemh $readmemb $clog2 $signed $unsigned',
  js: 'console require module exports Promise undefined null true false JSON Object Array Math',
};

// The word being typed: [start, cursor) on the cursor's line.
export function prefixAt(line, cx) {
  let a = cx;
  while (a > 0 && WORD.test(line[a - 1])) a--;
  return { start: a, prefix: line.slice(a, cx) };
}

export function wordsOf(docs, skip = null) {
  const out = new Map(); // word -> count
  for (const d of docs) {
    const n = Math.min(d.lines.length, MAX_LINES);
    for (let i = 0; i < n; i++) {
      if (d === skip?.doc && i === skip.line) continue; // not the word being typed
      for (const m of d.lines[i].matchAll(WORDS_RE)) out.set(m[0], (out.get(m[0]) || 0) + 1);
    }
  }
  return out;
}

export function keywordsFor(lang) {
  const extra = (BUILTINS[lang?.id] || '').split(' ').filter(Boolean);
  return [...(lang?.kw || []), ...extra].filter((w) => w.length >= 2);
}

// Rank candidates for a prefix: same-case prefix first, then more frequent,
// then shorter.
export function rank(prefix, words) {
  const p = prefix.toLowerCase();
  const out = [];
  for (const [w, count] of words) {
    if (w === prefix || !w.toLowerCase().startsWith(p)) continue;
    out.push({ label: w, kind: 'abc', score: (w.startsWith(prefix) ? 1000 : 0) + Math.min(count, 50) * 4 - w.length });
  }
  return out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
}

// A name that brings an import along says from where.
const shown = (it) => (it.from ? `${it.label}  ${it.from}` : it.label);

export class Completion {
  constructor(doc, line, start, prefix) {
    this.doc = doc;
    this.line = line;
    this.start = start;
    this.prefix = prefix;
    this.items = [];
    this.sel = 0;
    this.top = 0;
  }

  setItems(items) {
    const seen = new Set();
    this.items = items.filter((it) => {
      const key = `${it.insert ?? it.label} ${it.from || ''}`;
      return !seen.has(key) && seen.add(key);
    });
    this.sel = Math.min(this.sel, Math.max(0, this.items.length - 1));
  }

  get selected() {
    return this.items[this.sel];
  }

  move(d) {
    const n = this.items.length;
    if (!n) return;
    this.moved = true; // the user picks, so Tab is not for a snippet
    this.sel = (this.sel + d + n) % n;
  }

  // Draw under (or above) the cursor; c is the cursor's screen position.
  render(scr, c, area) {
    if (!c || !this.items.length) return;
    const n = Math.min(SHOW, this.items.length);
    if (this.sel < this.top) this.top = this.sel;
    if (this.sel >= this.top + n) this.top = this.sel - n + 1;
    const labelW = Math.min(40, Math.max(...this.items.map((it) => strWidth(shown(it)))));
    const w = Math.min(area.w, labelW + 8);
    const x = Math.max(area.x, Math.min(c.x - strWidth(this.prefix), area.x + area.w - w));
    const below = c.y + 1 + n <= area.y + area.h;
    const y0 = below ? c.y + 1 : Math.max(area.y, c.y - n);
    for (let i = 0; i < n; i++) {
      const it = this.items[this.top + i];
      const on = this.top + i === this.sel;
      const st = on ? T.overlaySel : T.overlay;
      scr.fill(x, y0 + i, w, 1, ' ', st);
      scr.text(x + 1, y0 + i, truncate(shown(it), w - 7), st);
      scr.text(x + w - 5, y0 + i, (it.kind || '').padStart(4).slice(0, 4), on ? st : T.overlayDim);
    }
    if (this.items.length > n) scr.text(x + w - 1, y0 + n - 1, '+', T.overlayDim);
  }
}
