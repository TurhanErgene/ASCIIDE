import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { T } from './theme.js';
import { truncate } from './width.js';

// The git view in the sidebar: branch, staged and changed files, with keys
// to look at diffs, stage, unstage and commit. Talks to the git command.

export const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' };

export function git(cwd, args, timeout = 5000) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout, env: ENV, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  if (r.error) return { ok: false, out: '', err: r.error.code === 'ENOENT' ? 'git is not installed' : r.error.message };
  return { ok: r.status === 0, out: r.stdout, err: (r.stderr || '').trim() };
}

// Slow commands (commit may run hooks) without freezing the screen.
export function gitAsync(cwd, args, timeout = 120000, input = null) {
  return new Promise((resolve) => {
    const p = execFile('git', args, { cwd, encoding: 'utf8', timeout, env: ENV, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (e, out, err) => {
      resolve({ ok: !e, out: out || '', err: (err || e?.message || '').trim() });
    });
    if (input !== null) {
      p.stdin?.on('error', () => {}); // git may stop before reading it all
      p.stdin?.end(input);
    }
  });
}

// Git names the top folder of a repository by its real path. Opened through a
// link (on a Mac all of /tmp and /var is one), ours is spelled otherwise, and
// files must be named our way to be found in the tree and the windows.
export function topFolder(cwd, top) {
  top = path.resolve(top.trim());
  try {
    const real = fs.realpathSync.native;
    const ours = path.resolve(cwd, path.relative(real(cwd), real(top)));
    if (real(ours) === real(top)) return ours; // not so for a link into the repository
  } catch {
    /* not there any more */
  }
  return top;
}

// Git refuses a repository that another user owns (from Windows, all those in
// WSL) until the user says it is fine. Returns the name git wants in its list
// of trusted folders, or null when something else is wrong.
export function untrusted(err) {
  if (!/dubious ownership/i.test(err || '')) return null;
  return /safe\.directory\s+(.+?)\s*$/m.exec(err)?.[1].replace(/^'(.*)'$/, '$1') || null;
}

// Parse `git status --porcelain=v1 -b -z`.
export function parseStatus(raw) {
  const parts = raw.split('\0');
  const res = { branch: '', upstream: '', ahead: 0, behind: 0, gone: false, staged: [], changes: [] };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (p.startsWith('## ')) {
      const h = p.slice(3);
      const m = /^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(h);
      if (m) {
        res.branch = m[1];
        res.upstream = m[2] || '';
        const a = /ahead (\d+)/.exec(m[3] || '');
        const b = /behind (\d+)/.exec(m[3] || '');
        res.ahead = a ? Number(a[1]) : 0;
        res.behind = b ? Number(b[1]) : 0;
        res.gone = m[3] === 'gone'; // deleted on the server
      }
      continue;
    }
    const X = p[0];
    const Y = p[1];
    const file = p.slice(3);
    let orig = null;
    if (X === 'R' || X === 'C') orig = parts[++i];
    if (X === '?' && Y === '?') {
      res.changes.push({ code: '?', path: file, staged: false });
      continue;
    }
    if (X === '!') continue;
    if (X === 'U' || Y === 'U' || (X === Y && (X === 'A' || X === 'D'))) {
      res.changes.push({ code: 'U', xy: X + Y, path: file, staged: false }); // a conflict, until it is staged
      continue;
    }
    if (X !== ' ') res.staged.push({ code: X, path: file, orig, staged: true });
    if (Y !== ' ') res.changes.push({ code: Y, path: file, staged: false });
  }
  return res;
}

const codeStyles = () => ({ M: T.key, T: T.key, A: T.diffAdd, D: T.diffDel, R: T.dir, C: T.dir, U: T.error, '?': T.diffAdd, '*': T.key });
const clash = (e) => e.code === 'U';
const markKey = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

// Git marks for the file tree: a letter per changed file, '*' on folders
// that contain changes. Reads `git status` in the background, so a big
// repository never holds up the screen.
export class GitMarks {
  constructor(cwd, onChange) {
    this.cwd = cwd;
    this.onChange = onChange;
    this.root = null;
    this.map = new Map();
    this.sig = '';
    this.running = false;
    this.again = false;
    this.next = 0;
  }

  // Read the status again; without force at most every 2 s, and less often
  // where git itself is slow.
  async poll(force = false) {
    if (this.running) {
      this.again ||= force;
      return;
    }
    if (!force && Date.now() < this.next) return;
    this.running = true;
    const t0 = Date.now();
    try {
      this.set(await this.read());
    } finally {
      this.running = false;
      this.next = Date.now() + Math.max(1500, (Date.now() - t0) * 5);
    }
    if (this.again) {
      this.again = false;
      return this.poll(true);
    }
  }

