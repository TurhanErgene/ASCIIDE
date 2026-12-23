import path from 'node:path';
import { Doc } from './editor.js';
import { gitAsync, topFolder, untrusted } from './git.js';
import { askTrust } from './gitops.js';
import { DIFF_LANG } from './highlight.js';
import { Palette } from './palette.js';

// Looking back in git: the commits of the project or of one file, what a
// commit changed, and who last changed each line. Reads only.

const MAX = 2000; // commits in a list
const NONE = /^0+$/; // the "commit" of lines that are not committed yet
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const first = (s) => s.split('\n')[0].replace(/^(fatal|error): /, '');

// How long ago, short: "5m", "3h", "12d", "4mo", "2y".
export function age(seconds, now = Date.now() / 1000) {
  const s = Math.max(0, now - seconds);
  for (const [unit, size] of [['y', 365.25 * 86400], ['mo', 30.44 * 86400], ['d', 86400], ['h', 3600], ['m', 60]]) {
    if (s >= size) return `${Math.floor(s / size)}${unit}`;
  }
  return 'now';
}
const ago = (t) => (age(t) === 'now' ? 'just now' : `${age(t)} ago`);

// Output of `git log` in FORMAT, with the file's name at that time last.
const FORMAT = '--format=%x01%H%x00%h%x00%an%x00%at%x00%s%x00';
export function parseLog(out) {
  return out.split('\x01').slice(1).map((r) => {
    const [hash, short, author, at, subject, rest = ''] = r.split('\0');
    return { hash, short, author, at: Number(at), subject, file: rest.trim() || null };
  });
}

// `git blame --porcelain` as one { hash, author, at, subject } per line.
export function parseBlame(out) {
  const commits = new Map();
  const lines = [];
  let c = null;
  for (const l of out.split('\n')) {
    if (l[0] === '\t') {
      lines.push(c);
      continue;
    }
    const m = /^(\^?[0-9a-f]{40,64}) \d+ \d+/.exec(l);
    if (m) {
      if (!commits.has(m[1])) commits.set(m[1], { hash: m[1], author: '', at: 0, subject: '', none: NONE.test(m[1]) });
      c = commits.get(m[1]);
    } else if (l.startsWith('author ')) c.author = l.slice(7);
    else if (l.startsWith('author-time ')) c.at = Number(l.slice(12));
    else if (l.startsWith('summary ')) c.subject = l.slice(8);
  }
  return lines;
}

const free = (app) => !app.palette && !app.textIn && !app.prompt && !app.searchOpen && !app.chord && !app.exiting;

// Git wants to know whether the folder is trusted: ask, then try again.
function distrusted(app, err, again) {
  const dir = untrusted(err);
  if (dir) free(app) ? askTrust(app, dir, again) : app.flash('! git does not trust this folder: Alt+G, then t');
  return !!dir;
}

async function list(app, cwd, args, title, open) {
  app.flash('reading the history ...', 30000);
  const r = await gitAsync(cwd, ['-c', 'core.quotePath=false', 'log', `-n${MAX}`, '--no-color', FORMAT, ...args]);
  app.requestRender();
  if (!r.ok) {
    return app.flash(/does not have any commits|bad default revision/i.test(r.err) ? 'nothing is committed yet' : `! ${first(r.err)}`);
  }
  const commits = parseLog(r.out);
  if (!commits.length) return app.flash('git has no history for this file: it was never committed');
  if (!free(app)) return app.flash('');
  app.flash('');
  const items = commits.map((c) => ({ label: `${c.short}  ${c.subject}`, match: `${c.short} ${c.subject} ${c.author}`, keys: `${c.author}  ${ago(c.at)}`, run: () => open(c) }));
  app.palette = new Palette(items, { title, note: commits.length === MAX ? '+ commits (the newest)' : ' commits', wide: true });
}

// The commits of the branch.
export function log(app) {
  const g = app.git;
  if (!g.root) g.refresh();
  if (g.distrust) return askTrust(app, g.distrust, () => log(app));
  if (!g.root) return app.flash(`! ${g.error || 'not a git repository'}`);
  return list(app, g.root, [], `HISTORY OF ${g.st?.branch || 'HEAD'}`, (c) => show(app, g.root, c.hash));
}

