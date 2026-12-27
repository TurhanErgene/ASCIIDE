import fs from 'node:fs';
import path from 'node:path';
import { fileOf } from './lsp.js';
import { listFiles, sameFile } from './files.js';
import { MAX_FILE, load, scan } from './scan.js';
import { Palette } from './palette.js';

// Every use of a name, and renaming it. A language server knows which uses
// mean the same thing; without one, the same word as text has to do.

const MAX_TEXT_USES = 2000;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (word) => new RegExp(`(?<![\\p{L}\\p{N}_$])${esc(word)}(?![\\p{L}\\p{N}_$])`, 'gu');
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
export const docOf = (app, file) => app.wins.find((d) => sameFile(d?.file, file)) || null;

// Uses of the word in some lines: [{ line, col, len }] (0-based).
export function usesIn(lines, word) {
  const out = [];
  lines.forEach((l, line) => {
    for (const m of l.matchAll(wordRe(word))) out.push({ line, col: m.index, len: word.length });
  });
  return out;
}

// Text with LSP edits applied; line ends stay as they are. Throws on edits
// that do not fit the text.
export function applyEdits(text, edits) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const at = (p) => {
    if (p.line === starts.length && p.character === 0) return text.length; // "to the end"
    const o = starts[p.line] + p.character;
    const next = starts[p.line + 1] ?? text.length + 1;
    if (!(o >= 0 && o < next)) throw new Error('the file has changed');
    return o;
  };
  const list = edits.map((e) => ({ a: at(e.range.start), b: at(e.range.end), s: e.newText })).sort((x, y) => x.a - y.a || x.b - y.b);
  let out = '';
  let pos = 0;
  for (const e of list) {
    if (e.a < pos) throw new Error('the edits overlap');
    out += text.slice(pos, e.a) + e.s;
    pos = e.b;
  }
  return out + text.slice(pos);
}

// Do the edits only turn `from` into `to`? Anything else means the server and
// we do not look at the same text.
export function onlyRenames(text, edits, from, to) {
  const lines = text.split(/\r?\n/);
  const words = (s) => s.match(/[\p{L}\p{N}_$]+|[^\s\p{L}\p{N}_$]/gu) || [];
  return edits.every(({ range: { start, end }, newText }) => {
    const old = start.line === end.line
      ? (lines[start.line] ?? '').slice(start.character, end.character)
      : [lines[start.line]?.slice(start.character), ...lines.slice(start.line + 1, end.line), (lines[end.line] ?? '').slice(0, end.character)].join('\n');
    if (old === from) return newText.includes(to);
    const [a, b] = [words(old), words(newText)];
    return a.length === b.length && a.length > 0 && a.every((w, i) => w === b[i] || (w === from && b[i] === to));
  });
}

// A WorkspaceEdit as [{ file, edits }]. Null when it does more than change text.
export function editsOf(we) {
  const by = new Map();
  const add = (uri, edits) => {
    const file = fileOf(uri);
    if (!file) return false;
    if (edits.length) by.set(file, [...(by.get(file) || []), ...edits]);
    return true;
  };
  if (we?.documentChanges) {
    for (const c of we.documentChanges) if (c.kind || !add(c.textDocument.uri, c.edits)) return null;
  } else for (const [uri, edits] of Object.entries(we?.changes || {})) if (!add(uri, edits)) return null;
  return [...by].map(([file, edits]) => ({ file, edits }));
}

// The server, knowing the text of every window and nothing of closed ones.
export function serverFor(app, d) {
  const s = app.lspFor(d);
  if (!s) return null;
  const open = app.wins.filter((w) => w?.file && !w.readOnly && w.lang?.id === d.lang.id);
  for (const w of open) app.lspFor(w);
  for (const uri of [...s.docs.keys()]) if (!open.some((w) => sameFile(w.file, fileOf(uri)))) s.close(uri);
  return s;
}

// Lines of a file, as its window has them or from disk; null for binary or huge ones.
function linesOf(app, file) {
  const d = docOf(app, file);
  if (d && !d.readOnly) return d.lines;
  try {
    if (fs.statSync(file).size > MAX_FILE) return null;
    const buf = fs.readFileSync(file);
    return buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8').split(/\r?\n/);
  } catch {
    return null;
  }
}

// The word as text, in every file. In slices, so keys still get through.
async function byText(app, d, word) {
  const list = [];
  const files = listFiles(app.cwd).files.slice();
  if (d.file && !files.some((f) => sameFile(f, d.file))) files.unshift(d.file);
  await scan(files, {
    alive: () => list.length < MAX_TEXT_USES && !app.exiting,
    get: (file) => {
      const w = docOf(app, file);
      return w && !w.readOnly ? { lines: w.lines } : load(file);
    },
    each: (file, { lines, text }) => {
      if (lines || text?.includes(word)) for (const u of usesIn(lines || text.split(/\r?\n/), word)) list.push({ file, ...u });
    },
  });
  return list;
}

