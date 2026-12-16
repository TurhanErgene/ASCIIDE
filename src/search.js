import fs from 'node:fs';
import { T } from './theme.js';
import { LineInput } from './lineinput.js';
import { listFiles } from './files.js';
import { strWidth, truncate } from './width.js';

// Search every file in the workspace. Runs in small slices between key
// presses so typing stays smooth; a newer query cancels the older one.

const MAX_RESULTS = 2000;
const MAX_FILE = 2 * 1024 * 1024;
const SLICE_MS = 12;

// Build a line matcher. Plain text uses smart case (capitals = exact case).
export function makeMatcher(q, regex) {
  if (!q) return null;
  const cs = /[A-Z]/.test(q);
  if (regex) {
    const re = new RegExp(q, cs ? '' : 'i'); // may throw: reported to the user
    return (line) => {
      const m = re.exec(line);
      return m && m[0].length ? { col: m.index, len: m[0].length } : null;
    };
  }
  const qq = cs ? q : q.toLowerCase();
  return (line) => {
    const i = (cs ? line : line.toLowerCase()).indexOf(qq);
    return i >= 0 ? { col: i, len: q.length } : null;
  };
}

// Search one file's text; pushes { line, col, len, text } into out.
export function searchText(text, match, out, max = Infinity) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const l = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
    const m = match(l);
    if (m) out.push({ line: i + 1, col: m.col, len: m.len, text: l });
  }
}

export class SearchView {
  constructor({ root, rel, onChange }) {
    this.root = root;
    this.rel = rel;
    this.onChange = onChange; // called when results arrive
    this.input = new LineInput('');
    this.regex = false;
    this.results = [];
    this.sel = 0;
    this.gen = 0;
    this.state = 'idle'; // idle | searching | done | error
    this.error = '';
    this.filesSearched = 0;
    this.filesTotal = 0;
    this.timer = null;
  }

  get query() {
    return this.input.value;
  }

  // Start (or restart) the search after a short pause in typing.
  schedule(delay = 120) {
    clearTimeout(this.timer);
    this.gen++;
    this.timer = setTimeout(() => this.run(), delay);
  }

  run() {
    const gen = ++this.gen;
    this.results = [];
    this.sel = 0;
    this.error = '';
    let match;
    try {
      match = makeMatcher(this.query, this.regex);
    } catch (e) {
      this.state = 'error';
      this.error = e.message.replace(/^Invalid regular expression: /, '');
      return this.onChange();
    }
    if (!match) {
      this.state = 'idle';
      return this.onChange();
    }
    const { files } = listFiles(this.root, { limit: 50000, budgetMs: 1500 });
    this.filesTotal = files.length;
    this.filesSearched = 0;
    this.state = 'searching';
    let i = 0;
    const step = () => {
      if (gen !== this.gen) return; // a newer search took over
      const t0 = Date.now();
      while (i < files.length && this.results.length < MAX_RESULTS && Date.now() - t0 < SLICE_MS) {
        const file = files[i++];
        this.filesSearched++;
        let buf;
        try {
          if (fs.statSync(file).size > MAX_FILE) continue;
          buf = fs.readFileSync(file);
        } catch {
          continue;
        }
        if (buf.subarray(0, 8000).includes(0)) continue; // binary
        const found = [];
        searchText(buf.toString('utf8'), match, found, MAX_RESULTS - this.results.length);
        const rel = this.rel(file);
        for (const f of found) this.results.push({ file, rel, ...f });
      }
      const more = i < files.length && this.results.length < MAX_RESULTS;
      this.state = more ? 'searching' : 'done';
      this.truncated = this.results.length >= MAX_RESULTS;
      this.onChange();
      if (more) setImmediate(step);
    };
    step();
  }

  cancel() {
    clearTimeout(this.timer);
    this.gen++;
  }