// The commits that changed one file, followed through renames.
export async function fileLog(app, file) {
  if (!file) return app.flash('! this window has no file');
  const cwd = path.dirname(file);
  const top = await gitAsync(cwd, ['rev-parse', '--show-toplevel']);
  if (distrusted(app, top.err, () => fileLog(app, file))) return;
  if (!top.ok) return app.flash(`! ${/not a git repository/i.test(top.err) ? 'not in a git repository' : first(top.err)}`), app.requestRender();
  const root = topFolder(cwd, top.out);
  return list(app, cwd, ['--follow', '--name-only', '--', path.basename(file)], `HISTORY OF ${path.basename(file)}`, (c) => show(app, root, c.hash, c.file));
}

// What a commit changed, in a read-only window; `file` limits it to one file.
export async function show(app, root, hash, file = null) {
  const args = ['-c', 'core.quotePath=false', 'show', '--no-color', '--stat', '--patch', '-m', '--first-parent', '--format=commit %H%nAuthor: %an%nDate:   %ad%n%n%w(0,4,4)%B', '--date=format:%Y-%m-%d %H:%M', hash];
  const r = await gitAsync(root, file ? [...args, '--', `:(top)${file}`] : args);
  if (app.exiting) return;
  app.safe(() => {
    app.requestRender();
    if (!r.ok) return app.flash(`! ${/maxBuffer/.test(r.err) ? 'this commit is too large to show here' : first(r.err)}`);
    const doc = new Doc({ title: hash.slice(0, 7), text: r.out.trimEnd(), readOnly: true });
    doc.lang = DIFF_LANG;
    doc.isDiff = true;
    const i = app.wins.findIndex((d) => d?.isDiff);
    if (i >= 0) {
      app.wins[i] = doc;
      app.selectWindow(i);
    } else app.placeDoc(doc);
  });
}

// ------------------------------------------------------------ who changed it

function blameOf(d) {
  // the text as it is in the window, so unsaved lines are told apart
  return gitAsync(path.dirname(d.file), ['blame', '--porcelain', '--contents', '-', '--', path.basename(d.file)], 60000, d.lines.join(d.eol));
}
const why = (err) => (/no such path|no such ref|bad revision/i.test(err) ? 'git does not know this file yet' : /not a git repository/i.test(err) ? 'not in a git repository' : first(err));

// Ctrl+K B: names beside the lines, on or off.
export async function toggleBlame(app, d) {
  if (d.blame) {
    d.blame = null;
    return app.flash('');
  }
  if (!d.file || d.readOnly) return app.flash('! this window has no file in git');
  d.blame = { lines: [], rev: -1, busy: false };
  await refresh(app, d, true);
}

async function refresh(app, d, say = false) {
  const b = d.blame;
  b.busy = true;
  const rev = d.rev;
  const r = await blameOf(d);
  b.busy = false;
  if (d.blame !== b || app.exiting) return;
  if (!r.ok) {
    d.blame = null;
    if (!distrusted(app, r.err, () => toggleBlame(app, d))) app.flash(`! ${why(r.err)}`);
  } else {
    b.lines = parseBlame(r.out);
    for (const c of new Set(b.lines)) c.age = age(c.at);
    b.rev = rev; // typed on meanwhile? then the next drawing asks again
    if (say) app.flash('who last changed each line   Ctrl+K O shows that commit   Ctrl+K B turns this off', 7000);
  }
  app.requestRender();
}

// Called with every drawing: names follow the text, a moment after typing stops.
export function keepBlame(app) {
  for (const d of app.wins) {
    const b = d?.blame;
    if (!b || b.busy || b.rev === d.rev) continue;
    clearTimeout(b.timer);
    b.timer = setTimeout(() => d.blame === b && !b.busy && refresh(app, d), 400);
    b.timer.unref?.();
  }
}

// After a commit or a pull the same lines belong to other commits.
export function staleBlame(app) {
  for (const d of app.wins) if (d?.blame) d.blame.rev = -1;
}

export const describe = (c) => (c.none ? 'not committed yet' : `${c.hash.replace('^', '').slice(0, 7)} ${c.author}, ${ago(c.at)}: ${c.subject}`);

// Ctrl+K O: the commit that last changed the line of the cursor.
export async function lineCommit(app, d) {
  if (!d.file || d.readOnly) return app.flash('! this window has no file in git');
  const { cy, rev } = d;
  let c = d.blame?.rev === rev ? d.blame.lines[cy] : null;
  if (!c) {
    const r = await blameOf(d);
    app.requestRender();
    if (distrusted(app, r.err, () => lineCommit(app, d))) return;
    if (!r.ok) return app.flash(`! ${why(r.err)}`);
    c = parseBlame(r.out)[cy];
  }
  if (!c || c.none) return app.flash('this line is not committed yet');
  await show(app, path.dirname(d.file), c.hash.replace('^', ''));
  if (!app.note?.error) app.flash(describe(c), 7000);
}