// Nothing may pop up over something the user has gone on to do.
const free = (app, d) => app.curDoc() === d && app.focus === 'editor' && !app.palette && !app.textIn && !app.prompt && !app.searchOpen;

export async function find(app, d) {
  const word = d && app.wordAt(d);
  if (!word) return app.flash('! put the cursor on a word first');
  const [cy, cx] = [d.cy, d.cx];
  app.flash(`looking for uses of ${word} ...`, 30000);
  let list = null;
  let asText = false;
  const s = serverFor(app, d);
  if (s) {
    try {
      list = await s.references(d, cy, cx);
    } catch {
      /* the server cannot, or stopped: look for the text instead */
    }
  }
  if (!list?.length) {
    asText = true;
    list = await byText(app, d, word);
  }
  if (app.exiting) return;
  app.safe(() => {
    app.requestRender();
    if (!list.length) return app.flash(`! no use of ${word} found`);
    list.sort((a, b) => (sameFile(b.file, d.file) - sameFile(a.file, d.file)) || a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col);
    app.refs = { word, list, at: -1 };
    app.stepIn = 'refs';
    const files = new Set(list.map((l) => l.file)).size;
    const said = `${count(list.length, 'use')} of ${word} in ${count(files, 'file')}${asText ? ' (the same word as text)' : ''}`;
    if (!free(app, d)) return app.flash(`${said}   F4 goes to the first`);
    app.flash(said);
    const cache = new Map();
    const text = (l) => {
      if (!cache.has(l.file)) cache.set(l.file, linesOf(app, l.file) || []);
      return (cache.get(l.file)[l.line] || '').trim().replace(/\t/g, ' ');
    };
    const items = list.map((l, i) => ({ label: `${app.rel(l.file)}:${l.line + 1}  ${text(l)}`, run: () => goTo(app, i) }));
    const here = list.findIndex((l) => sameFile(l.file, d.file) && l.line === cy);
    app.palette = new Palette(items, { title: `USES OF ${word}`, note: asText ? ' as text' : ' uses', wide: true, current: items[here] });
  });
}

function goTo(app, i) {
  const { word, list } = app.refs;
  app.refs.at = i;
  const l = list[i];
  const d = app.curDoc();
  app.jumps.push(d?.file ? { file: d.file, cy: d.cy, cx: d.cx } : { file: l.file, cy: l.line, cx: l.col });
  if (app.jumps.length > 50) app.jumps.shift();
  app.openResult({ file: l.file, line: l.line + 1, col: l.col, len: l.len });
  app.flash(`use ${i + 1} of ${list.length} of ${word}   F4 next   Shift+F4 previous   Shift+F12 back`);
}

export function step(app, dir) {
  const n = app.refs?.list.length;
  if (!n) return app.flash('nothing to step through: Shift+Alt+F12 finds every use of a word');
  goTo(app, app.refs.at < 0 ? (dir > 0 ? 0 : n - 1) : (app.refs.at + dir + n) % n);
}

export function rename(app, d) {
  const word = d && app.wordAt(d);
  if (!word) return app.flash('! put the cursor on a word first');
  if (d.readOnly) return app.flash('! this window is read-only');
  const at = { cy: d.cy, cx: d.cx };
  app.askText({
    label: `rename ${word} to`,
    value: word,
    hint: 'shows the changes first   Enter go on   Esc cancel',
    onSubmit: (v) => {
      const to = v.trim();
      if (!to || to === word) return;
      if (/\s/.test(to)) return app.flash('! a name cannot have spaces');
      return plan(app, d, word, to, at);
    },
  });
}

async function plan(app, d, word, to, at) {
  const s = serverFor(app, d);
  let files;
  if (s) {
    app.flash(`asking ${s.name || 'the language server'} what to change ...`, 30000);
    try {
      files = editsOf(await s.rename(d, at.cy, at.cx, to));
    } catch (e) {
      app.flash(`! not renamed: ${e.message}`, 7000);
      return app.requestRender();
    }
    if (!files) app.flash('! not renamed: the language server wants to move files too');
    else if (!files.length) app.flash(`! ${word} cannot be renamed here`);
    if (!files?.length) return app.requestRender();
  } else {
    const range = (u) => ({ start: { line: u.line, character: u.col }, end: { line: u.line, character: u.col + u.len } });
    files = [{ file: d.file, doc: d, edits: usesIn(d.lines, word).map((u) => ({ range: range(u), newText: to })) }];
  }
  if (app.exiting) return;
  app.safe(() => {
    app.requestRender();
    let changes;
    try {
      changes = files.map((f) => prepare(app, f, word, to));
    } catch (e) {
      return app.flash(`! nothing renamed: ${e.message}`, 7000);
    }
    if (!free(app, d)) return app.flash('! nothing renamed: press F2 again to see the changes');
    app.flash('');
    const rows = changes.flatMap((c) => {
      const [was, now] = [c.before.split(/\r?\n/), c.after.split(/\r?\n/)];
      return now.flatMap((l, i) => (l === was[i] ? [] : [{ c, line: i, text: l.trim().replace(/\t/g, ' ') }]));
    });
    const where = s ? count(changes.length, 'file') : 'this file, as text';
    const items = [
      { label: `Change ${count(rows.length, 'line')} in ${where}: ${word} -> ${to}`, keys: 'Enter does it', run: () => apply(app, changes, word, to) },
      ...rows.map((r) => ({
        label: `${r.c.file ? app.rel(r.c.file) : r.c.doc.title}:${r.line + 1}  ${r.text}`,
        keys: 'only look',
        run: () => {
          app.jumpTo(r.c.doc ? { doc: r.c.doc, line: r.line, col: 0 } : { file: r.c.file, line: r.line, col: 0 }, { file: d.file, ...at });
          app.flash('nothing renamed');
        },
      })),
    ];
    app.palette = new Palette(items, { title: `RENAME ${word}`, note: ' shown, Esc cancels', wide: true, onCancel: () => app.flash('nothing renamed') });
  });
}

