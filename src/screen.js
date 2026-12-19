import { charWidth } from './width.js';

// A double-buffered cell grid. Each frame the UI draws everything into the
// back buffer; flush() sends only the cells that changed since last frame.
// A cell holds one character and an SGR style string. The right half of a
// double-width character is stored as '' so it is never written on its own.

export class Screen {
  constructor(write) {
    this.write = write;
    this.cols = 0;
    this.rows = 0;
    this.ch = [];
    this.st = [];
    this.fch = null; // front buffer: what the real terminal shows
    this.fst = null;
    this.base = ''; // SGR every cell starts from (a theme's background and text)
    this.cursorColor = null; // "#rrggbb", or null for the terminal's own
    this.cursorSent = null; // what the terminal was last told
  }

  // The theme's base style and cursor colour; a change repaints everything.
  setLook(base, cursorColor) {
    if (base === this.base && cursorColor === this.cursorColor) return;
    this.base = base;
    this.cursorColor = cursorColor;
    this.fch = null;
  }

  // Escape code that gives the terminal its own cursor colour back, if needed.
  resetCursor() {
    const out = this.cursorSent ? '\x1b]112\x07' : '';
    this.cursorSent = null;
    return out;
  }

  resize(cols, rows) {
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);
    const n = this.cols * this.rows;
    this.ch = new Array(n).fill(' ');
    this.st = new Array(n).fill('');
    this.fch = null; // force a full repaint
    this.fst = null;
  }

  clear() {
    this.ch.fill(' ');
    this.st.fill('');
  }

  set(x, y, c, style = '') {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    if (c !== '') {
      // Overwriting half of a wide character orphans the other half.
      if (this.ch[i] === '' && x > 0) this.ch[i - 1] = ' ';
      if (x + 1 < this.cols && this.ch[i + 1] === '') this.ch[i + 1] = ' ';
    }
    this.ch[i] = c;
    this.st[i] = style;
  }

  fill(x, y, w, h, c = ' ', style = '') {
    for (let r = y; r < y + h; r++) for (let q = x; q < x + w; q++) this.set(q, r, c, style);
  }

  // Draw text clipped to maxW columns; returns the columns used.
  text(x, y, str, style = '', maxW = Infinity) {
    if (y < 0 || y >= this.rows) return 0;
    const limit = Math.min(this.cols, x + maxW);
    let cx = x;
    for (const c of str) {
      const cp = c.codePointAt(0);
      const w = charWidth(cp);
      if (w === 0) continue;
      if (cx + w > limit) break;
      const shown = cp < 0x20 || cp === 0x7f ? '?' : c;
      this.set(cx, y, shown, style);
      if (w === 2) this.set(cx + 1, y, '', style);
      cx += w;
    }
    return cx - x;
  }

  flush(cursor) {
    const { cols, rows } = this;
    const sgr = (st) => `\x1b[0${this.base && ';' + this.base}${st && ';' + st}m`;
    let out = '\x1b[?2026h'; // synchronized update (ignored where unsupported)
    if (!this.fch) {
      out += this.cursorColor ? `\x1b]12;${this.cursorColor}\x07` : this.resetCursor();
      this.cursorSent = this.cursorColor;
      out += `${sgr('')}\x1b[2J`;
      this.fch = new Array(cols * rows).fill(null);
      this.fst = new Array(cols * rows).fill(null);
    }
    let cur = null;
    for (let y = 0; y < rows; y++) {
      const row = y * cols;
      let a = -1;
      let b = -1;
      for (let x = 0; x < cols; x++) {
        const i = row + x;
        if (this.ch[i] !== this.fch[i] || this.st[i] !== this.fst[i]) {
          if (a < 0) a = x;
          b = x;
        }
      }
      // Never write the bottom-right cell: on Windows (ConPTY) that can wrap
      // and scroll the whole screen up a line.
      // A blank there is drawn by erasing to the end of the line instead.
      const corner = y === rows - 1 && b === cols - 1;
      if (corner) {
        const i = row + b--;
        if (this.ch[i] === ' ') {
          out += `\x1b[${rows};${cols}H${sgr(this.st[i])}\x1b[K`;
          cur = this.st[i];
          this.fch[i] = ' ';
          this.fst[i] = this.st[i];
        }
      }
      if (a < 0 || b < a) continue;
      if (a > 0 && this.ch[row + a] === '') a--; // start on the wide char itself
      out += `\x1b[${y + 1};${a + 1}H`;
      for (let x = a; x <= b; x++) {
        const i = row + x;
        const c = this.ch[i];
        this.fch[i] = c;
        this.fst[i] = this.st[i];
        if (c === '') continue;
        if (this.st[i] !== cur) {
          cur = this.st[i];
          out += sgr(cur);
        }
        out += c;
      }
    }
    out += '\x1b[0m';
    if (cursor) out += `\x1b[${cursor.y + 1};${cursor.x + 1}H\x1b[?25h`;
    else out += '\x1b[?25l';
    out += '\x1b[?2026l';
    this.write(out);
  }
}
