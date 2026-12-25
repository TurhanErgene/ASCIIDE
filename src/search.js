import fs from 'node:fs';
import { T } from './theme.js';
import { LineInput } from './lineinput.js';
import { listFiles, sameFile } from './files.js';
import { finder, findPrefs, replaceIn } from './match.js';
import { strWidth, truncate } from './width.js';

// Search every file in the workspace. Runs in small slices between key
// presses so typing stays smooth; a newer query cancels the older one.

const MAX_RESULTS = 2000;
const MAX_REPLACE = 10000;
const MAX_FILE = 2 * 1024 * 1024;
const SLICE_MS = 12;

// Build a line matcher: the first match, and `n`, how many there are.
// Throws on a bad pattern (reported to the user).
export function makeMatcher(q, regex) {
  const all = finder(q, regex);
  return all && ((line) => {
    const hits = all(line);
    return hits.length ? { col: hits[0].col, len: hits[0].len, n: hits.length } : null;
  });
}

// Search one file's text; pushes { line, col, len, text } into out.
export function searchText(text, match, out, max = Infinity) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const l = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
    const m = match(l);
    if (m) out.push({ line: i + 1, col: m.col, len: m.len, n: m.n, text: l });
  }
}

export class SearchView {
  constructor({ root, rel, onChange, unsaved = () => new Map() }) {
    this.root = root;
    this.rel = rel;
    this.onChange = onChange; // called when results arrive
    this.unsaved = unsaved; // file -> text of windows that differ from the disk
    this.input = new LineInput('');
    this.toInput = new LineInput('');
    this.replacing = false; // Tab: also ask what to replace the matches with
    this.at = 'find'; // which part has the keys: 'find' | 'with' | 'list'
    this.out = new Set(); // results left out of the replacing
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

  get to() {
    return this.toInput.value;
  }

  setReplacing(on) {
    this.replacing = on;
    this.at = on && this.query ? 'with' : 'find';
    if (on && this.truncated) this.schedule(0); // look for more than are listed otherwise
  }

  // Start (or restart) the search after a short pause in typing.
  schedule(delay = 120) {
    clearTimeout(this.timer);
    this.gen++;
    this.state = 'searching'; // what is listed is not for this query any more
    this.timer = setTimeout(() => this.run(), delay);
  }

  run() {
    const gen = ++this.gen;
    this.results = [];
    this.out.clear();
    this.sel = 0;
    this.error = '';
    this.truncated = false;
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
    const max = this.replacing ? MAX_REPLACE : MAX_RESULTS;
    const { files, partial } = listFiles(this.root, { limit: 50000, budgetMs: 1500 });
    const open = this.unsaved();
    this.partial = partial;
    this.skipped = 0;
    this.filesTotal = files.length;
    this.filesSearched = 0;
    this.state = 'searching';
    let i = 0;
    const step = () => {
      if (gen !== this.gen) return; // a newer search took over
      const t0 = Date.now();
      while (i < files.length && this.results.length < max && Date.now() - t0 < SLICE_MS) {
        const file = files[i++];
        this.filesSearched++;
        let text = open.size ? [...open].find(([f]) => sameFile(f, file))?.[1] : undefined;
        if (text === undefined) {
          let buf;
          try {
            if (fs.statSync(file).size > MAX_FILE) {
              this.skipped++;
              continue;
            }
            buf = fs.readFileSync(file);
          } catch {
            continue;
          }
          if (buf.subarray(0, 8000).includes(0)) continue; // binary
          text = buf.toString('utf8');
        }
        const found = [];
        searchText(text, match, found, max - this.results.length);
        const rel = this.rel(file);
        for (const f of found) this.results.push({ file, rel, ...f });
      }
      const more = i < files.length && this.results.length < max;
      this.state = more ? 'searching' : 'done';
      this.truncated = this.results.length >= max;
      this.onChange();
      if (more) setImmediate(step);
    };
    step();
  }

  cancel() {
    clearTimeout(this.timer);
    this.gen++;
  }

  // Returns { close: true, open?: result }, { replace: true } or null to stay
  // open. Replacing goes find -> with -> list with Enter or Tab; Enter in the
  // list replaces.
  handleKey(k) {
    const n = this.results.length;
    if (k.name === 'tab' && !k.ctrl && !k.alt) {
      if (!this.replacing) this.setReplacing(true);
      else {
        const parts = ['find', 'with', 'list'];
        this.at = parts[(parts.indexOf(this.at) + (k.shift ? 2 : 1)) % 3];
      }
      return null;
    }
    if (k.alt && !k.ctrl && k.name === 'c') {
      findPrefs.exact = !findPrefs.exact;
      this.schedule(0);
      return null;
    }
    if (this.replacing && k.name === 'enter') {
      if (this.at === 'list') return { replace: true };
      this.at = this.at === 'find' ? 'with' : 'list';
      return null;
    }
    if (this.at === 'list' && !k.ctrl && !k.alt) {
      const r = this.results[this.sel];
      if (r && (k.name === 'space' || k.ch === ' ')) {
        this.leaveOut([r]);
        this.sel = Math.min(n - 1, this.sel + 1);
        return null;
      }
      if (r && k.name === 'f') return this.leaveOut(this.results.filter((x) => x.file === r.file));
      if (r && k.name === 'o') return { close: true, open: r };
    }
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
    if (this.at === 'with') this.toInput.handleKey(k);
    else if (this.at === 'find' && this.input.handleKey(k) === 'change') this.schedule();
    return null;
  }

  // Leave these results out, or take them back in when all are out already.
  leaveOut(rows) {
    const back = rows.every((r) => this.out.has(r));
    for (const r of rows) if (back) this.out.delete(r); else this.out.add(r);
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
    const rows = this.replacing ? this.results.filter((r) => !this.out.has(r)) : this.results;
    const files = new Set(rows.map((r) => r.file)).size;
    const m = `${this.replacing ? rows.reduce((s, r) => s + r.n, 0) : rows.length}${this.truncated ? '+' : ''} matches in ${files} file${files === 1 ? '' : 's'}`;
    return this.state === 'searching' ? `${m}  (searching ${this.filesSearched}/${this.filesTotal})` : m;
  }

  render(scr, names = (s) => s) {
    const W = scr.cols;
    const H = scr.rows;
    const w = Math.min(120, W - 4);
    const h = Math.max(7, H - 4);
    const x = Math.floor((W - w) / 2);
    const y = 2;
    const rep = this.replacing;
    const top0 = y + (rep ? 4 : 3); // the first line of the list
    const listH = h - (rep ? 8 : 4);
    scr.fill(x, y, w, h, ' ', T.overlay);
    for (let i = 1; i < w - 1; i++) {
      scr.set(x + i, y, '=', T.overlayBorder);
      scr.set(x + i, top0 - 1, '-', T.overlayBorder);
      if (rep) scr.set(x + i, y + h - 4, '-', T.overlayBorder);
      scr.set(x + i, y + h - 1, '=', T.overlayBorder);
    }
    for (let j = 0; j < h; j++) {
      scr.set(x, y + j, j === 0 || j === h - 1 ? '+' : '|', T.overlayBorder);
      scr.set(x + w - 1, y + j, j === 0 || j === h - 1 ? '+' : '|', T.overlayBorder);
    }
    scr.text(x + 2, y, rep ? '[ REPLACE IN FILES ]' : '[ SEARCH IN FILES ]', T.overlayBorder);
    const sum = truncate(this.summary(), Math.max(0, w - 26));
    scr.text(x + w - 3 - strWidth(sum), y, ` ${sum} `, this.state === 'error' ? T.error : T.overlayDim);
    const mode = `${findPrefs.exact ? '[exact case] ' : ''}${this.regex ? '[regex]' : '[text]'} Ctrl+R`;
    scr.text(x + w - 2 - mode.length, y + 1, mode, T.overlayDim);
    const label = rep ? 'find > ' : '> ';
    scr.text(x + 2, y + 1, label, T.overlay);
    let cur = this.input.render(scr, x + 2 + label.length, y + 1, w - 6 - label.length - mode.length, T.overlay);
    if (rep) {
      scr.text(x + 2, y + 2, 'with > ', T.overlay);
      const c = this.toInput.render(scr, x + 9, y + 2, w - 12, T.overlay);
      if (this.at === 'with') cur = c;
      if (this.at === 'list') cur = null;
    }
    const help = [
      !rep ? ' Enter open   Up/Down move   Tab replace   Alt+C exact case   Esc close '
      : this.at === 'list' ? ' Enter replace   Space leave out   F whole file   O open   Tab back   Esc close '
      : ' Enter next   Up/Down move   Alt+C exact case   Esc close ',
      ' Enter   Tab   Esc ',
    ].map(names).find((s) => w > s.length + 4) || '';
    scr.text(x + Math.floor((w - help.length) / 2), y + h - 1, help, T.overlayDim);

    const top = Math.max(0, Math.min(this.sel - Math.floor(listH / 2), this.results.length - listH));
    const shown = this.results.slice(top, top + listH);
    const box = rep ? 4 : 0;
    const locW = Math.min(Math.max(0, ...shown.map((r) => strWidth(`${r.rel}:${r.line}`))), Math.floor((w - 4) * 0.45));
    for (let i = 0; i < listH; i++) {
      const r = this.results[top + i];
      if (!r) break;
      const row = top0 + i;
      const isSel = top + i === this.sel;
      const out = rep && this.out.has(r);
      const base = isSel ? T.overlaySel : out ? T.overlayDim : T.overlay;
      scr.fill(x + 1, row, w - 2, 1, ' ', base);
      const loc = `${r.rel}:${r.line}`;
      if (rep) scr.text(x + 2, row, out ? '[ ]' : '[x]', base);
      scr.text(x + 2 + box, row, truncate(loc, locW), isSel ? base : T.overlayDim);
      // the line, trimmed, with the match shown
      const lead = r.text.length - r.text.trimStart().length;
      let text = r.text.slice(lead).replace(/\t/g, ' ');
      let col = r.col - lead;
      const room = w - 6 - locW - box;
      if (col + r.len > room - 4 && col > 10) {
        const cut = col - 10;
        text = '~' + text.slice(cut + 1);
        col -= cut;
      }
      const tx = x + 4 + locW + box;
      scr.text(tx, row, truncate(text, room), base);
      if (col >= 0 && col < room) scr.text(tx + col, row, text.slice(col, col + r.len), isSel || out ? base : T.match, room - col);
    }
    if (!this.results.length && this.state !== 'idle') {
      scr.text(x + 2, top0, this.state === 'searching' ? 'searching...' : this.state === 'error' ? this.error : 'no match', T.overlayDim);
    }
    if (rep) this.renderChange(scr, x + 2, y + h - 3, w - 4);
    return cur;
  }

  // The selected line as it is and as it would be.
  renderChange(scr, x, y, w) {
    const r = this.results[this.sel];
    if (!r || this.state === 'error') return;
    const hits = finder(this.query, this.regex)?.(r.text) || [];
    if (!hits.length) return;
    const now = replaceIn(r.text, hits, this.to, this.regex, ' ');
    const lead = r.text.length - r.text.trimStart().length;
    // start a little before the first match when the line is long
    const cut = Math.max(lead, hits[0].col + hits[0].len + 10 > w + lead ? hits[0].col - 20 : 0);
    const show = (s) => truncate(s.slice(cut).replace(/\t/g, ' '), w - 2);
    scr.text(x, y, `- ${show(r.text)}`, T.overlayDim);
    scr.text(x, y + 1, this.out.has(r) ? '  (left out)' : `+ ${show(now)}`, this.out.has(r) ? T.overlayDim : T.overlay);
  }
}
