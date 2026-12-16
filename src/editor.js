import fs from 'node:fs';
import path from 'node:path';
import { T } from './theme.js';
import { charWidth } from './width.js';

// A plain-text editing window: cursor, scrolling, auto-indent, undo/redo.

const TAB = 4;
const MAX_BYTES = 8 * 1024 * 1024;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isWord = (c) => /[\p{L}\p{N}_]/u.test(c);
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;
const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;

function cpWidth(cp, v) {
  if (cp === 9) return TAB - (v % TAB);
  return charWidth(cp);
}

// Column on screen for string index `idx` (tabs expanded).
export function visCol(line, idx) {
  let v = 0;
  for (let i = 0; i < idx && i < line.length; ) {
    const cp = line.codePointAt(i);
    v += cpWidth(cp, v);
    i += cp > 0xffff ? 2 : 1;
  }
  return v;
}

// String index nearest to screen column `target`.
export function idxAtVis(line, target) {
  let v = 0;
  let i = 0;
  while (i < line.length) {
    const cp = line.codePointAt(i);
    const w = cpWidth(cp, v);
    if (v + w > target) break;
    v += w;
    i += cp > 0xffff ? 2 : 1;
  }
  return i;
}

export class Doc {
  constructor({ file = null, title = null, text = '', readOnly = false } = {}) {
    this.file = file;
    this.title = title || (file ? path.basename(file) : 'untitled');
    this.eol = text.includes('\r\n') ? '\r\n' : '\n';
    this.lines = text.split(/\r?\n/);
    this.readOnly = readOnly;
    this.dirty = false;
    this.useTabs = this.lines.some((l) => l.startsWith('\t'));
    this.cy = 0;
    this.cx = 0;
    this.want = 0; // remembered column for up/down
    this.top = 0;
    this.left = 0;
    this.undoStack = [];
    this.redoStack = [];
    this.lastKind = '';
    this.lastAt = 0;
    this.blocked = false;
  }

  static load(file) {
    const st = fs.statSync(file);
    if (st.size > MAX_BYTES) return new Doc({ file, text: `[${path.basename(file)} is too large to open here: ${st.size} bytes]`, readOnly: true });
    const buf = fs.readFileSync(file);
    if (buf.subarray(0, 8000).includes(0)) return new Doc({ file, text: `[binary file, ${st.size} bytes]`, readOnly: true });
    return new Doc({ file, text: buf.toString('utf8') });
  }

  save() {
    if (this.readOnly) throw new Error('this window is read-only');
    if (!this.file) throw new Error('this window has no file');
    fs.writeFileSync(this.file, this.lines.join(this.eol));
    this.dirty = false;
    this.lastKind = '';
  }

  line() {
    return this.lines[this.cy];
  }

  setX(x) {
    this.cx = x;
    this.want = visCol(this.line(), x);
  }

  // Record an undo point before a change. Typing bursts are grouped.
  edit(kind) {
    if (this.readOnly) {
      this.blocked = true;
      return false;
    }
    const now = Date.now();
    if (kind !== this.lastKind || now - this.lastAt > 1000 || kind === 'newline') {
      this.undoStack.push({ lines: this.lines.slice(), cy: this.cy, cx: this.cx });
      if (this.undoStack.length > 500) this.undoStack.shift();
      this.redoStack = [];
    }
    this.lastKind = kind;
    this.lastAt = now;
    this.dirty = true;
    return true;
  }

  swap(from, to) {
    const s = from.pop();
    if (!s) return false;
    to.push({ lines: this.lines.slice(), cy: this.cy, cx: this.cx });
    this.lines = s.lines;
    this.cy = clamp(s.cy, 0, this.lines.length - 1);
    this.setX(clamp(s.cx, 0, this.line().length));
    this.lastKind = '';
    this.dirty = true;
    return true;
  }

