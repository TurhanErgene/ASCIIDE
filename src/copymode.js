import { T } from './theme.js';

// Copy mode for a terminal: the screen stops following the shell, a cursor
// moves over the output and its scrollback, and a selection can be copied.
// Keys follow less/vim habits but arrows, PgUp/PgDn and Home/End work too.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isWord = (c) => /[\p{L}\p{N}_]/u.test(c || '');
const before = (a, b) => a.y < b.y || (a.y === b.y && a.x <= b.x);

export class CopyMode {
  constructor(term) {
    this.t = term;
    const c = term.cursorPos();
    this.y = c.y; // absolute buffer line
    this.x = c.x;
    this.top = term.viewTop;
    this.anchor = null; // { x, y } where the selection started
    this.lineMode = false;
    this.query = '';
  }

  get rows() {
    return this.t.rows;
  }

  get cols() {
    return this.t.cols;
  }

  get last() {
    return Math.max(0, this.t.lineCount - 1);
  }

  text(y) {
    return this.t.lineText(y);
  }

  move(dy, dx = 0) {
    this.y = clamp(this.y + dy, 0, this.last);
    this.x = clamp(this.x + dx, 0, this.cols - 1);
  }

  lineEnd() {
    this.x = clamp(this.text(this.y).length - 1, 0, this.cols - 1);
  }

  wordRight() {
    const l = this.text(this.y);
    let i = this.x;
    const w = isWord(l[i]);
    while (i < l.length && isWord(l[i]) === w && l[i] !== ' ') i++;
    while (i < l.length && l[i] === ' ') i++;
    if (i >= l.length && this.y < this.last) {
      this.y++;
      this.x = 0;
    } else this.x = clamp(i, 0, this.cols - 1);
  }

  wordLeft() {
    const l = this.text(this.y);
    let i = Math.min(this.x, l.length);
    if (i === 0 && this.y > 0) {
      this.y--;
      this.x = Math.max(0, this.text(this.y).length - 1);
      return;
    }
    while (i > 0 && l[i - 1] === ' ') i--;
    const w = isWord(l[i - 1]);
    while (i > 0 && isWord(l[i - 1]) === w && l[i - 1] !== ' ') i--;
    this.x = i;
  }

  // Select the text without spaces around a cell, or a whole line.
  selectWord({ x, y }) {
    const l = this.text(y);
    let a = x;
    let b = x;
    if (l[x] && l[x] !== ' ') {
      while (a > 0 && l[a - 1] !== ' ') a--;
      while (b < l.length - 1 && l[b + 1] !== ' ') b++;
    }
    this.anchor = { x: a, y };
    this.x = b;
    this.y = y;
  }

  selectLine({ y }) {
    this.anchor = { x: 0, y };
    this.y = y;
    this.x = this.cols - 1;
  }

  range() {
    if (!this.anchor) return null;
    const cur = { x: this.x, y: this.y };
    const [a, b] = before(this.anchor, cur) ? [this.anchor, cur] : [cur, this.anchor];
    return this.lineMode ? { a: { x: 0, y: a.y }, b: { x: this.cols - 1, y: b.y } } : { a, b };
  }

  // The selected text; wrapped lines are joined without a line break.
  selectedText() {
    const r = this.range();
    if (!r) return this.text(this.y).trimEnd();
    let out = '';
    for (let y = r.a.y; y <= r.b.y; y++) {
      const from = y === r.a.y ? r.a.x : 0;
      const to = y === r.b.y ? r.b.x + 1 : this.cols;
      out += this.t.lineText(y, from, to).trimEnd();
      if (y < r.b.y && !this.t.isWrapped(y + 1)) out += '\n';
    }
    return out;
  }

  // Find q from the cursor: dir -1 = up (older output), 1 = down.
  find(q, dir) {
    if (!q) return false;
    this.query = q;
    const cs = /[A-Z]/.test(q);
    const norm = (s) => (cs ? s : s.toLowerCase());
    const qq = norm(q);
    const n = this.last + 1;
    const start = this.y;
    for (let k = 0; k <= n; k++) {
      const y = (((this.y + dir * k) % n) + n) % n;
      const l = norm(this.text(y));
      let i;
      if (dir < 0) i = k === 0 ? (this.x > 0 ? l.lastIndexOf(qq, this.x - 1) : -1) : l.lastIndexOf(qq);
      else i = l.indexOf(qq, k === 0 ? this.x + 1 : 0);
      if (i >= 0) {
        this.y = y;
        this.x = Math.min(i, this.cols - 1);
        return { wrapped: dir < 0 ? y > start : y < start };
      }
    }
    return false;
  }