// What a file has now and would have after; throws when it must not be touched.
// With a word, the edits may do nothing but rename it.
export function prepare(app, { file, doc = docOf(app, file), edits }, word, to) {
  const name = file ? app.rel(file) : doc.title;
  if (file) {
    const rel = path.relative(app.cwd, file);
    if (!sameFile(file, app.curDoc()?.file) && (rel.startsWith('..') || path.isAbsolute(rel))) throw new Error(`${name} is outside this folder`);
  }
  if (doc?.readOnly) throw new Error(`${name} cannot be edited here`);
  const before = doc ? doc.lines.join('\n') : read(file, name);
  if (word && !onlyRenames(before, edits, word, to)) throw new Error(`${name} is not what the language server thinks it is; try again`);
  return { file, doc, before, after: applyEdits(before, edits) };
}

export function read(file, name) {
  const buf = fs.readFileSync(file);
  const text = buf.toString('utf8');
  if (!Buffer.from(text).equals(buf)) throw new Error(`${name} is not UTF-8 text`);
  return text;
}

// Write a text over a file's or window's old one. Windows that had no unsaved
// text are saved, the others stay unsaved.
function put(app, c, from, text) {
  const d = c.doc && app.wins.includes(c.doc) ? c.doc : c.file && docOf(app, c.file);
  if (!d) {
    const raw = read(c.file, app.rel(c.file));
    // it may have been edited in a window, where line ends are all the same
    const crlf = c.doc && raw.includes('\r\n');
    if ((crlf ? raw.replace(/\r\n/g, '\n') : raw) !== from) throw new Error('changed in the meantime');
    return fs.writeFileSync(c.file, crlf ? text.replace(/\n/g, '\r\n') : text);
  }
  const lf = (s) => s.replace(/\r\n/g, '\n');
  if (d.readOnly || d.lines.join('\n') !== lf(from)) throw new Error('changed in the meantime');
  const clean = !d.dirty && d.file;
  const top = d.top;
  d.setText(lf(text));
  d.top = top;
  if (clean) d.save();
}

export function putAll(app, changes, from, to) {
  const done = [];
  const failed = [];
  for (const c of changes) {
    try {
      put(app, c, c[from], c[to]);
      done.push(c);
    } catch (e) {
      failed.push(`${c.file ? app.rel(c.file) : c.doc.title} (${e.message})`);
    }
  }
  for (const s of app.lsps.values()) s?.changed(done.map((c) => c.file).filter(Boolean));
  for (const d of app.wins) if (d) app.lspTouch(d);
  app.explorer.marks.poll(true);
  app.markSecrets();
  return { done, failed };
}

function apply(app, changes, word, to) {
  const { done, failed } = putAll(app, changes, 'before', 'after');
  app.renamed = done.length ? { changes: done, word, to } : null; // `replace: true` when replace.js did it
  app.refs = null; // the places have moved
  if (failed.length) return app.flash(`! ${word} NOT renamed in ${failed.join(', ')}; done in ${count(done.length, 'file')}   F1 > Undo the last rename or replace`, 12000);
  const unsaved = done.filter((c) => c.doc?.dirty).length;
  app.flash(`renamed ${word} to ${to} in ${count(done.length, 'file')}${unsaved ? ', not all saved yet' : ''}   F1 > Undo the last rename or replace`, 7000);
}

export function undo(app) {
  const r = app.renamed;
  if (!r) return app.flash('no rename or replace in files to undo');
  const { done, failed } = putAll(app, r.changes, 'after', 'before');
  app.renamed = failed.length ? { ...r, changes: r.changes.filter((c) => !done.includes(c)) } : null;
  if (failed.length) return app.flash(`! not undone in ${failed.join(', ')}`, 12000);
  if (r.fix) return app.flash(`undone in ${count(done.length, 'file')}: ${r.fix}`);
  if (r.replace) return app.flash(`the replaced text is back in ${count(done.length, 'file')}`);
  app.flash(`${r.to} is ${r.word} again in ${count(done.length, 'file')}`);
}