  insertText(text) {
    const parts = text.replace(/\r\n?/g, '\n').split('\n');
    if (!this.edit(parts.length > 1 ? 'paste' : 'type')) return;
    const l = this.line();
    const before = l.slice(0, this.cx);
    const after = l.slice(this.cx);
    if (parts.length === 1) {
      this.lines[this.cy] = before + parts[0] + after;
      this.setX(this.cx + parts[0].length);
      return;
    }
    const last = parts[parts.length - 1];
    this.lines.splice(this.cy, 1, before + parts[0], ...parts.slice(1, -1), last + after);
    this.cy += parts.length - 1;
    this.setX(last.length);
  }

  newline() {
    if (!this.edit('newline')) return;
    const l = this.line();
    const indent = l.match(/^[ \t]*/)[0].slice(0, this.cx);
    this.lines.splice(this.cy, 1, l.slice(0, this.cx), indent + l.slice(this.cx));
    this.cy++;
    this.setX(indent.length);
  }

  backspace() {
    if (this.cx === 0 && this.cy === 0) return;
    if (!this.edit('delete')) return;
    const l = this.line();
    if (this.cx > 0) {
      let n = isLow(l.charCodeAt(this.cx - 1)) && this.cx >= 2 ? 2 : 1;
      if (!this.useTabs && /^ +$/.test(l.slice(0, this.cx))) n = ((this.cx - 1) % TAB) + 1; // soft tab
      this.lines[this.cy] = l.slice(0, this.cx - n) + l.slice(this.cx);
      this.setX(this.cx - n);
    } else {
      const prev = this.lines[this.cy - 1];
      this.lines.splice(this.cy - 1, 2, prev + l);
      this.cy--;
      this.setX(prev.length);
    }
  }

  del() {
    const l = this.line();
    if (this.cx >= l.length && this.cy >= this.lines.length - 1) return;
    if (!this.edit('delete')) return;
    if (this.cx < l.length) {
      const n = isHigh(l.charCodeAt(this.cx)) ? 2 : 1;
      this.lines[this.cy] = l.slice(0, this.cx) + l.slice(this.cx + n);
    } else {
      this.lines.splice(this.cy, 2, l + this.lines[this.cy + 1]);
    }
  }

  indent(out) {
    if (out) {
      const m = this.line().match(/^(\t| {1,4})/);
      if (!m || !this.edit('indent')) return;
      this.lines[this.cy] = this.line().slice(m[0].length);
      this.setX(Math.max(0, this.cx - m[0].length));
      return;
    }
    if (this.useTabs) return this.insertText('\t');
    const v = visCol(this.line(), this.cx);
    this.insertText(' '.repeat(TAB - (v % TAB)));
  }

  moveV(n) {
    this.cy = clamp(this.cy + n, 0, this.lines.length - 1);
    this.cx = idxAtVis(this.line(), this.want);
  }

  left() {
    if (this.cx > 0) this.setX(this.cx - (isLow(this.line().charCodeAt(this.cx - 1)) && this.cx >= 2 ? 2 : 1));
    else if (this.cy > 0) {
      this.cy--;
      this.setX(this.line().length);
    }
  }

  right() {
    const l = this.line();
    if (this.cx < l.length) this.setX(this.cx + (isHigh(l.charCodeAt(this.cx)) ? 2 : 1));
    else if (this.cy < this.lines.length - 1) {
      this.cy++;
      this.setX(0);
    }
  }

  wordLeft() {
    if (this.cx === 0) return this.left();
    const l = this.line();
    let i = this.cx;
    while (i > 0 && /\s/.test(l[i - 1])) i--;
    if (i > 0) {
      const w = isWord(l[i - 1]);
      while (i > 0 && !/\s/.test(l[i - 1]) && isWord(l[i - 1]) === w) i--;
    }
    this.setX(i);
  }

  wordRight() {
    const l = this.line();
    if (this.cx >= l.length) return this.right();
    let i = this.cx;
    while (i < l.length && /\s/.test(l[i])) i++;
    if (i < l.length) {
      const w = isWord(l[i]);
      while (i < l.length && !/\s/.test(l[i]) && isWord(l[i]) === w) i++;
    }
    this.setX(i);
  }

  home() {
    const ind = this.line().match(/^\s*/)[0].length;
    this.setX(this.cx === ind ? 0 : ind);
  }

