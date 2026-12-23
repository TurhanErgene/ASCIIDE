import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configPath } from './config.js';
import { Doc } from './editor.js';
import { env } from './env.js';
import { sameFile } from './files.js';
import { samePath } from './recent.js';

// Unsaved text survives a crash, a kill and a power cut. While a window has
// unsaved text, a copy of it lies in a private folder beside the settings,
// about a second behind the typing. Saving, or closing the window without
// saving, removes it. A copy whose Asciide is gone is brought back when its
// folder is opened again.

const EVERY = 1000;
const BEAT = 30000; // how often a running Asciide shows its copies are in use
const STALE = 6 * BEAT;
const MAX_TRIES = 3; // brought back this often and crashed right after: leave it be

export function unsavedDir() {
  return env('_CONFIG') ? `${configPath()}.unsaved` : path.join(path.dirname(configPath()), 'unsaved');
}

const gone = (e) => e.code === 'ENOENT';
const remove = (f) => {
  try {
    fs.unlinkSync(f);
  } catch (e) {
    if (!gone(e)) throw e;
  }
};

let made = 0;

export class Keeper {
  constructor(app, dir = unsavedDir()) {
    this.app = app;
    this.dir = dir;
    this.owner = `${process.pid}-${Date.now().toString(36)}-${++made}`;
    this.kept = new Map(); // doc -> { at: its file, rev: what the file holds }
    this.n = 0;
    this.tries = 0;
    this.busy = false;
    this.closed = false;
    this.next = 0;
    this.beat = Date.now();
    this.timer = setInterval(() => void this.tick(), EVERY);
    this.timer.unref?.();
  }

  unsaved() {
    return this.app.cfg?.keepUnsaved === false ? [] : this.app.wins.filter((d) => d?.dirty && !d.readOnly);
  }

  slot(d) {
    if (!this.kept.has(d)) this.kept.set(d, { at: path.join(this.dir, `${this.owner}-${++this.n}.json`), rev: null });
    return this.kept.get(d);
  }

  text(d) {
    const { file, title, eol, cy, cx, stamp } = d;
    return JSON.stringify({ v: 1, cwd: this.app.cwd, pid: process.pid, host: os.hostname(), owner: this.owner, at: Date.now(), tries: this.tries, file, title, eol, cy, cx, stamp, text: d.lines.join('\n') });
  }

  // Drop the copies of windows that were saved or closed.
  tidy(docs) {
    for (const [d, k] of this.kept) {
      if (docs.includes(d)) continue;
      remove(k.at);
      this.kept.delete(d);
    }
  }

  async tick() {
    if (this.busy || this.closed || Date.now() < this.next) return;
    this.busy = true;
    const t0 = Date.now();
    try {
      const docs = this.unsaved();
      this.tidy(docs);
      if (t0 - this.beat > BEAT) {
        this.beat = t0;
        for (const k of this.kept.values()) await fs.promises.utimes(k.at, new Date(), new Date()).catch(() => (k.rev = null));
      }
      for (const d of docs) {
        const k = this.slot(d);
        if (k.rev === d.rev) continue;
        const rev = d.rev;
        await this.write(k.at, this.text(d));
        k.rev = rev;
      }
      this.failed = false;
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
      this.next = Date.now() + (Date.now() - t0) * 10; // big files on slow disks: less often
    }
  }

  fail(e) {
    if (this.failed || this.closed) return;
    this.failed = true;
    this.app.flash(`! cannot keep copies of unsaved text in ${this.dir}: ${e.code || e.message}`, 10000);
    this.app.requestRender();
  }

