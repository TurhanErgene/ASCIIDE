import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './config.js';
import { createInputParser } from './input.js';
import { fuzzyScore } from './palette.js';
import { forget, loadRecent, samePath } from './recent.js';
import { Screen } from './screen.js';
import { ENTER_SCREEN, LEAVE_SCREEN } from './session.js';
import { T, hasTruecolor, setColors } from './theme.js';
import { strWidth, truncate } from './width.js';

// The start screen, shown by `acd` without a folder: this folder, running
// sessions, and the folders and files opened lately.

const FILES_SHOWN = 5;
const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const base = (p) => path.basename(p) || p;

// "C:\Users\me\code" -> "~/code"
export function tidy(p, home = os.homedir()) {
  const inHome = home && samePath(p.slice(0, home.length), home) && /^([\\/]|$)/.test(p.slice(home.length));
  return (inHome ? `~${p.slice(home.length)}` : p).replace(/\\/g, '/');
}

// The entries: { section, label, detail, note, go, forget }. `go` is what to
// open: { session } | { folder, file?, fresh? }.
export function startItems({ cwd, sessions, recent, stamp }) {
  const items = [];
  const here = sessions.find((s) => samePath(path.resolve(s.cwd), cwd));
  const about = (s) => {
    const bits = [count(s.shells, 'shell')];
    if (s.windows) bits.push(count(s.windows, 'file'));
    if (s.dirty) bits.push(`${s.dirty} unsaved`);
    if (s.attached) bits.push('in use');
    if (s.stamp !== stamp) bits.push('old version');
    return bits.join(', ');
  };
  const THIS = 'THIS FOLDER';
  if (here) {
    items.push({ section: THIS, label: `Go back to ${here.name}`, detail: tidy(cwd), note: about(here), go: { session: here.name } });
    items.push({ section: THIS, label: 'New session', detail: 'a second one for this folder', go: { folder: cwd, fresh: true } });
  } else items.push({ section: THIS, label: `Open ${base(cwd)}`, detail: tidy(cwd), go: { folder: cwd } });

  const rank = (s) => {
    const i = recent.folders.findIndex((f) => samePath(f, s.cwd));
    return i < 0 ? Infinity : i;
  };
  const others = sessions.filter((s) => s !== here).sort((a, b) => (rank(a) === rank(b) ? b.started - a.started : rank(a) - rank(b)));
  for (const s of others) items.push({ section: 'RUNNING SESSIONS', label: s.name, detail: tidy(s.cwd), note: about(s), go: { session: s.name } });
  for (const f of recent.folders) {
    if (samePath(f, cwd) || sessions.some((s) => samePath(s.cwd, f))) continue;
    items.push({ section: 'RECENT FOLDERS', label: base(f), detail: tidy(f), go: { folder: f }, forget: f });
  }
  for (const f of recent.files.slice(0, FILES_SHOWN)) items.push({ section: 'RECENT FILES', label: base(f.path), detail: tidy(path.dirname(f.path)), go: { folder: f.folder, file: f.path }, forget: f.path });
  return items;
}

// A typed path, as an entry to open it; null when it is not one.
export function typedPath(q, cwd, home = os.homedir()) {
  const s = q.trim().replace(/^"(.*)"$/, '$1');
  if (!/[\\/]|^~$|^\.\.?$|^[a-z]:/i.test(s)) return null;
  const p = path.resolve(cwd, s.replace(/^~(?=[\\/]|$)/, () => home));
  try {
    const dir = fs.statSync(p).isDirectory();
    return { section: 'OPEN A PATH', label: base(p), detail: tidy(p), go: dir ? { folder: p } : { folder: path.dirname(p), file: p } };
  } catch {
    return null;
  }
}

export class StartScreen {
  constructor(items, { cwd, onForget = () => {} }) {
    this.all = items;
    this.cwd = cwd;
    this.onForget = onForget;
    this.q = '';
    this.sel = 0;
    this.note = '';
    this.filter();
  }

  filter() {
    const q = this.q.trim().toLowerCase();
    const typed = q ? typedPath(this.q, this.cwd) : null;
    // The order stays, so the sections do too.
    const hits = q ? this.all.filter((it) => fuzzyScore(`${it.label} ${it.detail}`.toLowerCase(), q) >= 0 && `${it.label} ${it.detail}`.toLowerCase().includes(q.replace(/\\/g, '/'))) : this.all;
    this.items = typed ? [typed, ...hits] : hits;
    this.sel = Math.max(0, Math.min(this.sel, this.items.length - 1));
  }

  type(q) {
    this.q = q;
    this.sel = 0;
    this.filter();
  }

