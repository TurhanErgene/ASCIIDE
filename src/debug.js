import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeConn, PyConn } from './debug/conn.js';
import { fileKey } from './files.js';
import { Palette } from './palette.js';
import { truncate } from './width.js';

// The debugger: F9 sets a breakpoint, and with one set F5 runs the program so
// that it stops there. Python goes through our own debug/pydebug.py, Node
// through the inspector it has built in. A program that starts leaves a file in
// a private folder saying how to reach it (see debug/).
//
// app.breaks: fileKey -> { file, lines (a Set, from 0; shared with its Doc) }.

const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'debug');
const LOOK = 100; // ms between looks for a program that started

const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
// A folder can have a second name, such as RUNNER~1 or a link, and Node may go
// by that one: the names a program of this project can know the file by.
const namesOf = (app, root) => (file) => {
  const opened = app.breaks.get(fileKey(file))?.file || [...app.breaks.values()].find((b) => fileKey(real(b.file)) === fileKey(file))?.file;
  const rel = path.relative(root, file);
  const inside = !rel.startsWith('..') && !path.isAbsolute(rel);
  const all = [file, opened, inside && path.join(app.cwd, rel)].filter(Boolean);
  for (const f of [...all]) {
    try {
      all.push(fs.realpathSync(f));
    } catch {
      /* not there */
    }
  }
  return [...new Set(all)];
};
const say = (app, s) => app.names(s);
export const paused = (app) => app.dbg?.stop || null;

// ------------------------------------------------------------ breakpoints

// A window shows, and moves along, the breakpoints of its file.
export function attach(app, d) {
  const b = d.file && app.breaks.get(fileKey(d.file));
  if (!b || d.breaks === b.lines) return;
  d.breaks = b.lines;
  if (!d.folds.size) d.seen = null;
}

export function toggle(app, d) {
  if (!d.file) return app.flash('save the file first: breakpoints belong to a file');
  if (!/\.(pyw?|[cm]?[jt]s)$/i.test(d.file)) return app.flash('breakpoints work in Python and JavaScript files');
  const key = fileKey(d.file);
  if (!app.breaks.has(key)) app.breaks.set(key, { file: d.file, lines: d.breaks });
  attach(app, d);
  d.sync();
  const on = !d.breaks.delete(d.cy);
  if (on) d.breaks.add(d.cy);
  if (!d.breaks.size) app.breaks.delete(key);
  for (const c of app.dbg?.conns || []) c.breaks(points(app));
  if (!app.dbg) app.flash(on ? say(app, 'breakpoint: F5 runs to it') : 'breakpoint removed');
}

export function clear(app) {
  for (const b of app.breaks.values()) b.lines.clear();
  app.breaks.clear();
  for (const c of app.dbg?.conns || []) c.breaks({});
  app.flash('no breakpoints any more');
}

// All of them as the programs want them: { real path: [lines from 1] }.
function points(app) {
  for (const d of app.wins) d?.breaks.size && d.sync();
  const out = {};
  for (const { file, lines } of app.breaks.values()) if (lines.size) out[real(file)] = [...lines].map((n) => n + 1).sort((a, b) => a - b);
  return out;
}

// -------------------------------------------------------- start and end

const WORD = String.raw`"[^"]*"|'[^']*'|[^\s"'&|;<>]+`;
const PYTHON = new RegExp(String.raw`^((?:${WORD})(?:\s+-(?:3[\d.]*|[BEOPSqsuvx]+|[WX]\s*[^\s"'&|;<>]+))*)\s+((?:"[^"]*|'[^']*|[^\s"'&|;<>]+)\.pyw?["']?(?:\s.*)?)$`, 'i');