  // On the disk before it takes the place of the last one.
  async write(at, text) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${at}.tmp`;
    const f = await fs.promises.open(tmp, 'w', 0o600);
    try {
      await f.writeFile(text);
      await f.sync();
    } finally {
      await f.close();
    }
    if (this.closed) return remove(tmp); // flush() or discard() had the last word
    fs.renameSync(tmp, at);
  }

  // The same at once, for when the program is about to end. Returns the docs
  // that are safe.
  flush() {
    const docs = this.unsaved();
    this.tidy(docs);
    const safe = [];
    for (const d of docs) {
      const k = this.slot(d);
      if (k.rev !== d.rev) {
        fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
        const tmp = `${k.at}.now`;
        fs.writeFileSync(tmp, this.text(d), { mode: 0o600, flush: true });
        fs.renameSync(tmp, k.at);
        k.rev = d.rev;
      }
      safe.push(d);
    }
    return safe;
  }

  // `discard`: the user said to throw unsaved text away.
  close({ discard = false } = {}) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    try {
      if (discard) this.tidy([]);
      else this.flush();
    } catch (e) {
      process.stderr.write(`unsaved text: ${e?.stack || e}\n`);
    }
  }
}

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// Is the Asciide that wrote it still there? Its number alone does not tell:
// after a power cut another program may have it.
function inUse(c, mtime) {
  if (Date.now() - mtime > STALE) return false;
  if (c.host === os.hostname() && mtime < Date.now() - os.uptime() * 1000 - 5000) return false; // from before the computer started
  return c.host !== os.hostname() || (c.pid !== process.pid && running(c.pid));
}

// Every copy left behind: [{ path, cwd, file, title, text, at, ... }], oldest first.
export function leftBehind(dir = unsavedDir()) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const at = path.join(dir, n);
    try {
      const c = JSON.parse(fs.readFileSync(at, 'utf8'));
      if (typeof c.text !== 'string' || typeof c.cwd !== 'string') continue;
      if (!inUse(c, fs.statSync(at).mtimeMs)) out.push({ ...c, path: at });
    } catch {
      /* not one of ours, or just being removed */
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

export function forgetOwner(owner, dir = unsavedDir()) {
  for (const c of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (c.startsWith(`${owner}-`)) remove(path.join(dir, c));
}

const load = (c) => {
  try {
    const d = Doc.load(c.file);
    return d.readOnly ? null : d;
  } catch {
    return null; // gone from the disk, or no file at all
  }
};

// Put what was left behind in this folder back into windows, still unsaved.
// Returns what to tell the user, or null.
export function bringBack(app) {
  const keeper = app.keeper;
  const mine = leftBehind(keeper.dir).filter((c) => samePath(c.cwd, app.cwd));
  if (!mine.length) return null;
  const tries = Math.max(...mine.map((c) => c.tries || 0));
  if (tries >= MAX_TRIES) return `! unsaved text was left where it is, as Asciide ended each time it was brought back: ${keeper.dir}`;

  const groups = [];
  for (const c of mine) {
    const g = groups.find(([x]) => (c.file ? sameFile(x.file, c.file) : x === c));
    if (g) g.push(c);
    else groups.push([c]);
  }
  const back = [];
  let left = 0;
  let moved = false;
  for (const g of groups) {
    const last = g.at(-1);
    const have = last.file ? app.wins.findIndex((w) => sameFile(w?.file, last.file)) : -1;
    const open = app.wins[have];
    const disk = open || load(last);
    const text = disk?.lines.join('\n');
    const fresh = g.filter((c) => c.text !== text);
    if (!fresh.length) {
      for (const c of g) remove(c.path); // it had been saved after all
      continue;
    }
    const slot = open ? have : app.wins.findIndex((w) => !w);
    if (open?.dirty || slot < 0) {
      left++;
      continue;
    }
    const d = disk || new Doc({ file: last.file, title: last.title });
    if (disk && last.stamp && last.stamp !== disk.stamp) moved = true;
    for (const c of fresh) d.setText(c.text); // with several, Ctrl+Z goes back through them
    d.eol = last.eol || d.eol;
    d.cy = Math.max(0, Math.min(last.cy || 0, d.lines.length - 1));
    d.setX(Math.max(0, Math.min(last.cx || 0, d.line().length)));
    d.centerNext = true;
    app.wins[slot] = d;
    back.push({ d, slot, g });
  }
  if (back.length) {
    keeper.tries = tries + 1;
    setTimeout(() => (keeper.tries = 0), 60000).unref?.();
    app.winIdx = back[0].slot;
    app.focusEditor();
    try {
      const safe = keeper.flush(); // our own copies first, then the old ones go
      for (const { d, g } of back) if (safe.includes(d)) for (const c of g) remove(c.path);
    } catch (e) {
      keeper.fail(e);
    }
  }
  const names = back.map((b) => b.d.title);
  const what = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
  const rest = left ? `   ${left} more: close some windows and open the folder again` : '';
  if (!back.length) return left ? `! unsaved text is waiting:${rest.slice(2)}` : null;
  return `brought back unsaved text: ${what}   ${moved ? 'the file on disk has CHANGED since: Ctrl+Z shows it' : 'Ctrl+S saves it, Ctrl+Z shows the saved file'}${rest}`;
}