  // Returns { go } to open something, { quit: true }, or null.
  onKey(k) {
    if (k.response || k.name === 'mouse') return null;
    this.note = '';
    const n = Math.max(1, this.items.length);
    if (k.name === 'paste') this.type(this.q + k.text.split(/\r?\n/)[0]);
    else if (k.name === 'escape' && this.q) this.type('');
    else if (k.name === 'escape' || (k.ctrl && (k.name === 'c' || k.name === 'q')) || (k.alt && k.name === 'q')) return { quit: true };
    else if (k.name === 'enter') return this.items[this.sel] ? { go: this.items[this.sel].go } : null;
    else if (k.name === 'up') this.sel = (this.sel - 1 + n) % n;
    else if (k.name === 'down' || k.name === 'tab') this.sel = (this.sel + 1) % n;
    else if (k.name === 'home' || k.name === 'pageup') this.sel = 0;
    else if (k.name === 'end' || k.name === 'pagedown') this.sel = n - 1;
    else if (k.name === 'backspace') this.type([...this.q].slice(0, -1).join(''));
    else if (k.ctrl && k.name === 'u') this.type('');
    else if (k.name === 'delete') {
      const it = this.items[this.sel];
      if (!it?.forget) this.note = 'only recent folders and files can be taken off the list';
      else {
        this.onForget(it.forget);
        this.all = this.all.filter((x) => x !== it);
        this.filter();
      }
    } else if (k.ch && !k.ctrl && !k.alt) this.type(this.q + k.ch);
    return null;
  }

  render(scr) {
    const { cols: W, rows: H } = scr;
    const rows = [];
    let last = null;
    this.items.forEach((it, i) => {
      if (it.section !== last) {
        if (last) rows.push(null);
        rows.push({ head: it.section });
        last = it.section;
      }
      rows.push({ it, i });
    });
    if (!rows.length) rows.push({ head: 'nothing matches; a path opens that folder or file' });
    const w = Math.min(84, W - 2);
    const listH = Math.max(1, Math.min(rows.length, H - 7));
    const x = Math.floor((W - w) / 2);
    const y = Math.max(0, Math.floor((H - listH - 6) / 3));
    const h = listH + 5;
    for (let i = 1; i < w - 1; i++) {
      for (const [yy, c] of [[y, '='], [y + 2, '-'], [y + h - 2, '-']]) scr.set(x + i, yy, c, T.borderFocus);
      scr.set(x + i, y + h, '=', T.borderFocus);
    }
    for (let j = 0; j <= h; j++) for (const xx of [x, x + w - 1]) scr.set(xx, y + j, j === 0 || j === h ? '+' : '|', T.borderFocus);
    scr.text(x + 2, y, '[ ASCIIDE ]', T.titleFocus);
    const prompt = `> ${this.q}`;
    scr.text(x + 2, y + 1, truncate(prompt, w - 4), T.text);
    if (!this.q) scr.text(x + 5, y + 1, truncate('type to filter, or a path to open', w - 8), T.dim);

    const at = rows.findIndex((r) => r?.i === this.sel);
    const top = Math.max(0, Math.min(at - listH + 2, rows.length - listH));
    const names = Math.min(26, Math.max(0, ...this.items.map((it) => strWidth(it.label))));
    for (let j = 0; j < listH; j++) {
      const r = rows[top + j];
      const yy = y + 3 + j;
      if (!r) continue;
      if (r.head) {
        scr.text(x + 2, yy, truncate(r.head, w - 4), T.dim);
        continue;
      }
      const on = r.i === this.sel;
      if (on) scr.fill(x + 1, yy, w - 2, 1, ' ', T.overlaySel);
      scr.text(x + 2, yy, on ? '>' : ' ', on ? T.overlaySel : T.text);
      scr.text(x + 4, yy, truncate(r.it.label, names), on ? T.overlaySel : T.text);
      const dx = x + 4 + names + 2;
      const room = x + w - 2 - dx;
      const note = r.it.note ? truncate(r.it.note, Math.max(0, room - 12)) : '';
      scr.text(dx, yy, truncate(r.it.detail, Math.max(0, room - (note ? strWidth(note) + 2 : 0))), on ? T.overlaySel : T.dim);
      if (note) scr.text(x + w - 2 - strWidth(note), yy, note, on ? T.overlaySel : T.dim);
    }
    const hint = this.note || 'Up/Down pick   Enter open   Del take off the list   Esc quit';
    scr.text(x + 2, y + h - 1, truncate(hint, w - 4), this.note ? T.error : T.dim);
    return { x: Math.min(x + 2 + strWidth(prompt), x + w - 2), y: y + 1 };
  }
}

// Show the screen and wait for a choice: what to open (`go`), or null.
export function runStart({ cwd, sessions, stamp, note = '', input = process.stdin, output = process.stdout }) {
  const cfg = loadConfig().cfg;
  if (cfg) setColors(cfg.colors, cfg.theme, hasTruecolor());
  const scr = new Screen((s) => output.write(s));
  scr.setLook(T.base, T.cursor);
  const view = new StartScreen(startItems({ cwd, sessions, recent: loadRecent(), stamp }), { cwd, onForget: (p) => forget(p) });
  view.note = note;
  const draw = () => {
    scr.clear();
    scr.flush(view.render(scr));
  };
  const resize = () => {
    scr.resize(output.columns || 80, output.rows || 24);
    draw();
  };
  return new Promise((resolve) => {
    let done = false;
    const onData = (d) => parser.feed(d);
    const parser = createInputParser((k) => {
      if (done) return;
      const r = view.onKey(k);
      if (!r) return draw();
      done = true;
      parser.destroy();
      input.off('data', onData);
      output.off('resize', resize);
      input.pause();
      output.write(scr.resetCursor() + LEAVE_SCREEN);
      input.setRawMode(false);
      resolve(r.go || null);
    });
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.on('data', onData);
    input.resume();
    output.on('resize', resize);
    output.write(ENTER_SCREEN);
    resize();
  });
}