// The Python command line with our helper in front of the file, or null.
export function pyCommand(cmd, quote) {
  const m = PYTHON.exec(cmd.trim());
  const exe = m && new RegExp(`^(?:${WORD})`).exec(m[1])[0].replace(/["']/g, '').split(/[\\/]/).pop();
  if (!m || !/^(py|pythonw?[\d.]*)(\.exe)?$/i.test(exe)) return null;
  return `${m[1]} ${quote(path.join(HELPERS, 'pydebug.py'))} ${m[2]}`;
}

// Called as F5 starts something: { exec, env } to start it with, or null to
// start it as it is.
export function prepare(app, task, quote) {
  end(app);
  if (!Object.keys(points(app)).length) return null;
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(real(os.tmpdir()), 'asciide-debug-'));
  } catch (e) {
    app.flash(`! running without breakpoints: ${e.message}`);
    return null;
  }
  const dbg = { dir, root: real(app.cwd), conns: new Set(), met: false, stop: null };
  dbg.timer = setInterval(() => look(app, dbg), LOOK);
  dbg.timer.unref?.();
  app.dbg = dbg;
  const env = { ASCIIDE_DEBUG: dir, ASCIIDE_DEBUG_ROOT: dbg.root };
  const py = pyCommand(task.cmd, quote);
  if (py) return { exec: py, env };
  // in NODE_OPTIONS a backslash inside quotes is not itself
  const pre = path.join(HELPERS, 'nodedebug.cjs').replaceAll('\\', '/');
  env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --require "${pre}"`.trim();
  return { exec: task.cmd, env };
}

function look(app, dbg) {
  let names = [];
  try {
    names = fs.readdirSync(dbg.dir).filter((n) => /\.(py|node)$/.test(n));
  } catch {
    /* gone */
  }
  for (const n of names) {
    const p = path.join(dbg.dir, n);
    let text;
    try {
      text = fs.readFileSync(p, 'utf8');
      fs.unlinkSync(p);
    } catch {
      continue;
    }
    meet(app, dbg, n.endsWith('.py') ? PyConn : NodeConn, text);
  }
}

function meet(app, dbg, Conn, text) {
  dbg.met = true;
  const files = points(app);
  const mine = (f) => {
    const rel = path.relative(dbg.root, real(f));
    return Object.keys(files).some((x) => fileKey(x) === fileKey(real(f))) || (!rel.startsWith('..') && !path.isAbsolute(rel) && !/(^|[\\/])node_modules[\\/]/.test(rel));
  };
  const conn = new Conn(text, {
    paused: (m) => {
      if (app.dbg !== dbg) return;
      (dbg.queue ||= []).push({ ...m, conn });
      if (!dbg.stop) next(app, dbg);
    },
    resumed: () => gone(app, dbg, conn),
    ended: () => {
      dbg.conns.delete(conn);
      gone(app, dbg, conn);
    },
  }, mine, namesOf(app, dbg.root));
  dbg.conns.add(conn);
  if (Conn === PyConn) conn.breaks(files);
  Promise.resolve(conn.start(files)).catch((e) => app.dbg === dbg && app.flash(`! the debugger: ${e.message}`));
}

// With several programs, the next one that waits.
function next(app, dbg) {
  dbg.stop = dbg.queue?.shift() || null;
  if (dbg.stop) show(app, 0);
  app.requestRender();
}

function gone(app, dbg, conn) {
  dbg.queue = dbg.queue?.filter((s) => s.conn !== conn);
  if (app.dbg !== dbg || dbg.stop?.conn !== conn) return;
  unmark(app);
  next(app, dbg);
}

// The program ended or is about to. Says so when no breakpoint could work.
export function end(app) {
  const { dbg } = app;
  if (!dbg) return '';
  app.dbg = null;
  clearInterval(dbg.timer);
  for (const c of dbg.conns) c.close();
  unmark(app);
  try {
    fs.rmSync(dbg.dir, { recursive: true, force: true });
  } catch {
    /* the temp folder is cleared some day */
  }
  return dbg.met ? '' : 'breakpoints work in Python and Node programs only';
}

// -------------------------------------------------------------- paused

function unmark(app) {
  for (const d of app.wins) if (d) d.pausedAt = d.aside = null;
}

// Files as the app knows them: a program tells their real path.
function ours(app, file) {
  const rel = path.relative(app.dbg.root, real(file));
  return rel.startsWith('..') || path.isAbsolute(rel) ? file : path.join(app.cwd, rel);
}

function show(app, i) {
  const { stop } = app.dbg;
  const f = stop.frames[i];
  app.note = null; // the status bar has the keys
  stop.at = i;
  unmark(app);
  app.jumpTo({ file: ours(app, f.file), line: f.line - 1, col: 0 });
  const d = app.curDoc();
  if (!d?.file || fileKey(real(d.file)) !== fileKey(real(f.file))) return;
  const ln = Math.min(f.line, d.lines.length) - 1;
  d.setX(/^\s*/.exec(d.lines[ln])[0].length);
  d.pausedAt = ln;
  const error = i === 0 && stop.reason === 'exception' ? stop.text : '';
  d.aside = (n) => (n === ln ? error : '');
  // The values of the names on this line and the one before it.
  const near = new Set(`${d.lines[ln - 1] || ''} ${d.lines[ln]}`.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu));
  stop.conn.vars(i).then((vars) => {
    if (app.dbg?.stop !== stop || stop.at !== i) return;
    const text = vars.filter((v) => near.has(v.name)).map((v) => `${v.name} = ${truncate(v.value, 40)}`).join('   ');
    d.aside = (n) => (n === ln ? [error, text].filter(Boolean).join('   ') : '');
    app.requestRender();
  }, () => {});
}

export function go(app, how) {
  app.dbg.stop.conn.go(how);
}

// For the status bar; `key` marks a key.
export function status(app, key) {
  const s = app.dbg.stop;
  const keys = [['F5', 'go on'], ['F10', 'next line'], ['F11', 'into'], ['Shift+F11', 'out'], ['Ctrl+K V', 'values']];
  return `${s.reason === 'exception' ? 'stopped by an error' : 'paused'}  ${keys.map(([k, what]) => `${key(k)} ${what}`).join('  ')}`;
}

// Everything the program knows here, as a list; Enter looks inside a value.
export function values(app) {
  if (!paused(app)) return app.flash(say(app, 'no program is paused: F9 sets a breakpoint, F5 runs to it'));
  const { stop } = app.dbg;
  const bad = (e) => app.dbg?.stop === stop && (app.flash(`! ${e.message}`), app.requestRender());
  const here = () => app.dbg?.stop === stop;
  const list = (title, rows, back, more = []) => {
    if (!here()) return;
    const items = rows.map((v) => ({
      label: v.name ? `${v.name} = ${v.value}` : v.value,
      match: v.name,
      keys: v.ref === null ? '' : '>',
      run: () => {
        const again = () => list(title, rows, back, more);
        if (!here()) return;
        if (v.ref === null) return app.flash(`${v.name ? `${v.name} = ` : ''}${v.value}`, 15000);
        stop.conn.more(v.ref).then((r) => list(v.name || 'VALUE', r, again), bad);
      },
    }));
    app.palette = new Palette([...items, ...more], { title, note: ' values', wide: true, foot: back ? 'Enter looks inside   Esc back' : 'Enter looks inside', empty: 'nothing', onCancel: back });
    app.requestRender();
  };
  const more = [{ label: 'Work out another value ...', keys: '', run: () => ask(app, stop, (v) => list('VALUE', [v], () => values(app)), bad) }];
  stop.frames.forEach((f, i) => {
    if (i !== stop.at) more.push({ label: `${i < stop.at ? 'in' : 'called from'} ${f.name || 'the file itself'}`, keys: `${app.rel(ours(app, f.file))}:${f.line}`, run: () => here() && show(app, i) });
  });
  stop.conn.vars(stop.at).then((v) => list(stop.frames[stop.at].name || 'VALUES', v, null, more), bad);
}

function ask(app, stop, then, bad) {
  app.askText({
    label: 'value of',
    value: '',
    hint: 'such as  len(items)  or  user.name   Enter work out   Esc cancel',
    onSubmit: (t) => t.trim() && app.dbg?.stop === stop && stop.conn.evaluate(t.trim(), stop.at).then((v) => then({ ...v, name: t.trim() }), bad),
  });
}