  // Returns { exit: true, copy?: string } | { ask: 'search' } | { note } | null.
  handleKey(k) {
    const page = Math.max(1, this.rows - 1);
    if (k.shift && ['up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown'].includes(k.name) && !this.anchor) {
      this.anchor = { x: this.x, y: this.y };
    }
    // typed characters by what they print (G, V, N, $ ...), other keys by name
    const name = k.ctrl ? `C-${k.name}` : k.ch && k.ch !== ' ' && !k.alt ? k.ch : k.name;
    switch (name) {
      case 'up': case 'k': this.move(-1); break;
      case 'down': case 'j': this.move(1); break;
      case 'left': case 'h': this.move(0, -1); break;
      case 'right': case 'l': this.move(0, 1); break;
      case 'C-up': this.move(k.shift ? -5 : -1); break;
      case 'C-down': this.move(k.shift ? 5 : 1); break;
      case 'pageup': case 'C-b': case 'C-u': this.move(-page); break;
      case 'pagedown': case 'C-f': case 'C-d': this.move(page); break;
      case 'home': case '0': case '^': this.x = 0; break;
      case 'end': case '$': this.lineEnd(); break;
      case 'w': case 'C-right': this.wordRight(); break;
      case 'b': case 'C-left': this.wordLeft(); break;
      case 'g': case 'C-home': this.y = 0; this.x = 0; break;
      case 'G': case 'C-end': this.y = this.last; this.x = 0; break;
      case 'v': case 'space':
        this.anchor = this.anchor && !this.lineMode ? null : { x: this.x, y: this.y };
        this.lineMode = false;
        break;
      case 'V':
        this.anchor = this.anchor && this.lineMode ? null : { x: this.x, y: this.y };
        this.lineMode = !!this.anchor;
        break;
      case 'y': case 'enter': case 'C-c': return { exit: true, copy: this.selectedText() };
      case '/': case '?': return { ask: 'search' };
      case 'n': if (!this.find(this.query, -1)) return { note: `! "${this.query}" not found` }; break;
      case 'N': if (!this.find(this.query, 1)) return { note: `! "${this.query}" not found` }; break;
      case 'escape':
        if (this.anchor) this.anchor = null;
        else return { exit: true };
        break;
      case 'q': return { exit: true };
      default:
        return null;
    }
    this.follow();
    return null;
  }

  // Keep the cursor line on screen.
  follow() {
    if (this.y < this.top) this.top = this.y;
    if (this.y >= this.top + this.rows) this.top = this.y - this.rows + 1;
    this.top = clamp(this.top, 0, Math.max(0, this.t.lineCount - this.rows));
  }

  render(scr, r) {
    this.follow();
    const sel = this.range();
    const cs = /[A-Z]/.test(this.query);
    const qq = cs ? this.query : this.query.toLowerCase();
    this.t.render(scr, r, this.top, (y, x) => {
      if (sel && (y > sel.a.y || (y === sel.a.y && x >= sel.a.x)) && (y < sel.b.y || (y === sel.b.y && x <= sel.b.x))) return T.selText;
      return null;
    });
    if (qq) {
      for (let i = 0; i < Math.min(r.h, this.rows); i++) {
        const y = this.top + i;
        const l = cs ? this.text(y) : this.text(y).toLowerCase();
        for (let j = l.indexOf(qq); j >= 0; j = l.indexOf(qq, j + qq.length)) {
          for (let q = 0; q < qq.length && j + q < r.w; q++) {
            const idx = (r.y + i) * scr.cols + r.x + j + q;
            if (scr.st[idx] !== T.selText) scr.st[idx] = T.match;
          }
        }
      }
    }
    return { x: r.x + Math.min(this.x, r.w - 1), y: r.y + this.y - this.top };
  }

  status() {
    const sel = this.range();
    const what = sel ? `${this.lineMode ? 'lines' : 'selection'} ${sel.b.y - sel.a.y + 1} line${sel.b.y === sel.a.y ? '' : 's'}` : `line ${this.y + 1}/${this.last + 1}`;
    return `${what}    v select  V lines  y copy  / search  n N next  q leave`;
  }
}
