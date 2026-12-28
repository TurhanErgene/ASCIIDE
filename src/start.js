import fs from 'node:fs';
import { wordStart } from './lineinput.js';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './config.js';
import { createInputParser } from './input.js';
import { onMac } from './mackeys.js';
import { fuzzyScore } from './palette.js';
import { forget, loadRecent, samePath } from './recent.js';
import { leftBehind } from './recover.js';
import { Screen } from './screen.js';
import { ENTER_SCREEN, LEAVE_SCREEN } from './session.js';
import { T, hasTruecolor, setColors } from './theme.js';
import { THEMES } from './themes.js';
import { VERSION, newerVersion } from './update.js';
import { strWidth, truncate } from './width.js';

// The start screen, shown by `acd` without a folder: this folder, running
// sessions, the folders and files opened lately, and ways to get at any other
// folder or file, or a new one.

const FILES_SHOWN = 5;
const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const base = (p) => path.basename(p) || p;

// "C:\Users\me\code" -> "~/code"
export function tidy(p, home = os.homedir()) {
  const inHome = home && samePath(p.slice(0, home.length), home) && /^([\\/]|$)/.test(p.slice(home.length));
  return (inHome ? `~${p.slice(home.length)}` : p).replace(/\\/g, '/');
}

// How long ago, short: "now", "5m ago", "3h ago", "2d ago", or the date.
export function ago(at, now = Date.now()) {
  if (!at) return '';
  const m = Math.floor((now - at) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m ago`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}h ago`;
  if (m < 7 * 24 * 60) return `${Math.floor(m / 1440)}d ago`;
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The entries: { section, num, label, detail, note, go, end, forget }. `go` is
// what to open: { session } | { folder, file?, fresh? } | { learn }; `end` is the session
// and `forget` the path that Del is about; `ask` (open, file or folder) has a
// path typed first. Running sessions show their own
// number, the rest go on from there.
export function startItems({ cwd, sessions, recent, stamp, left = [] }) {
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
  // Folders with unsaved text from a crash, also those not on the list.
  const lost = (f) => {
    const n = left.filter((c) => samePath(c, f)).length;
    return n ? `${count(n, 'unsaved file')} to bring back` : '';
  };
  const more = left.filter((f, i) => left.findIndex((g) => samePath(f, g)) === i && !recent.folders.some((r) => samePath(r.path, f)));
  const folders = [...more.map((f) => ({ path: f })), ...recent.folders];
  const THIS = 'THIS FOLDER';
  if (here) {
    items.push({ section: THIS, label: `Go back to ${here.name}`, detail: tidy(cwd), note: about(here), num: here.id, go: { session: here.name }, end: here });
    items.push({ section: THIS, label: 'New session', detail: 'a second one for this folder', go: { folder: cwd, fresh: true } });
  } else items.push({ section: THIS, label: `Open ${base(cwd)}`, detail: tidy(cwd), note: lost(cwd), go: { folder: cwd } });

  const OTHER = 'SOMETHING ELSE';
  items.push({ section: OTHER, label: 'Open another...', detail: 'any folder or file on this computer', ask: 'open' });
  items.push({ section: OTHER, label: 'New file...', detail: 'an empty one, wherever you say', ask: 'file' });
  items.push({ section: OTHER, label: 'New folder...', detail: 'to start a project in', ask: 'folder' });
  items.push({ section: OTHER, label: 'Practise the keys', detail: 'a short game, in files of its own', go: { learn: true } });

  for (const s of sessions.filter((x) => x !== here)) items.push({ section: 'RUNNING SESSIONS', num: s.id, label: s.name, detail: tidy(s.cwd), note: about(s), go: { session: s.name }, end: s });
  let num = Math.max(0, ...sessions.map((s) => s.id));
  for (const { path: f, at } of folders) {
    if (samePath(f, cwd) || sessions.some((s) => samePath(s.cwd, f))) continue;
    items.push({ section: 'RECENT FOLDERS', num: ++num, label: base(f), detail: tidy(f), note: lost(f) || ago(at), go: { folder: f }, forget: f });
  }
  for (const f of recent.files.slice(0, FILES_SHOWN)) items.push({ section: 'RECENT FILES', num: ++num, label: base(f.path), detail: tidy(path.dirname(f.path)), go: { folder: f.folder, file: f.path }, forget: f.path });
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

const expand = (s, cwd, home) => path.resolve(cwd, s.replace(/^~(?=[\\/]|$)/, () => home));
const ASKS = {
  open: { title: 'OPEN', empty: 'nothing here starts with that', hint: 'Enter open   Tab look inside   Left one up   Esc back' },
  file: { title: 'NEW FILE', empty: 'type a name for the file', hint: 'Enter create   Tab look inside   Left one up   Esc back' },
  folder: { title: 'NEW FOLDER', empty: 'type a name for the folder', hint: 'Enter create   Tab look inside   Left one up   Esc back' },
};

// What a path being typed can mean: what is in its folder so far, and for a
// new file or folder the one to create. `into` is the text that looks inside.
export function pathItems(ask, q, cwd, home = os.homedir()) {
  const at = Math.max(q.lastIndexOf('/'), path.sep === '\\' ? q.lastIndexOf('\\') : -1) + 1;
  const [head, rest] = [q.slice(0, at), q.slice(at)];
  const dir = expand(head, cwd, home);
  const section = `IN ${tidy(dir, home)}`;
  let found = [];
  try {
    found = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    /* no such folder (yet), or not ours to read */
  }
  const low = rest.toLowerCase();
  const isDir = (e) => {
    try {
      return e.isDirectory() || (e.isSymbolicLink() && fs.statSync(path.join(dir, e.name)).isDirectory());
    } catch {
      return false; // a link to nowhere
    }
  };
  const rank = (e) => (e.name === rest ? 0 : e.dir ? 1 : 2);
  const list = found
    .filter((e) => e.name.toLowerCase().startsWith(low) && (rest.startsWith('.') || !e.name.startsWith('.')))
    .map((e) => ({ name: e.name, dir: isDir(e) }))
    .filter((e) => ask === 'open' || e.dir)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const items = list.map((e) => {
    const p = path.join(dir, e.name);
    const into = e.dir ? `${head}${e.name}/` : null;
    return { section, label: e.name + (e.dir ? '/' : ''), detail: '', into, go: ask !== 'open' ? null : e.dir ? { folder: p } : { folder: homeFor(p, cwd, home), file: p } };
  });
  const p = path.join(dir, rest);
  if (ask === 'open') {
    if (!rest && fs.existsSync(dir)) items.unshift({ section: 'OPEN', label: base(dir), detail: tidy(dir, home), note: 'this folder', go: { folder: dir } });
  } else if (rest.trim() && !/^\.\.?$/.test(rest)) {
    const there = fs.existsSync(p);
    items.unshift({ section: ASKS[ask].title, label: rest, detail: tidy(dir, home), note: there ? 'already there' : 'create it', create: there ? null : { path: p, dir: ask === 'folder' }, go: ask === 'folder' ? { folder: p } : { folder: homeFor(p, cwd, home), file: p }, there });
  }
  return items;
}

// The folder to open a file in: this one when the file is inside it (but not
// all of the home folder), else the file's own.
function homeFor(p, cwd, home) {
  const rel = path.relative(cwd, p);
  return rel.startsWith('..') || path.isAbsolute(rel) || samePath(cwd, home) ? path.dirname(p) : cwd;
}

// Make a new file or folder, with the folders above it. Never overwrites.
export function create({ path: p, dir }) {
  fs.mkdirSync(dir ? p : path.dirname(p), { recursive: true });
  if (!dir) fs.writeFileSync(p, '', { flag: 'wx' });
}

export class StartScreen {
  constructor(items, { cwd, onForget = () => {}, mac = false }) {
    this.del = mac ? 'Ctrl+X' : 'Del'; // both work; a MacBook has no Del key
    this.all = items;
    this.cwd = cwd;
    this.onForget = onForget;
    this.q = '';
    this.sel = 0;
    this.note = '';
    this.logo = null; // lines of a theme's own drawing
    this.update = null; // a newer version, if there is one
    this.ending = null; // the session Del asks about
    this.ask = null; // the path being typed is for: open, file or folder
    this.filter();
  }

  setItems(items) {
    this.all = items;
    this.filter();
  }

  filter() {
    if (this.ask) {
      this.items = pathItems(this.ask, this.q, this.cwd);
      this.sel = Math.max(0, Math.min(this.sel, this.items.length - 1));
      return;
    }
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

  // Type a path, from this folder on; null goes back to the list.
  askFor(ask) {
    this.ask = ask;
    this.type(ask ? `${tidy(this.cwd).replace(/\/$/, '')}/` : '');
  }

  // A key while a path is typed; the ones for plain typing are left to onKey.
  onPathKey(k) {
    const it = this.items[this.sel];
    const up = () => /^[a-z]:[\\/]?$/i.test(this.q) || this.type(this.q.replace(/[^\\/]*[\\/]?$/, '') || (this.q.startsWith('/') ? '/' : ''));
    if (k.name === 'escape') this.askFor(null);
    else if (k.name === 'tab' || k.name === 'right') {
      if (it?.into) this.type(it.into);
    } else if (k.name === 'left' || (k.name === 'backspace' && k.alt)) {
      // From "~" and from nothing the way up needs the whole path.
      if (/^~?[\\/]?$/.test(this.q) && !this.q.startsWith('/')) this.q = `${expand(this.q, this.cwd, os.homedir()).replace(/\\/g, '/')}/`;
      up();
    } else if (k.name === 'enter') {
      if (it?.create) return { create: it.create, go: it.go };
      if (it?.there) this.note = `${it.label} is already there: choose another name`;
      else if (it?.go) return { go: it.go };
      else if (it?.into) this.type(it.into);
    } else return false;
    return null;
  }

  // Returns { go } to open something, with { create } to make it first,
  // { end } to end a session, { quit: true }, or null.
  onKey(k) {
    if (k.response || k.name === 'mouse') return null;
    this.note = '';
    if (this.ending) {
      const end = this.ending;
      this.ending = null;
      return k.name === 'y' && !k.ctrl && !k.alt ? { end } : null;
    }
    if (this.ask) {
      const r = this.onPathKey(k);
      if (r !== false) return r;
    }
    const n = Math.max(1, this.items.length);
    const byNum = !this.q && /^[1-9]$/.test(k.ch || '') && this.items.find((it) => it.num === Number(k.ch));
    if (byNum) return { go: byNum.go };
    if (k.name === 'paste') this.type(this.q + k.text.split(/\r?\n/)[0]);
    else if (k.name === 'escape' && this.q) this.type('');
    else if (k.name === 'escape' || (k.ctrl && (k.name === 'c' || k.name === 'q')) || (k.alt && k.name === 'q')) return { quit: true };
    else if (k.name === 'enter') {
      const it = this.items[this.sel];
      if (it?.ask) this.askFor(it.ask);
      else if (it) return { go: it.go };
    }
    else if (k.name === 'up') this.sel = (this.sel - 1 + n) % n;
    else if (k.name === 'down' || k.name === 'tab') this.sel = (this.sel + 1) % n;
    else if (k.name === 'home' || k.name === 'pageup') this.sel = 0;
    else if (k.name === 'end' || k.name === 'pagedown') this.sel = n - 1;
    else if (k.name === 'backspace') this.type(k.ctrl ? this.q.slice(0, wordStart(this.q, this.q.length)) : [...this.q].slice(0, -1).join(''));
    else if (k.ctrl && k.name === 'u') this.type('');
    else if (k.name === 'delete' || (k.ctrl && !k.alt && k.name === 'x')) {
      const it = this.items[this.sel];
      if (this.ask) return null;
      if (it?.end) this.ending = it.end;
      else if (!it?.forget) this.note = 'nothing to end or take off the list here';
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
    if (!rows.length) rows.push({ head: this.ask ? ASKS[this.ask].empty : 'nothing matches; a path opens that folder or file' });
    const w = Math.min(84, W - 2);
    const listH = Math.max(1, Math.min(rows.length, H - 7));
    const x = Math.floor((W - w) / 2);
    const logo = this.logo && H >= listH + this.logo.length + 8 && W >= this.logo[0].length + 2 ? this.logo : [];
    const tall = logo.length ? logo.length + 1 : 0;
    const y = tall + Math.max(0, Math.floor((H - tall - listH - 6) / 3));
    logo.forEach((l, i) => scr.text(Math.floor((W - l.length) / 2), y - tall + i, l, T.art));
    const h = listH + 5;
    for (let i = 1; i < w - 1; i++) {
      for (const [yy, c] of [[y, '='], [y + 2, '-'], [y + h - 2, '-']]) scr.set(x + i, yy, c, T.borderFocus);
      scr.set(x + i, y + h, '=', T.borderFocus);
    }
    for (let j = 0; j <= h; j++) for (const xx of [x, x + w - 1]) scr.set(xx, y + j, j === 0 || j === h ? '+' : '|', T.borderFocus);
    const title = `[ ASCIIDE ${VERSION} ]`;
    scr.text(x + 2, y, title, T.titleFocus);
    const news = this.update && [`[ ${this.update} is out: run acd update ]`, '[ acd update ]'].find((s) => s.length + title.length + 6 <= w);
    if (news) scr.text(x + w - 2 - news.length, y, news, T.chord);
    // The end of a long path is the part being typed.
    let shown = this.q;
    const label = this.ask ? `${ASKS[this.ask].title} > ` : '> ';
    while (strWidth(label + shown) > w - 4) shown = [...shown].slice(1).join('');
    const prompt = label + shown;
    scr.text(x + 2, y + 1, prompt, T.text);
    if (!this.q && !this.ask) scr.text(x + 5, y + 1, truncate('type to filter, or a path to open', w - 8), T.dim);

    const at = rows.findIndex((r) => r?.i === this.sel);
    const top = Math.max(0, Math.min(at - listH + 2, rows.length - listH));
    const names = Math.min(26, Math.max(0, ...this.items.map((it) => strWidth(it.label))));
    const nums = !this.q && this.items.some((it) => it.num <= 9) ? 3 : 0;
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
      if (nums && r.it.num <= 9) scr.text(x + 4, yy, String(r.it.num), on ? T.overlaySel : T.titleFocus);
      scr.text(x + 4 + nums, yy, truncate(r.it.label, names), on ? T.overlaySel : T.text);
      const dx = x + 4 + nums + names + 2;
      const room = x + w - 2 - dx;
      const note = r.it.note ? truncate(r.it.note, Math.max(0, room - 12)) : '';
      scr.text(dx, yy, truncate(r.it.detail, Math.max(0, room - (note ? strWidth(note) + 2 : 0))), on ? T.overlaySel : T.dim);
      if (note) scr.text(x + w - 2 - strWidth(note), yy, note, on ? T.overlaySel : T.dim);
    }
    const cur = this.items[this.sel];
    const del = cur?.end ? `${this.del} end session   ` : cur?.forget ? `${this.del} take off the list   ` : '';
    let hint = this.note || this.ask && ASKS[this.ask].hint || `${nums ? '1-9 or ' : ''}Enter open   ${del}Esc quit`;
    if (this.ending) {
      const s = this.ending;
      const lost = s.dirty ? `, ${count(s.dirty, 'file')} UNSAVED` : '';
      hint = `End ${s.name}? Closes ${count(s.shells, 'shell')}${lost}.   y yes   n no`;
    }
    scr.text(x + 2, y + h - 1, truncate(hint, w - 4), this.note || this.ending ? T.error : T.dim);
    return { x: Math.min(x + 2 + strWidth(prompt), x + w - 2), y: y + 1 };
  }
}

// Show the screen and wait for a choice: what to open (`go`), or null.
// load() lists the running sessions and end(name) ends one.
export async function runStart({ cwd, load, end, stamp, note = '', input = process.stdin, output = process.stdout }) {
  const cfg = loadConfig().cfg;
  if (cfg) setColors(cfg.colors, cfg.theme, hasTruecolor());
  const scr = new Screen((s) => output.write(s));
  scr.setLook(T.base, T.cursor);
  const items = async () => {
    const sessions = await load();
    return startItems({ cwd, sessions, recent: loadRecent(), stamp, left: leftBehind().map((c) => c.cwd) });
  };
  const view = new StartScreen(await items(), { cwd, onForget: (p) => forget(p), mac: onMac() });
  view.note = note;
  view.logo = THEMES[cfg?.theme]?.logo || null;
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
    newerVersion(cfg)
      .then((v) => {
        if (!v || done) return;
        view.update = v;
        draw();
      })
      .catch(() => {});
    const onData = (d) => parser.feed(d);
    let busy = false;
    const parser = createInputParser((k) => {
      if (done || busy) return;
      const r = view.onKey(k);
      if (!r) return draw();
      if (r.end) {
        busy = true;
        view.note = `ending ${r.end.name} ...`;
        draw();
        end(r.end.name)
          .then(async (ok) => {
            view.setItems(await items());
            view.note = ok ? '' : `could not end ${r.end.name}`;
          })
          .catch((e) => (view.note = `could not end ${r.end.name}: ${e.message}`))
          .finally(() => {
            busy = false;
            draw();
          });
        return;
      }
      if (r.create) {
        try {
          create(r.create);
        } catch (e) {
          view.note = `could not create it: ${e.code || e.message}`;
          return draw();
        }
      }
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
