import { T } from './theme.js';
import { wordStart } from './lineinput.js';
import { strWidth, truncate } from './width.js';

// Overlay picker used for the command palette and quick-open.
// Type to filter (fuzzy), Up/Down to pick, Enter to run, Esc to close.

const BOUNDARY = '/\\._- :';

// Fuzzy score: every query char must appear in order. Consecutive matches,
// matches at word starts and short texts score higher. -1 = no match.
export function fuzzyScore(text, q) {
  if (!q) return 0;
  let ti = 0;
  let prev = -2;
  let score = 0;
  for (const c of q) {
    const i = text.indexOf(c, ti);
    if (i < 0) return -1;
    score += i === prev + 1 ? 6 : 1;
    if (i === 0 || BOUNDARY.includes(text[i - 1])) score += 4;
    prev = i;
    ti = i + 1;
  }
  return score - text.length * 0.02;
}

// "path:line" for the right side of a wide list; a long path loses its start.
export function placed(app, at) {
  const room = Math.max(12, Math.floor(Math.min(130, app.scr.cols - 4) / 2));
  return at.length > room ? `~${at.slice(1 - room)}` : at;
}

export class Palette {
  // items: [{ label, keys?, run, match? }]; match is the text to search (defaults to label)
  // onPick(item) is called as the marked item changes and onCancel() on Esc,
  // for lists that show a preview; `current` is the item to start on, and
  // `width` makes a narrow list at the right edge, to leave the rest in view.
  constructor(items, { title = 'COMMANDS', note = '', boost = null, width = 0, wide = false, current = null, onPick = null, onCancel = null, onTab = null, q = '', foot = '', empty = 'no match' } = {}) {
    this.all = items;
    this.title = title;
    this.note = note;
    this.boost = boost; // optional (item, q) => extra score
    this.q = q;
    this.onTab = onTab; // onTab(q): Tab goes to another list with the same text
    this.foot = foot; // keys, on the lower edge
    this.empty = empty;
    this.width = width;
    this.wide = wide; // use most of the screen, for lines of code
    this.onPick = onPick;
    this.onCancel = onCancel;
    this.sel = q ? 0 : Math.max(0, items.indexOf(current));
    this.filter();
    this.picked = this.items[this.sel];
  }

  filter() {
    const q = this.q.toLowerCase();
    if (!q) {
      this.items = this.all.slice();
    } else {
      const scored = [];
      // In a very long list, a longer text only looks at what is left of it.
      const from = this.all.length > 5000 && this.was?.all === this.all && this.was.q && q.startsWith(this.was.q) ? this.items : this.all;
      for (const it of from) {
        const s = fuzzyScore((it.low ??= (it.match ?? it.label).toLowerCase()), q);
        if (s >= 0) scored.push([s + (this.boost ? this.boost(it, q) : 0), it]);
      }
      scored.sort((a, b) => b[0] - a[0]);
      this.items = scored.map((x) => x[1]);
    }
    this.was = { all: this.all, q };
    this.sel = Math.max(0, Math.min(this.sel, this.items.length - 1));
  }

  // Another list for the same text, with the mark on the item it was on.
  setItems(items, same = (a, b) => a === b) {
    const at = this.items[this.sel];
    this.all = items;
    this.was = null; // it may be the same list, grown
    this.filter();
    const i = at && (this.moved || !this.q) ? this.items.findIndex((x) => same(x, at)) : -1;
    if (i >= 0) this.sel = i;
    else if (!this.moved) this.sel = 0;
    this.picked = this.items[this.sel];
  }

  // Returns { close: true, run?: item } or null to stay open.
  handleKey(k) {
    const r = this.onKey(k);
    const now = this.items[this.sel];
    if (r?.close && !r.run) this.onCancel?.();
    else if (now && now !== this.picked) {
      this.picked = now;
      this.onPick?.(now);
    }
    return r;
  }

  onKey(k) {
    if (k.name === 'paste') {
      this.q += k.text.split(/\r?\n/)[0];
      this.filter();
      return null;
    }
    const n = Math.max(1, this.items.length);
    this.moved = ['up', 'down', 'pageup', 'pagedown'].includes(k.name);
    switch (k.name) {
      case 'escape': return { close: true };
      case 'enter': return { close: true, run: this.items[this.sel] };
      case 'up': this.sel = (this.sel - 1 + n) % n; return null;
      case 'down': this.sel = (this.sel + 1) % n; return null;
      case 'pageup': this.sel = Math.max(0, this.sel - 10); return null;
      case 'pagedown': this.sel = Math.min(n - 1, this.sel + 10); return null;
      case 'tab': return void this.onTab?.(this.q) ?? null;
      case 'backspace':
        this.q = k.ctrl || k.alt ? this.q.slice(0, wordStart(this.q, this.q.length)) : [...this.q].slice(0, -1).join('');
        this.filter();
        return null;
    }
    if (k.ctrl && k.name === 'u') {
      this.q = '';
      this.filter();
      return null;
    }
    if (k.ch && !k.ctrl && !k.alt) {
      this.q += k.ch;
      this.sel = 0;
      this.filter();
    }
    return null;
  }

  render(scr) {
    const W = scr.cols;
    const H = scr.rows;
    const w = Math.min(this.width || (this.wide ? 130 : 76), W - 4);
    const listH = Math.max(1, Math.min(this.items.length || 1, H - 8, 14));
    const h = listH + 4;
    const x = this.width ? W - w - 2 : Math.floor((W - w) / 2);
    const y = 2;
    scr.fill(x, y, w, h, ' ', T.overlay);
    for (let i = 1; i < w - 1; i++) {
      scr.set(x + i, y, '=', T.overlayBorder);
      scr.set(x + i, y + 2, '-', T.overlayBorder);
      scr.set(x + i, y + h - 1, '=', T.overlayBorder);
    }
    for (let j = 0; j < h; j++) {
      scr.set(x, y + j, j === 0 || j === h - 1 ? '+' : '|', T.overlayBorder);
      scr.set(x + w - 1, y + j, j === 0 || j === h - 1 ? '+' : '|', T.overlayBorder);
    }
    scr.text(x + 2, y, `[ ${this.title} ]`, T.overlayBorder);
    const count = `${this.items.length}${this.note}`;
    scr.text(x + w - 3 - count.length, y, ` ${count} `, T.overlayDim);
    if (this.foot && w > this.foot.length + 6) scr.text(x + Math.floor((w - this.foot.length - 2) / 2), y + h - 1, ` ${this.foot} `, T.overlayDim);
    const prompt = '> ' + this.q;
    scr.text(x + 2, y + 1, truncate(prompt, w - 4), T.overlay);
    const top = Math.max(0, this.sel - listH + 1);
    if (!this.items.length) scr.text(x + 2, y + 3, this.empty, T.overlayDim);
    for (let i = 0; i < listH; i++) {
      const c = this.items[top + i];
      if (!c) break;
      const row = y + 3 + i;
      const isSel = top + i === this.sel;
      const st = isSel ? T.overlaySel : T.overlay;
      scr.fill(x + 1, row, w - 2, 1, ' ', st);
      const keys = c.keys || '';
      const kw = strWidth(keys);
      scr.text(x + 2, row, truncate(c.label, w - 6 - kw), st);
      if (keys) scr.text(x + w - 2 - kw, row, keys, isSel ? st : T.overlayDim);
    }
    return { x: Math.min(x + 2 + strWidth(prompt), x + w - 2), y: y + 1 };
  }
}
