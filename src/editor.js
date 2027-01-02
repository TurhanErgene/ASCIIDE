import fs from 'node:fs';
import * as pairs from './pairs.js';
import path from 'node:path';
import { T } from './theme.js';
import { charWidth, strWidth, truncate } from './width.js';
import { detectLang, tokenize } from './highlight.js';
import { conflictsOf, partOf } from './conflicts.js';
import { finder } from './match.js';
import { allFolds, foldAt, foldEnd, follow } from './folds.js';

// A plain-text editing window: cursor, selection, scrolling, auto-indent,
// undo/redo, search and syntax colours.

// Indent settings (the settings file changes them).
export const editorPrefs = { tabSize: 4, insertSpaces: true, closeBrackets: true };
const MAX_BYTES = 8 * 1024 * 1024;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const BLAME_W = 17; // columns for "who and when" beside the lines
const isWord = (c) => /[\p{L}\p{N}_]/u.test(c);
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;
const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
const before = (a, b) => a.cy < b.cy || (a.cy === b.cy && a.cx < b.cx);
const MOVES = new Set(['up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown']);

const stampOf = (st) => `${st.mtimeMs}:${st.size}`;
const outdentRe = () => new RegExp(`^(\\t| {1,${editorPrefs.tabSize}})`);

function cpWidth(cp, v) {
  if (cp === 9) return editorPrefs.tabSize - (v % editorPrefs.tabSize);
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

// Smart case: a query with capitals matches case-sensitively.
export class Doc {
  constructor({ file = null, title = null, text = '', readOnly = false } = {}) {
    this.file = file;
    this.title = title || (file ? path.basename(file) : 'untitled');
    this.eol = text.includes('\r\n') ? '\r\n' : '\n';
    this.lines = text.split(/\r?\n/);
    this.readOnly = readOnly;
    this.dirty = false;
    this.stamp = ''; // the file on disk as we last saw it
    const tabbed = this.lines.some((l) => l.startsWith('\t'));
    const spaced = this.lines.some((l) => /^ {2,}\S/.test(l));
    this.useTabs = tabbed || (!spaced && !editorPrefs.insertSpaces);
    this.cy = 0;
    this.cx = 0;
    this.want = 0; // remembered column for up/down
    this.anchor = null; // other end of the selection
    this.picked = null; // the word Ctrl+D last selected
    this.extra = []; // more cursors (Ctrl+D): { anchor, cy, cx, want }
    this.multi = false; // an edit at every cursor is under way
    this.folds = new Set(); // lines whose block is hidden (folds.js)
    this.breaks = new Set(); // lines with a breakpoint (debug.js)
    this.pausedAt = null; // the line a program waits at (debug.js)
    this.seen = null; // the text these two were last right for
    this.vis = null; // with folds: the lines that show
    this.top = 0;
    this.scrollX = 0; // first visible column
    this.undoStack = [];
    this.redoStack = [];
    this.lastKind = '';
    this.lastAt = 0;
    this.blocked = false;
    this.search = ''; // highlighted while the find bar is open
    this.lang = readOnly ? null : detectLang(file);
    this.hlStates = [false];
    this.hlFrom = Infinity;
    this.rev = 0; // goes up with every change
    this.blame = null; // { lines, rev }: who last changed each line (history.js)
    this.diags = new Map(); // line -> { sev, msg, from, to } from a language server
  }

  // Diagnostics from a language server: keep the most severe per line.
  setDiagnostics(list) {
    this.diags = new Map();
    for (const g of list) {
      const ln = g.range?.start?.line ?? 0;
      const sev = g.severity || 1;
      const old = this.diags.get(ln);
      if (old && old.sev <= sev) continue;
      const end = g.range?.end;
      this.diags.set(ln, { sev, msg: String(g.message || '').split('\n')[0], from: g.range?.start?.character ?? 0, to: end?.line === ln ? end.character : Infinity });
    }
  }

  static load(file) {
    const st = fs.statSync(file);
    const d = Doc.read(file, st);
    d.stamp = stampOf(st);
    return d;
  }

  static read(file, st) {
    if (st.size > MAX_BYTES) return new Doc({ file, text: `[${path.basename(file)} is too large to open here: ${st.size} bytes]`, readOnly: true });
    const buf = fs.readFileSync(file);
    if (buf.subarray(0, 8000).includes(0)) return new Doc({ file, text: `[binary file, ${st.size} bytes]`, readOnly: true });
    return new Doc({ file, text: buf.toString('utf8') });
  }

  // Has another program written the file since we looked? Says so once.
  movedOn() {
    let now;
    try {
      now = stampOf(fs.statSync(this.file));
    } catch {
      return false; // gone, or being replaced right now
    }
    const was = this.stamp;
    this.stamp = now;
    return !!was && was !== now;
  }

  setFile(file) {
    this.file = file;
    this.title = path.basename(file);
    this.lang = this.readOnly ? null : detectLang(file);
    this.hlStates = [false];
  }

  save() {
    if (this.readOnly) throw new Error('this window is read-only');
    if (!this.file) throw new Error('this window has no file');
    fs.writeFileSync(this.file, this.lines.join(this.eol));
    this.stamp = stampOf(fs.statSync(this.file));
    this.dirty = false;
    this.lastKind = '';
    return this.onSave?.() || null; // a message for the status bar, if any
  }

  line() {
    return this.lines[this.cy];
  }

  // ------------------------------------------------------------ folding

  // Bring the folds and breakpoints in step with the text.
  sync() {
    if (!this.folds.size && !this.breaks.size) {
      this.seen = this.vis = null;
      return;
    }
    if (this.seen?.rev !== this.rev) {
      if (this.seen) {
        const to = follow(this.seen.lines, this.lines);
        for (const set of [this.folds, this.breaks]) {
          const now = [...set].map(to).filter((i) => i >= 0);
          set.clear();
          for (const i of now) set.add(i);
        }
      }
      this.seen = { rev: this.rev, lines: this.lines.slice() };
      this.vis = null;
    }
    if (!this.folds.size) return void (this.vis = null);
    if (this.vis) return;
    this.vis = [];
    let hidden = -1; // the last line some fold hides
    for (let i = 0; i < this.lines.length; i++) {
      if (this.folds.has(i)) {
        const end = foldEnd(this.lines, i);
        if (end === i) this.folds.delete(i);
        else {
          if (i > hidden) this.vis.push(i);
          hidden = Math.max(hidden, end);
          continue;
        }
      }
      if (i > hidden) this.vis.push(i);
    }
    if (!this.folds.size) this.vis = null;
  }

  // Lines and the rows they stand in, which differ once something is folded.
  // A hidden line is in the row of the one that hides it.
  rowOf(ln) {
    this.sync();
    if (!this.vis) return ln;
    let a = 0;
    let b = this.vis.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (this.vis[m] <= ln) a = m;
      else b = m - 1;
    }
    return a;
  }

  get rowCount() {
    this.sync();
    return this.vis ? this.vis.length : this.lines.length;
  }

  lineOf(row) {
    this.sync();
    return this.vis ? this.vis[clamp(row, 0, this.vis.length - 1)] : clamp(row, 0, this.lines.length - 1);
  }

  hidden(ln) {
    this.sync();
    return !!this.vis && this.vis[this.rowOf(ln)] !== ln;
  }

  // Open whatever hides a line.
  reveal(ln) {
    if (!this.hidden(ln)) return;
    for (const f of [...this.folds]) if (f < ln && foldEnd(this.lines, f) >= ln) this.folds.delete(f);
    this.vis = null;
  }

  // Fold the block at the cursor, or open it again.
  toggleFold(ln = this.cy) {
    this.sync();
    const at = this.folds.has(ln) ? ln : foldAt(this.lines, ln);
    if (at < 0) return 'nothing to fold here';
    this.vis = null;
    if (this.folds.delete(at)) return null;
    this.folds.add(at);
    this.leaveFolds();
    return null;
  }

  foldAll() {
    this.sync();
    for (const [i] of allFolds(this.lines)) this.folds.add(i);
    this.vis = null;
    if (!this.folds.size) return 'nothing to fold here';
    this.leaveFolds();
    return null;
  }

  unfoldAll() {
    this.folds.clear();
    this.vis = null;
  }

  // The cursor goes to the line that now hides it.
  leaveFolds() {
    this.extra = [];
    if (!this.hidden(this.cy)) return;
    this.anchor = null;
    this.cy = this.lineOf(this.rowOf(this.cy));
    this.setX(this.line().length);
  }

  setX(x) {
    this.cx = x;
    this.want = visCol(this.line(), x);
  }

  // ------------------------------------------------------------ selection

  selRange() {
    if (!this.anchor || (this.anchor.cy === this.cy && this.anchor.cx === this.cx)) return null;
    const cur = { cy: this.cy, cx: this.cx };
    return before(this.anchor, cur) ? { a: this.anchor, b: cur } : { a: cur, b: this.anchor };
  }

  selText() {
    const r = this.selRange();
    if (!r) return '';
    if (r.a.cy === r.b.cy) return this.lines[r.a.cy].slice(r.a.cx, r.b.cx);
    const out = [this.lines[r.a.cy].slice(r.a.cx), ...this.lines.slice(r.a.cy + 1, r.b.cy), this.lines[r.b.cy].slice(0, r.b.cx)];
    return out.join('\n');
  }

  // Remove the selected text (caller has recorded the undo point).
  dropSel() {
    const r = this.selRange();
    this.anchor = null;
    if (!r) return false;
    const head = this.lines[r.a.cy].slice(0, r.a.cx);
    const tail = this.lines[r.b.cy].slice(r.b.cx);
    this.lines.splice(r.a.cy, r.b.cy - r.a.cy + 1, head + tail);
    this.cy = r.a.cy;
    this.setX(r.a.cx);
    return true;
  }

  // The lines the selection covers, or the cursor's line: [first, last].
  lineSpan() {
    const r = this.selRange();
    if (!r) return [this.cy, this.cy];
    return [r.a.cy, r.b.cx === 0 && r.b.cy > r.a.cy ? r.b.cy - 1 : r.b.cy];
  }

  shiftRows(n) {
    this.cy += n;
    if (this.anchor) this.anchor.cy += n;
    this.hlFrom = 0;
  }

  // The same with what is folded into them.
  blockSpan() {
    const [a, b] = this.lineSpan();
    this.sync();
    let end = b;
    if (this.vis) for (let i = a; i <= end; i++) if (this.folds.has(i)) end = Math.max(end, foldEnd(this.lines, i));
    return [a, end];
  }

  moveLines(dir) {
    const [a, b] = this.blockSpan();
    if (dir < 0 ? a === 0 : b >= this.lines.length - 1) return;
    if (!this.edit('moveLines')) return;
    const block = this.lines.splice(a, b - a + 1);
    this.lines.splice(a + dir, 0, ...block);
    this.shiftRows(dir);
  }

  copyLines(dir) {
    const [a, b] = this.blockSpan();
    if (!this.edit('copyLines')) return;
    this.lines.splice(b + 1, 0, ...this.lines.slice(a, b + 1));
    this.shiftRows(dir > 0 ? b - a + 1 : 0);
  }

  deleteLines() {
    const [a, b] = this.lineSpan();
    if (!this.edit('deleteLines')) return;
    this.lines.splice(a, b - a + 1);
    if (!this.lines.length) this.lines.push('');
    this.anchor = null;
    this.cy = Math.min(a, this.lines.length - 1);
    this.setX(Math.min(this.cx, this.line().length));
    this.hlFrom = 0;
  }

  // Add or remove the language's line comment on the selected lines.
  // 'add' comments lines that are comments already once more, as VS Code does;
  // 'remove' leaves lines without a comment alone.
  comment(how = 'toggle') {
    const mark = this.lang?.line;
    if (!mark) return 'this file type has no line comments';
    const [a, b] = this.blockSpan();
    const filled = this.lines.slice(a, b + 1).filter((l) => l.trim());
    const has = (l) => l.trimStart().startsWith(mark);
    if (!filled.length) return null;
    if (how === 'remove' && !filled.some(has)) return 'no line comment to remove here';
    if (!this.edit(how === 'toggle' ? 'comment' : `${how}Comment`)) return null;
    const off = how === 'toggle' ? filled.every(has) : how === 'remove';
    const ind = Math.min(...filled.map((l) => l.length - l.trimStart().length));
    for (let i = a; i <= b; i++) {
      const l = this.lines[i];
      if (!l.trim() || (off && !has(l))) continue;
      const at = off ? l.indexOf(mark) : ind;
      if (off) {
        const rest = l.slice(at + mark.length);
        this.lines[i] = l.slice(0, at) + (rest.startsWith(' ') ? rest.slice(1) : rest);
      } else this.lines[i] = l.slice(0, at) + mark + ' ' + l.slice(at);
      // The cursor and the selection stay on the same text.
      const moved = (x) => (x > at ? Math.max(at, x + this.lines[i].length - l.length) : x);
      if (this.anchor?.cy === i) this.anchor.cx = moved(this.anchor.cx);
      if (this.cy === i) this.cx = moved(this.cx);
    }
    this.setX(this.cx);
    this.hlFrom = 0;
    return null;
  }

  // Select the word (or the run of symbols) at the cursor; spaces count too.
  selectWord() {
    const l = this.line();
    if (!l) return;
    const i = Math.min(this.cx, l.length - 1);
    const kind = (c) => (/\s/.test(c) ? 0 : isWord(c) ? 1 : 2);
    let a = i;
    let b = i + 1;
    while (a > 0 && kind(l[a - 1]) === kind(l[i])) a--;
    while (b < l.length && kind(l[b]) === kind(l[i])) b++;
    this.anchor = { cy: this.cy, cx: a };
    this.setX(b);
  }

  // Select the cursor's line with its line break.
  selectLine() {
    this.anchor = { cy: this.cy, cx: 0 };
    if (this.cy < this.lines.length - 1) {
      this.cy++;
      this.setX(0);
    } else this.setX(this.line().length);
  }

  // Move the cursor n lines, selecting on the way.
  selectRows(n) {
    this.anchor ??= { cy: this.cy, cx: this.cx };
    this.moveV(n);
  }

  // Move n lines at once, the text along with the cursor.
  jump(n, pageH, select = false) {
    if (select) this.anchor ??= { cy: this.cy, cx: this.cx };
    else this.anchor = null;
    this.scroll(n, pageH);
    this.moveV(n);
  }

  // Scroll by n rows; the last page stays full where pageH is given.
  scroll(n, pageH = 1) {
    this.top = this.lineOf(clamp(this.rowOf(this.top) + n, 0, Math.max(0, this.rowCount - pageH)));
  }

  // ------------------------------------------------------- several cursors

  // Every cursor, the main one last: { anchor, cy, cx, want }.
  cursors() {
    return [...this.extra, { anchor: this.anchor, cy: this.cy, cx: this.cx, want: this.want }];
  }

  load(c) {
    this.anchor = c.anchor;
    this.cy = c.cy;
    this.cx = c.cx;
    this.want = c.want;
  }

  // Take these as the cursors, joining ones that meet. `main` stays the main.
  setCursors(list, main) {
    const ends = (c) => {
      const p = { cy: c.cy, cx: c.cx };
      if (!c.anchor) return [p, p];
      return before(c.anchor, p) ? [c.anchor, p] : [p, c.anchor];
    };
    const out = [];
    for (const c of [...list].sort((a, b) => (before(ends(a)[0], ends(b)[0]) ? -1 : 1))) {
      const last = out.at(-1);
      const [a, b] = ends(c);
      const [la, lb] = last ? ends(last) : [];
      const same = last && a.cy === lb.cy && a.cx === lb.cx && (a === b || la === lb);
      if (!last || !(before(a, lb) || same)) {
        out.push(c);
        continue;
      }
      if (before(lb, b)) Object.assign(last, { anchor: { ...la }, cy: b.cy, cx: b.cx, want: visCol(this.lines[b.cy], b.cx) });
      if (c === main) main = last;
    }
    this.extra = out.filter((c) => c !== main);
    this.load(main);
  }

  moveAll(fn) {
    const list = this.cursors().map((c) => {
      this.load(c);
      fn();
      return this.cursors().at(-1);
    });
    this.setCursors(list, list.at(-1));
  }

  // Do one change at every cursor, as one undo step. From the last to the
  // first, so the ones still to do stay where they are; the ones done are
  // remembered by their distance from the end, which changes above keep.
  editAll(kind, fn) {
    if (!this.edit(kind)) return;
    const list = this.cursors();
    const order = list.map((c, i) => ({ c, i })).sort((a, b) => (before(a.c, b.c) ? 1 : -1));
    const done = [];
    this.multi = true;
    try {
      order.forEach(({ c, i }, n) => {
        this.load(c);
        pairs.keep(this, () => fn(order.length - 1 - n));
        done[i] = { up: this.lines.length - this.cy, left: this.line().length - this.cx };
      });
    } finally {
      this.multi = false;
    }
    const after = done.map(({ up, left }) => {
      const cy = this.lines.length - up;
      const cx = this.lines[cy].length - left;
      return { anchor: null, cy, cx, want: visCol(this.lines[cy], cx) };
    });
    this.setCursors(after, after.at(-1));
    this.hlFrom = 0;
  }

  // A key with several cursors. False when it is not one that works on all.
  keyAll(k, pageH) {
    const plain = !k.ctrl && !k.alt;
    if (plain && k.name === 'escape') {
      this.extra = [];
      return true;
    }
    if (k.ctrl && !k.alt && k.name === 's') return false; // saving keeps them
    if (k.name === 'paste') this.editAll('paste', () => this.insertText(k.text));
    else if (plain && k.name === 'enter') this.editAll('newline', () => pairs.enter(this) || this.newline());
    else if (plain && k.name === 'backspace') this.editAll('delete', () => pairs.backspace(this) || this.backspace());
    else if (plain && k.name === 'delete') this.editAll('delete', () => this.del());
    else if (k.name === 'backspace' || k.name === 'delete') this.editAll('delete', () => this.delWord(k.name === 'delete' ? 1 : -1));
    else if (plain && k.name === 'tab' && !k.shift) this.editAll('type', () => this.indent(false));
    else if (plain && k.ch) this.editAll('type', () => pairs.type(this, k.ch));
    else if (!k.alt && (['left', 'right', 'home', 'end'].includes(k.name) || (plain && (k.name === 'up' || k.name === 'down')))) this.moveAll(() => this.oneKey(k, pageH));
    else {
      this.extra = [];
      return false;
    }
    return true;
  }

  // The places of q: [{ cy, cx }], as whole words when the word was picked by
  // Ctrl+D rather than selected by hand.
  places(q, whole) {
    const W = /[\p{L}\p{N}_$]/u;
    const out = [];
    this.lines.forEach((l, cy) => {
      for (let i = l.indexOf(q); i >= 0; i = l.indexOf(q, i + q.length)) {
        if (whole && (W.test(l[i - 1] || '') || W.test(l[i + q.length] || ''))) continue;
        out.push({ cy, cx: i });
      }
    });
    return out;
  }

  // Select every match of the selection, or of the word at the cursor.
  selectAllMatches() {
    if (!this.selRange()) {
      const msg = this.selectNextMatch();
      if (msg) return msg;
    }
    const r = this.selRange();
    if (r.a.cy !== r.b.cy) return 'select text within one line first';
    const q = this.selText();
    const here = this.cursors().at(-1);
    const list = this.places(q, this.picked === q).map((p) => {
      const main = p.cy === r.a.cy && p.cx === r.a.cx;
      return main ? here : { anchor: p, cy: p.cy, cx: p.cx + q.length, want: visCol(this.lines[p.cy], p.cx + q.length) };
    });
    if (!list.includes(here)) list.push(here);
    this.setCursors(list, here);
    this.lastKind = '';
    return `${list.length} selected`;
  }

  // First press selects the word at the cursor; each further press adds its
  // next match, so that typing changes them all.
  selectNextMatch() {
    const r = this.selRange();
    if (!r || r.a.cy !== r.b.cy) {
      const l = this.line();
      const W = /[\p{L}\p{N}_$]/u;
      let a = this.cx;
      let b = this.cx;
      while (a > 0 && W.test(l[a - 1])) a--;
      while (b < l.length && W.test(l[b])) b++;
      this.extra = [];
      if (a === b) return 'no word at the cursor';
      this.anchor = { cy: this.cy, cx: a };
      this.setX(b);
      this.picked = this.selText();
      return null;
    }
    const q = this.selText();
    const list = this.cursors();
    const taken = (p) => list.some((c) => {
      const a = c.anchor && before(c.anchor, c) ? c.anchor : c;
      const b = a === c ? c.anchor || c : c;
      return before(p, b) && before(a, { cy: p.cy, cx: p.cx + q.length });
    });
    const free = this.places(q, this.picked === q).filter((p) => !taken(p));
    if (!free.length) return list.length > 1 ? `all ${list.length} are selected` : 'no other match in this file';
    const p = free.find((x) => !before(x, r.b)) || free[0];
    const main = { anchor: p, cy: p.cy, cx: p.cx + q.length, want: visCol(this.lines[p.cy], p.cx + q.length) };
    this.setCursors([...list, main], main);
    this.lastKind = ''; // what is typed now is an undo step of its own
    this.centerNext = true;
    return null;
  }

  selectAll() {
    this.extra = [];
    this.anchor = { cy: 0, cx: 0 };
    this.cy = this.lines.length - 1;
    this.setX(this.line().length);
  }

  // Text for Ctrl+C: the selection, or the whole line when nothing is selected.
  copyText() {
    if (this.extra.length) {
      const parts = this.inOrder().map((c) => this.textOf(c)).filter(Boolean);
      if (parts.length) return { text: parts.join('\n'), line: false };
    }
    const r = this.selRange();
    return r ? { text: this.selText(), line: false } : { text: this.line() + '\n', line: true };
  }

  // The cursors from top to bottom, and the text one of them selects.
  inOrder() {
    return this.cursors().sort((a, b) => (before(a, b) ? -1 : 1));
  }

  textOf(c) {
    const keep = this.cursors().at(-1);
    this.load(c);
    const t = this.selText();
    this.load(keep);
    return t;
  }

  cut() {
    const c = this.copyText();
    if (this.extra.length && !c.line) {
      this.editAll('cut', () => this.dropSel());
      return this.readOnly ? null : c;
    }
    this.extra = [];
    if (!this.edit('cut')) return null;
    if (c.line) {
      if (this.lines.length === 1) this.lines[0] = '';
      else this.lines.splice(this.cy, 1);
      this.cy = Math.min(this.cy, this.lines.length - 1);
      this.setX(0);
    } else this.dropSel();
    return c;
  }

  pasteClip(clip) {
    if (this.extra.length) {
      // As many lines as cursors: one each, as they were copied.
      const parts = clip.text.replace(/\n$/, '').split('\n');
      const each = parts.length === this.extra.length + 1;
      return this.editAll('paste', (i) => this.insertText(each ? parts[i] : clip.text));
    }
    if (clip.line && !this.selRange()) {
      this.setX(0);
      this.insertText(clip.text);
    } else this.insertText(clip.text);
  }

  // ------------------------------------------------------------ editing

  // Record an undo point before a change. Typing bursts are grouped.
  edit(kind) {
    if (this.readOnly) {
      this.blocked = true;
      return false;
    }
    if (this.multi) return true; // editAll() has recorded it
    if (!['type', 'delete', 'newline'].includes(kind)) this.pairs = [];
    const now = Date.now();
    if (kind !== this.lastKind || now - this.lastAt > 1000 || kind === 'newline') {
      this.undoStack.push(this.state());
      if (this.undoStack.length > 500) this.undoStack.shift();
      this.redoStack = [];
    }
    this.lastKind = kind;
    this.lastAt = now;
    this.rev++;
    this.dirty = true;
    this.hlFrom = Math.min(this.hlFrom, Math.max(0, Math.min(this.cy, this.anchor?.cy ?? this.cy) - 1));
    return true;
  }

  // Replace the whole text (one undo step), keeping the cursor in place.
  setText(text) {
    this.lastKind = '';
    if (!this.edit('setText')) return;
    this.lines = text.split(/\r?\n/);
    this.anchor = null;
    this.extra = [];
    this.cy = clamp(this.cy, 0, this.lines.length - 1);
    this.setX(Math.min(this.cx, this.line().length));
    this.hlFrom = 0;
  }

  // For undo: the text and the cursor; with several cursors, all of them.
  state() {
    const many = this.extra.length > 0;
    return { lines: this.lines.slice(), cy: this.cy, cx: this.cx, anchor: many ? this.anchor : null, extra: this.extra.slice() };
  }

  swap(from, to) {
    const s = from.pop();
    if (!s) return false;
    this.pairs = [];
    to.push(this.state());
    this.lines = s.lines;
    this.anchor = s.anchor;
    this.extra = s.extra;
    this.cy = clamp(s.cy, 0, this.lines.length - 1);
    this.setX(clamp(s.cx, 0, this.line().length));
    this.lastKind = '';
    this.rev++;
    this.dirty = true;
    this.hlFrom = 0;
    return true;
  }

  insertText(text) {
    const parts = text.replace(/\r\n?/g, '\n').split('\n');
    if (!this.edit(parts.length > 1 ? 'paste' : 'type')) return;
    this.dropSel();
    const l = this.line();
    const head = l.slice(0, this.cx);
    const tail = l.slice(this.cx);
    if (parts.length === 1) {
      this.lines[this.cy] = head + parts[0] + tail;
      this.setX(this.cx + parts[0].length);
      return;
    }
    const last = parts[parts.length - 1];
    this.lines.splice(this.cy, 1, head + parts[0], ...parts.slice(1, -1), last + tail);
    this.cy += parts.length - 1;
    this.setX(last.length);
  }

  newline() {
    if (!this.edit('newline')) return;
    this.dropSel();
    const l = this.line();
    const indent = l.match(/^[ \t]*/)[0].slice(0, this.cx);
    this.lines.splice(this.cy, 1, l.slice(0, this.cx), indent + l.slice(this.cx));
    this.cy++;
    this.setX(indent.length);
  }

  backspace() {
    if (this.selRange()) {
      if (this.edit('delete')) this.dropSel();
      return;
    }
    if (this.cx === 0 && this.cy === 0) return;
    if (!this.edit('delete')) return;
    const l = this.line();
    if (this.cx > 0) {
      let n = isLow(l.charCodeAt(this.cx - 1)) && this.cx >= 2 ? 2 : 1;
      if (!this.useTabs && /^ +$/.test(l.slice(0, this.cx))) n = ((this.cx - 1) % editorPrefs.tabSize) + 1; // soft tab
      this.lines[this.cy] = l.slice(0, this.cx - n) + l.slice(this.cx);
      this.setX(this.cx - n);
    } else {
      const prev = this.lines[this.cy - 1];
      this.lines.splice(this.cy - 1, 2, prev + l);
      this.cy--;
      this.setX(prev.length);
    }
  }

  // Ctrl+Backspace (-1) and Ctrl+Delete (1): the word beside the cursor.
  delWord(dir) {
    const edge = dir < 0 ? this.cx === 0 : this.cx >= this.line().length;
    if (edge || this.selRange()) return dir < 0 ? this.backspace() : this.del();
    if (!this.edit('delete')) return;
    const l = this.line();
    const from = this.cx;
    if (dir < 0) this.wordLeft();
    else this.wordRight();
    const [a, b] = [Math.min(from, this.cx), Math.max(from, this.cx)];
    this.lines[this.cy] = l.slice(0, a) + l.slice(b);
    this.setX(a);
  }

  // Ctrl+Enter (1) and Ctrl+Shift+Enter (-1): a new line below or above.
  openLine(dir) {
    this.anchor = null;
    if (dir > 0) {
      this.setX(this.line().length);
      return this.newline();
    }
    if (!this.edit('newline')) return;
    const indent = this.line().match(/^[ \t]*/)[0];
    this.lines.splice(this.cy, 0, indent);
    this.setX(indent.length);
  }

  del() {
    if (this.selRange()) {
      if (this.edit('delete')) this.dropSel();
      return;
    }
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
    const r = this.selRange();
    if (r && r.a.cy !== r.b.cy) {
      // indent / outdent every selected line
      if (!this.edit('indent')) return;
      const last = r.b.cx === 0 ? r.b.cy - 1 : r.b.cy;
      const unit = this.useTabs ? '\t' : ' '.repeat(editorPrefs.tabSize);
      for (let y = r.a.cy; y <= last; y++) {
        const l = this.lines[y];
        let d;
        if (out) {
          const m = l.match(outdentRe());
          if (!m) continue;
          this.lines[y] = l.slice(m[0].length);
          d = -m[0].length;
        } else {
          if (!l) continue;
          this.lines[y] = unit + l;
          d = unit.length;
        }
        if (this.anchor.cy === y) this.anchor.cx = Math.max(0, this.anchor.cx + d);
        if (this.cy === y) this.cx = Math.max(0, this.cx + d);
      }
      return;
    }
    if (out) {
      const m = this.line().match(outdentRe());
      if (!m || !this.edit('indent')) return;
      this.lines[this.cy] = this.line().slice(m[0].length);
      this.setX(Math.max(0, this.cx - m[0].length));
      return;
    }
    if (this.useTabs) return this.insertText('\t');
    const v = visCol(this.line(), this.cx);
    this.insertText(' '.repeat(editorPrefs.tabSize - (v % editorPrefs.tabSize)));
  }

  // ------------------------------------------------------------ movement

  moveV(n) {
    this.cy = this.lineOf(clamp(this.rowOf(this.cy) + n, 0, this.rowCount - 1));
    this.cx = idxAtVis(this.line(), this.want);
  }

  left() {
    if (this.cx > 0) this.setX(this.cx - (isLow(this.line().charCodeAt(this.cx - 1)) && this.cx >= 2 ? 2 : 1));
    else if (this.cy > 0) {
      this.cy = this.lineOf(this.rowOf(this.cy) - 1);
      this.setX(this.line().length);
    }
  }

  right() {
    const l = this.line();
    if (this.cx < l.length) this.setX(this.cx + (isHigh(l.charCodeAt(this.cx)) ? 2 : 1));
    else if (this.rowOf(this.cy) < this.rowCount - 1) {
      this.cy = this.lineOf(this.rowOf(this.cy) + 1);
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

  gotoLine(line, col = 1) {
    this.anchor = null;
    this.extra = [];
    this.cy = clamp(line - 1, 0, this.lines.length - 1);
    this.setX(clamp(col - 1, 0, this.line().length));
    this.centerNext = true;
  }

  // Select the next (dir 1) or previous (dir -1) match of q. `stay` keeps the
  // current match if it still matches (used while typing in the find bar).
  find(q, dir = 1, stay = false) {
    if (!q) return false;
    this.extra = [];
    const all = finder(q);
    const r = this.selRange();
    const cur = { cy: this.cy, cx: this.cx };
    const from = r ? (stay || dir < 0 ? r.a : r.b) : cur;
    const n = this.lines.length;
    for (let k = 0; k <= n; k++) {
      const row = dir > 0 ? (from.cy + k) % n : (((from.cy - k) % n) + n) % n;
      const line = this.lines[row];
      let hit;
      if (dir > 0) hit = all(line, k === 0 ? from.cx : 0)[0];
      else hit = all(line).filter((h) => k > 0 || h.col < from.cx).at(-1);
      if (hit) {
        this.anchor = { cy: row, cx: hit.col };
        this.cy = row;
        this.setX(hit.col + hit.len);
        this.centerNext = true;
        return true;
      }
    }
    return false;
  }

  countMatches(q) {
    if (!q) return 0;
    const all = finder(q);
    let c = 0;
    for (const l of this.lines) c += all(l).length;
    return c;
  }

  // Returns a message for the status bar, or null.
  handleKey(k, pageH) {
    this.blocked = false;
    if (this.extra.length && this.keyAll(k, pageH)) return this.blocked ? '! this window is read-only' : null;
    return this.oneKey(k, pageH);
  }

  oneKey(k, pageH) {
    let msg = null;
    const movement = MOVES.has(k.name) && !k.alt;
    if (movement) {
      if (k.ctrl || (k.name !== 'left' && k.name !== 'right')) this.pairs = []; // gone from there: nothing to step over
      if (k.shift) this.anchor ??= { cy: this.cy, cx: this.cx };
      else if (k.ctrl || !['left', 'right'].includes(k.name) || !this.selRange()) this.anchor = null; // Left and Right go to its edge
    }
    if (k.name === 'paste') this.insertText(k.text);
    else if ((k.ctrl || k.alt) && (k.name === 'backspace' || k.name === 'delete')) this.delWord(k.name === 'delete' ? 1 : -1);
    else if (k.ctrl && !k.alt) {
      switch (k.name) {
        case 's':
          try {
            msg = this.save() || `saved ${this.title}`;
          } catch (e) {
            msg = `! ${e.message}`;
          }
          break;
        case 'enter': this.openLine(k.shift ? -1 : 1); break;
        case 'z': if (k.shift) { if (!this.swap(this.redoStack, this.undoStack)) msg = 'nothing to redo'; } else if (!this.swap(this.undoStack, this.redoStack)) msg = 'nothing to undo'; break;
        case 'y': if (!this.swap(this.redoStack, this.undoStack)) msg = 'nothing to redo'; break;
        case 'a': this.selectAll(); break;
        case 'left': this.wordLeft(); break;
        case 'right': this.wordRight(); break;
        case 'home': this.cy = 0; this.setX(0); break;
        case 'end': this.cy = this.lines.length - 1; this.setX(this.line().length); break;
        case 'up': this.scroll(-1); if (this.rowOf(this.cy) >= this.rowOf(this.top) + pageH) this.moveV(-1); break;
        case 'down': this.scroll(1); if (this.cy < this.top) this.moveV(1); break;
      }
    } else if (!k.alt) {
      switch (k.name) {
        case 'up': this.moveV(-1); break;
        case 'down': this.moveV(1); break;
        case 'left':
          if (this.selRange() && !k.shift) this.collapse(true);
          else this.left();
          break;
        case 'right':
          if (this.selRange() && !k.shift) this.collapse(false);
          else this.right();
          break;
        case 'home': this.home(); break;
        case 'end': this.setX(this.line().length); break;
        case 'pageup': this.jump(1 - pageH, pageH, k.shift); break;
        case 'pagedown': this.jump(pageH - 1, pageH, k.shift); break;
        case 'enter': pairs.enter(this) || this.newline(); break;
        case 'backspace': pairs.backspace(this) || this.backspace(); break;
        case 'delete': this.del(); break;
        case 'tab': this.indent(k.shift); break;
        case 'escape': this.anchor = null; break;
        default: if (k.ch) pairs.type(this, k.ch);
      }
    }
    if (this.blocked) msg = '! this window is read-only';
    return msg;
  }

  // Plain Left/Right with a selection jump to its start / end.
  collapse(toStart) {
    const r = this.selRange();
    this.anchor = null;
    const p = toStart ? r.a : r.b;
    this.cy = p.cy;
    this.setX(p.cx);
  }

  // ------------------------------------------------------------ drawing

  lineStyles(ln) {
    if (!this.lang) return null;
    if (this.hlStates.length > this.hlFrom + 1) this.hlStates.length = this.hlFrom + 1;
    this.hlFrom = Infinity;
    while (this.hlStates.length <= ln) {
      const i = this.hlStates.length - 1;
      this.hlStates.push(tokenize(this.lines[i], this.lang, this.hlStates[i]).state);
    }
    return tokenize(this.lines[ln], this.lang, this.hlStates[ln]).st;
  }

  // Columns left of the text: who changed the line (where there is room), its
  // number, and a mark for errors.
  gutter(w) {
    this.blameW = this.blame && w >= 60 ? BLAME_W : 0;
    return this.blameW + String(this.lines.length).length + 4; // " 12 | "
  }

  // Lines of one commit in a row show it once.
  drawBlame(scr, x, y, ln) {
    const { lines, rev } = this.blame;
    const c = lines[ln];
    if (!c || (ln > this.top && lines[ln - 1] === c)) return;
    const st = rev === this.rev ? (ln === this.cy ? T.gutterCur : T.gutter) : T.dim;
    if (c.none) return void scr.text(x + 1, y, 'not committed', T.dim);
    scr.text(x + 1, y, truncate(c.author, BLAME_W - 6), st);
    scr.text(x + BLAME_W - strWidth(c.age), y, c.age, st);
  }

  // Draw into rect r; returns the screen cursor position when focused.
  render(scr, r, focused) {
    const digits = String(this.lines.length).length;
    const gw = this.gutter(r.w);
    const bw = this.blameW;
    const tw = Math.max(1, r.w - gw);
    for (const c of this.cursors()) this.reveal(c.cy);
    const cur = this.rowOf(this.cy);
    let top = this.rowOf(this.top);
    if (this.centerNext && (cur < top || cur >= top + r.h)) top = Math.max(0, cur - Math.floor(r.h / 2));
    this.centerNext = false;
    if (cur < top) top = cur;
    if (cur >= top + r.h) top = cur - r.h + 1;
    this.top = this.lineOf(top);
    const rows = this.rowCount;
    const vc = visCol(this.line(), this.cx);
    if (vc < this.scrollX) this.scrollX = vc;
    if (vc >= this.scrollX + tw) this.scrollX = vc - tw + 1;
    const range = (c) => {
      if (!c.anchor || (c.anchor.cy === c.cy && c.anchor.cx === c.cx)) return null;
      return before(c.anchor, c) ? { a: c.anchor, b: c } : { a: c, b: c.anchor };
    };
    const sel = this.cursors().map(range).filter(Boolean);
    const clashes = conflictsOf(this);
    for (let i = 0; i < r.h; i++) {
      const ln = this.lineOf(top + i);
      const y = r.y + i;
      if (top + i >= rows) {
        scr.text(r.x + bw, y, ' '.repeat(digits) + '~', T.dim);
        continue;
      }
      const dg = this.diags.get(ln);
      const part = clashes.length ? partOf(clashes, ln) : null;
      const gst = ln === this.cy ? T.gutterCur : T.gutter;
      if (bw) this.drawBlame(scr, r.x, y, ln);
      scr.text(r.x + bw, y, String(ln + 1).padStart(digits + 1) + ' ', gst);
      if (ln === this.pausedAt) scr.text(r.x + bw, y, '>', T.key);
      else if (this.breaks.has(ln)) scr.text(r.x + bw, y, '*', T.error);
      if (dg) scr.text(r.x + bw + digits + 2, y, (dg.sev === 1 ? 'E' : dg.sev === 2 ? 'W' : 'i') + ' ', dg.sev === 1 ? T.diagError : dg.sev === 2 ? T.diagWarn : T.diagInfo);
      else {
        const [mark, st] = { upper: ['< ', T.diffAdd], lower: ['> ', T.dir], base: [': ', T.dim], mark: ['# ', T.error] }[part] || (this.vis && this.folds.has(ln) ? ['+ ', T.gutterCur] : ['| ', gst]);
        scr.text(r.x + bw + digits + 2, y, mark, st);
      }
      this.drawLine(scr, r.x + gw, y, ln, tw, sel, part === 'mark' ? T.error : null);
      const after = this.vis && this.folds.has(ln) ? `... ${foldEnd(this.lines, ln) - ln} lines` : this.aside?.(ln);
      const at = after ? visCol(this.lines[ln], this.lines[ln].length) + 2 - this.scrollX : 0;
      if (after && at >= 0 && at < tw - 4) scr.text(r.x + gw + at, y, truncate(after, tw - at), T.dim);
    }
    // The terminal shows one cursor; draw the others. Not at a selection: the
    // block would look like one more selected character.
    for (const c of this.extra) {
      if (range(c)) continue;
      const x = visCol(this.lines[c.cy], c.cx) - this.scrollX;
      const y = this.rowOf(c.cy) - top;
      if (x < 0 || x >= tw || y < 0 || y >= r.h) continue;
      const at = (r.y + y) * scr.cols + r.x + gw + x;
      scr.st[at] = scr.st[at] ? `${scr.st[at]};7` : '7';
    }
    return focused ? { x: r.x + gw + vc - this.scrollX, y: r.y + cur - top } : null;
  }

  drawLine(scr, x, y, ln, tw, sel, plain = null) {
    const line = this.lines[ln];
    const styles = this.lineStyles(ln);
    const dg = this.diags.get(ln);
    // selection and search matches, as [start, end) index ranges
    const marks = sel.filter((s) => ln >= s.a.cy && ln <= s.b.cy).map((s) => [ln === s.a.cy ? s.a.cx : 0, ln === s.b.cy ? s.b.cx : line.length + 1]);
    const inSel = (i) => marks.some(([a, b]) => i >= a && i < b);
    const hits = this.search ? finder(this.search)(line) : [];
    const inHit = (i) => hits.some((h) => i >= h.col && i < h.col + h.len);
    const L = this.scrollX;
    let v = 0;
    for (let i = 0; i < line.length; ) {
      const cp = line.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      const w = cpWidth(cp, v);
      if (v >= L + tw) break;
      let st = inSel(i) ? T.selText : hits.length && inHit(i) ? T.match : plain ?? (styles ? styles[i] : '');
      if (dg && dg.sev <= 2 && i >= dg.from && i < Math.max(dg.to, dg.from + 1)) st = st ? `${st};4` : '4';
      if (cp === 9) {
        if (st === T.selText) for (let q = 0; q < w; q++) if (v + q >= L && v + q < L + tw) scr.set(x + v + q - L, y, ' ', st);
      } else if (w > 0 && v >= L && v + w <= L + tw) {
        if (cp < 0x20 || cp === 0x7f) scr.set(x + v - L, y, '?', T.dim);
        else {
          scr.set(x + v - L, y, ch, st);
          if (w === 2) scr.set(x + v - L + 1, y, '', st);
        }
      }
      v += w;
      i += ch.length;
    }
    // show that the line break is selected
    if (marks.some((m) => m[1] > line.length) && v >= L && v < L + tw) scr.set(x + v - L, y, ' ', T.selText);
  }

  status() {
    const col = visCol(this.line(), this.cx) + 1;
    const r = this.selRange();
    const sel = this.extra.length ? `  (${this.extra.length + 1} cursors)` : r ? `  (${this.selText().length} selected)` : '';
    return `Ln ${this.cy + 1}, Col ${col}${sel}  ${this.eol === '\r\n' ? 'CRLF' : 'LF'}  ${this.useTabs ? 'Tabs' : `Spaces:${editorPrefs.tabSize}`}${this.readOnly ? '  [read-only]' : ''}`;
  }
}