  // The raw status; '' outside a repository; null when git failed this time.
  async read() {
    if (!this.root) {
      // --show-cdup, not --show-toplevel: keeps our spelling of the path
      const r = await gitAsync(this.cwd, ['rev-parse', '--show-cdup'], 10000);
      if (!r.ok) return '';
      this.root = path.resolve(this.cwd, r.out.trim());
    }
    const s = await gitAsync(this.cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--', '.'], 30000);
    if (s.ok) return s.out;
    if (!/not a git repository/i.test(s.err)) return null;
    this.root = null;
    return '';
  }

  set(raw) {
    if (raw === null || raw === this.sig) return;
    this.sig = raw;
    this.map = this.root ? buildMarks(parseStatus(raw), this.root, this.cwd) : new Map();
    this.onChange?.();
  }

  // The mark for a path: 'M', 'A', '?', ... or '*' for a folder, or ''.
  get(p) {
    if (!this.map.size) return '';
    const own = this.map.get(markKey(p));
    if (own) return own;
    // inside a folder that is new as a whole
    for (let d = path.dirname(p); d.length >= this.root.length; d = path.dirname(d)) {
      if (this.map.get(markKey(d)) === '?') return '?';
      if (d === path.dirname(d)) break;
    }
    return '';
  }

  style(mark) {
    return codeStyles()[mark] || T.text;
  }
}

export function buildMarks(st, root, cwd) {
  const map = new Map();
  const put = (e) => {
    const p = path.resolve(root, e.path);
    const k = markKey(p);
    const had = map.get(k);
    // conflict first; a new file edited since it was staged stays new
    map.set(k, had === 'U' || e.code === 'U' ? 'U' : had === 'A' && e.code !== 'D' ? 'A' : e.code);
    for (let d = path.dirname(p); d.length > cwd.length; d = path.dirname(d)) {
      if (!map.has(markKey(d))) map.set(markKey(d), '*');
      if (d === path.dirname(d)) break;
    }
  };
  st.staged.forEach(put);
  st.changes.forEach(put);
  return map;
}

export class GitView {
  constructor(cwd) {
    this.cwd = cwd;
    this.root = null;
    this.st = null;
    this.error = '';
    this.sel = 0;
    this.top = 0;
    this.at = 0;
    this.busy = '';
    this.distrust = null; // see untrusted()
  }