  // Returns a message for the status bar, or null.
  handleKey(k, pageH) {
    this.blocked = false;
    let msg = null;
    if (k.name === 'paste') this.insertText(k.text);
    else if (k.ctrl && !k.alt) {
      switch (k.name) {
        case 's':
          try {
            this.save();
            msg = `saved ${this.title}`;
          } catch (e) {
            msg = `! ${e.message}`;
          }
          break;
        case 'z': if (!this.swap(this.undoStack, this.redoStack)) msg = 'nothing to undo'; break;
        case 'y': if (!this.swap(this.redoStack, this.undoStack)) msg = 'nothing to redo'; break;
        case 'left': this.wordLeft(); break;
        case 'right': this.wordRight(); break;
        case 'home': this.cy = 0; this.setX(0); break;
        case 'end': this.cy = this.lines.length - 1; this.setX(this.line().length); break;
        case 'up': this.top = Math.max(0, this.top - 1); if (this.cy >= this.top + pageH) this.moveV(-1); break;
        case 'down': this.top = Math.min(this.lines.length - 1, this.top + 1); if (this.cy < this.top) this.moveV(1); break;
      }
    } else if (!k.alt) {
      switch (k.name) {
        case 'up': this.moveV(-1); break;
        case 'down': this.moveV(1); break;
        case 'left': this.left(); break;
        case 'right': this.right(); break;
        case 'home': this.home(); break;
        case 'end': this.setX(this.line().length); break;
        case 'pageup': this.top = Math.max(0, this.top - (pageH - 1)); this.moveV(-(pageH - 1)); break;
        case 'pagedown': this.top = Math.min(Math.max(0, this.lines.length - pageH), this.top + (pageH - 1)); this.moveV(pageH - 1); break;
        case 'enter': this.newline(); break;
        case 'backspace': this.backspace(); break;
        case 'delete': this.del(); break;
        case 'tab': this.indent(k.shift); break;
        default: if (k.ch) this.insertText(k.ch);
      }
    }
    if (this.blocked) msg = '! this window is read-only';
    return msg;
  }

  // Draw into rect r; returns the screen cursor position when focused.
  render(scr, r, focused) {
    const digits = String(this.lines.length).length;
    const gw = digits + 4; // " 12 | "
    const tw = Math.max(1, r.w - gw);
    if (this.cy < this.top) this.top = this.cy;
    if (this.cy >= this.top + r.h) this.top = this.cy - r.h + 1;
    const vc = visCol(this.line(), this.cx);
    if (vc < this.left) this.left = vc;
    if (vc >= this.left + tw) this.left = vc - tw + 1;
    for (let i = 0; i < r.h; i++) {
      const ln = this.top + i;
      const y = r.y + i;
      if (ln >= this.lines.length) {
        scr.text(r.x, y, ' '.repeat(digits) + '~', T.dim);
        continue;
      }
      scr.text(r.x, y, String(ln + 1).padStart(digits + 1) + ' | ', ln === this.cy ? T.gutterCur : T.gutter);
      this.drawLine(scr, r.x + gw, y, this.lines[ln], tw);
    }
    return focused ? { x: r.x + gw + vc - this.left, y: r.y + this.cy - this.top } : null;
  }

  drawLine(scr, x, y, line, tw) {
    const L = this.left;
    let v = 0;
    for (let i = 0; i < line.length; ) {
      const cp = line.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      i += ch.length;
      const w = cpWidth(cp, v);
      if (v >= L + tw) break;
      if (cp === 9) {
        v += w;
        continue;
      }
      if (w > 0 && v >= L && v + w <= L + tw) {
        if (cp < 0x20 || cp === 0x7f) scr.set(x + v - L, y, '?', T.dim);
        else {
          scr.set(x + v - L, y, ch, '');
          if (w === 2) scr.set(x + v - L + 1, y, '', '');
        }
      }
      v += w;
    }
  }

  status() {
    const col = visCol(this.line(), this.cx) + 1;
    return `Ln ${this.cy + 1}, Col ${col}  ${this.eol === '\r\n' ? 'CRLF' : 'LF'}  ${this.useTabs ? 'Tabs' : 'Spaces:4'}${this.readOnly ? '  [read-only]' : ''}`;
  }
}
