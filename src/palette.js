import { T } from './theme.js';
import { strWidth, truncate } from './width.js';

// Command palette: type to filter, Up/Down to pick, Enter to run, Esc to close.

function fuzzy(text, q) {
  let i = 0;
  for (const c of text) if (i < q.length && c === q[i]) i++;
  return i === q.length;
}

export class Palette {
  constructor(commands) {
    this.all = commands;
    this.q = '';
    this.sel = 0;
    this.filter();
  }

  filter() {
    const q = this.q.toLowerCase();
    this.items = this.all.filter((c) => fuzzy(c.label.toLowerCase(), q));
    this.sel = Math.max(0, Math.min(this.sel, this.items.length - 1));
  }

  // Returns { close: true, run?: command } or null to stay open.
  handleKey(k) {
    if (k.name === 'paste') {
      this.q += k.text.split(/\r?\n/)[0];
      this.filter();
      return null;
    }
    switch (k.name) {
      case 'escape': return { close: true };
      case 'enter': return { close: true, run: this.items[this.sel] };
      case 'up': this.sel = (this.sel - 1 + this.items.length) % Math.max(1, this.items.length); return null;
      case 'down': this.sel = (this.sel + 1) % Math.max(1, this.items.length); return null;
      case 'backspace':
        this.q = [...this.q].slice(0, -1).join('');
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
    const w = Math.min(70, W - 4);
    const listH = Math.max(1, Math.min(this.items.length || 1, H - 8, 14));
    const h = listH + 4;
    const x = Math.floor((W - w) / 2);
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
    scr.text(x + 2, y, '[ COMMANDS ]', T.overlayBorder);
    const prompt = '> ' + this.q;
    scr.text(x + 2, y + 1, truncate(prompt, w - 4), T.overlay);
    const top = Math.max(0, this.sel - listH + 1);
    if (!this.items.length) scr.text(x + 2, y + 3, 'no matching command', T.overlayDim);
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