  refresh() {
    this.at = Date.now();
    const top = git(this.cwd, ['rev-parse', '--show-toplevel']);
    this.distrust = top.ok ? null : untrusted(top.err);
    if (!top.ok) {
      this.root = null;
      this.st = null;
      this.error = /not a git repository/i.test(top.err) ? 'not a git repository' : this.distrust ? 'git does not trust this folder' : top.err.split('\n')[0];
      return;
    }
    this.root = topFolder(this.cwd, top.out);
    const s = git(this.root, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all']);
    if (!s.ok) {
      this.error = s.err.split('\n')[0];
      return;
    }
    this.error = '';
    this.st = parseStatus(s.out);
    this.sel = Math.min(this.sel, Math.max(0, this.files().length - 1));
  }

  files() {
    if (!this.st) return [];
    const { staged, changes } = this.st;
    return [...changes.filter(clash), ...staged, ...changes.filter((e) => !clash(e))];
  }

  get selected() {
    return this.files()[this.sel] || null;
  }

  abs(e) {
    return path.join(this.root, e.path);
  }

  // The diff text for an entry (untracked files show as all-new lines).
  diff(e) {
    if (e.code === '?') {
      let text;
      try {
        text = fs.readFileSync(this.abs(e), 'utf8');
      } catch (err) {
        return `cannot read ${e.path}: ${err.code}`;
      }
      const lines = text.split(/\r?\n/);
      if (lines.at(-1) === '') lines.pop();
      return [`new file ${e.path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => '+' + l)].join('\n');
    }
    const r = git(this.root, ['diff', '--no-color', ...(e.staged ? ['--cached'] : []), '--', e.path]);
    if (!r.ok) return r.err || 'git diff failed';
    return r.out.trim() || `no textual changes in ${e.path} (mode or binary change)`;
  }

  stage(e) {
    return git(this.root, ['add', '--', e.path]);
  }

  unstage(e) {
    const r = git(this.root, ['reset', '-q', '--', e.path]);
    return r.ok ? r : git(this.root, ['rm', '--cached', '-q', '--', e.path]); // repository without commits
  }

  // Returns an action for the app, or null.
  handleKey(k) {
    if (k.ctrl || k.alt) return null;
    const n = this.files().length;
    const name = k.ch && k.ch !== ' ' ? k.ch : k.name;
    if (this.distrust && (name === 't' || name === 'enter')) return { action: 'trust' };
    switch (name) {
      case 'up': case 'k': if (n) this.sel = (this.sel - 1 + n) % n; return null;
      case 'down': case 'j': if (n) this.sel = (this.sel + 1) % n; return null;
      case 'home': case 'g': this.sel = 0; return null;
      case 'end': case 'G': this.sel = Math.max(0, n - 1); return null;
      case 'enter': case 'd': return this.selected ? { action: 'diff' } : null;
      case 'o': return this.selected ? { action: 'open' } : null;
      case 'space': return this.selected ? { action: this.selected.staged ? 'unstage' : 'stage' } : null;
      case 's': return this.selected ? { action: 'stage' } : null;
      case 'u': return this.selected ? { action: 'unstage' } : null;
      case 'S': return { action: 'stageAll' };
      case 'U': return { action: 'unstageAll' };
      case 'c': return { action: 'commit' };
      case 'p': return { action: 'pull' };
      case 'P': return { action: 'push' };
      case 'f': return { action: 'fetch' };
      case 'b': return { action: 'branches' };
      case 'z': return { action: 'stash' };
      case 'Z': return { action: 'stashes' };
      case 'l': return { action: 'log' };
      case 'h': return this.selected ? { action: 'fileLog' } : null;
      case 'r': case 'R': this.refresh(); return { action: 'refreshed' };
    }
    return null;
  }

  render(scr, r, focused, rel) {
    if (Date.now() - this.at > 3000 && !this.busy) this.refresh();
    let y = r.y;
    const line = (text, st = '') => {
      if (y < r.y + r.h) scr.text(r.x, y, truncate(text, r.w), st);
      y++;
    };
    if (!this.st) {
      line(this.error || 'reading git status...', T.dim);
      y++;
      if (this.distrust) {
        line('Another user owns it.', T.dim);
        line('t  trust it', T.text);
      }
      if (this.error === 'not a git repository') {
        line('Start one from a terminal:', T.dim);
        line('  git init', T.text);
      }
      return;
    }
    const s = this.st;
    const track = s.upstream ? ` -> ${s.upstream}${s.ahead ? ` +${s.ahead}` : ''}${s.behind ? ` -${s.behind}` : ''}${s.gone ? ' (gone)' : ''}` : '';
    line(`${s.branch}${track}`, T.dir);
    if (this.busy) line(this.busy, T.key);
    y++;
    const hints = [this.selected?.code === 'U' ? 'Enter solve conflict' : 'Enter diff  c commit', 'Space stage/unstage', 'S/U all   o open'];
    if (r.h >= 16) hints.push('p pull P push f fetch', 'b branch  z/Z stash', 'l history h of file');
    const hintRows = r.h >= 12 ? hints.length + 1 : 0;
    const listTop = y;
    const listH = Math.max(1, r.y + r.h - hintRows - listTop);
    // flat list of rows: headers and files
    const rows = [];
    const section = (title, list) => {
      if (!list.length) return;
      rows.push({ header: `${title} (${list.length})` });
      for (const e of list) rows.push({ e });
    };
    section('CONFLICTS', s.changes.filter(clash));
    section('STAGED', s.staged);
    section('CHANGES', s.changes.filter((e) => !clash(e)));
    if (!rows.length) rows.push({ header: 'nothing to commit - clean' });
    const files = this.files();
    const selRow = rows.findIndex((x) => x.e && x.e === files[this.sel]);
    if (selRow >= 0) {
      if (selRow < this.top) this.top = Math.max(0, selRow - 1);
      if (selRow >= this.top + listH) this.top = selRow - listH + 1;
    }
    this.top = Math.max(0, Math.min(this.top, Math.max(0, rows.length - listH)));
    const codeStyle = { ...codeStyles(), '?': T.dim };
    for (let i = 0; i < listH; i++) {
      const row = rows[this.top + i];
      if (!row) break;
      const yy = listTop + i;
      if (row.header) {
        scr.text(r.x, yy, truncate(row.header, r.w), T.title);
        continue;
      }
      const isSel = row.e === files[this.sel];
      const st = isSel ? (focused ? T.sel : T.selDim) : '';
      if (isSel) scr.fill(r.x, yy, r.w, 1, ' ', st);
      scr.text(r.x + 1, yy, row.e.code, isSel ? st : codeStyle[row.e.code] || T.text);
      const shown = rel(this.abs(row.e));
      scr.text(r.x + 3, yy, truncate(shown, r.w - 3), isSel ? st : T.file);
    }
    if (hintRows) hints.forEach((h, i) => scr.text(r.x, r.y + r.h - hints.length + i, truncate(h, r.w), T.dim));
  }
}