  // Returns { close: true, open?: result } or null to stay open.
  handleKey(k) {
    const n = this.results.length;
    switch (k.name) {
      case 'escape': return { close: true };
      case 'enter': return { close: true, open: this.results[this.sel] };
      case 'up': if (n) this.sel = (this.sel - 1 + n) % n; return null;
      case 'down': if (n) this.sel = (this.sel + 1) % n; return null;
      case 'pageup': this.sel = Math.max(0, this.sel - 10); return null;
      case 'pagedown': this.sel = Math.max(0, Math.min(n - 1, this.sel + 10)); return null;
    }
    if (k.ctrl && !k.alt && k.name === 'r') {
      this.regex = !this.regex;
      this.schedule(0);
      return null;
    }
    if (this.input.handleKey(k) === 'change') this.schedule();
    return null;
  }

  // Move to the next / previous result (F4 / Shift+F4 from the editor).
  step(dir) {
    const n = this.results.length;
    if (!n) return null;
    this.sel = (this.sel + dir + n) % n;
    return this.results[this.sel];
  }

  summary() {
    if (this.state === 'error') return `bad pattern: ${this.error}`;
    if (this.state === 'idle') return 'type to search every file';
    const files = new Set(this.results.map((r) => r.file)).size;
    const m = `${this.results.length}${this.truncated ? '+' : ''} matches in ${files} file${files === 1 ? '' : 's'}`;
    return this.state === 'searching' ? `${m}  (searching ${this.filesSearched}/${this.filesTotal})` : m;
  }

  render(scr) {
    const W = scr.cols;
    const H = scr.rows;
    const w = Math.min(120, W - 4);
    const h = Math.max(7, H - 4);
    const x = Math.floor((W - w) / 2);
    const y = 2;
    const listH = h - 4;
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
    scr.text(x + 2, y, '[ SEARCH IN FILES ]', T.overlayBorder);
    const sum = truncate(this.summary(), Math.max(0, w - 26));
    scr.text(x + w - 3 - strWidth(sum), y, ` ${sum} `, this.state === 'error' ? T.error : T.overlayDim);
    const mode = this.regex ? '[regex] Ctrl+R' : '[text] Ctrl+R';
    scr.text(x + w - 2 - mode.length, y + 1, mode, T.overlayDim);
    scr.text(x + 2, y + 1, '> ', T.overlay);
    const cur = this.input.render(scr, x + 4, y + 1, w - 8 - mode.length, T.overlay);
    const help = ' Enter open   Up/Down move   F4 next result later   Esc close ';
    if (w > help.length + 4) scr.text(x + Math.floor((w - help.length) / 2), y + h - 1, help, T.overlayDim);

    const top = Math.max(0, Math.min(this.sel - Math.floor(listH / 2), this.results.length - listH));
    const shown = this.results.slice(top, top + listH);
    const locW = Math.min(Math.max(0, ...shown.map((r) => strWidth(`${r.rel}:${r.line}`))), Math.floor((w - 4) * 0.45));
    for (let i = 0; i < listH; i++) {
      const r = this.results[top + i];
      if (!r) break;
      const row = y + 3 + i;
      const isSel = top + i === this.sel;
      const base = isSel ? T.overlaySel : T.overlay;
      scr.fill(x + 1, row, w - 2, 1, ' ', base);
      const loc = `${r.rel}:${r.line}`;
      scr.text(x + 2, row, truncate(loc, locW), isSel ? base : T.overlayDim);
      // the line, trimmed, with the match shown
      const lead = r.text.length - r.text.trimStart().length;
      let text = r.text.slice(lead).replace(/\t/g, ' ');
      let col = r.col - lead;
      const room = w - 6 - locW;
      if (col + r.len > room - 4 && col > 10) {
        const cut = col - 10;
        text = '~' + text.slice(cut + 1);
        col -= cut;
      }
      const tx = x + 4 + locW;
      scr.text(tx, row, truncate(text, room), base);
      if (col >= 0 && col < room) scr.text(tx + col, row, text.slice(col, col + r.len), isSel ? base : T.match, room - col);
    }
    if (!this.results.length && this.state !== 'idle') {
      scr.text(x + 2, y + 3, this.state === 'searching' ? 'searching...' : this.state === 'error' ? this.error : 'no match', T.overlayDim);
    }
    return cur;
  }
}
