import fs from 'node:fs';
import { fileKey, sameFile } from './files.js';
import { HOW_TO } from './lsp.js';
import { Palette, placed } from './palette.js';

// Every error and warning the language servers have reported, for all files:
// a list to pick from, and F8 to go from one to the next.
// app.problems: fileKey -> { file, list (as the server sent it), by }.

const WORDS = { 1: 'error', 2: 'warn', 3: 'info' }; // 4, a hint, is no problem

// What a server says about a file replaces what it said before.
export function report(app, file, list, by = null) {
  const key = fileKey(file);
  if (list.length) app.problems.set(key, { file, list, by });
  else app.problems.delete(key);
  for (const d of app.wins) if (sameFile(d?.file, file)) d.setDiagnostics(list);
  app.palette?.refresh?.();
}

// A server that stopped takes its errors along.
export function forget(app, by) {
  for (const p of [...app.problems.values()]) if (p.by === by) report(app, p.file, []);
}

// What the server said about the lines of a window where the cursor is.
export const rawAt = (app, d, line) => (app.problems.get(fileKey(d.file))?.list || []).filter((g) => g.range && g.range.start.line <= line && line <= g.range.end.line);

// All of them by file and place: [{ file, rel, line, col, sev, msg }].
export function all(app) {
  const out = [];
  for (const { file, list } of app.problems.values()) {
    if (!app.wins.some((d) => sameFile(d?.file, file)) && !fs.existsSync(file)) continue;
    const rel = app.rel(file);
    for (const g of list) {
      const sev = g.severity || 1;
      if (WORDS[sev]) out.push({ file, rel, line: g.range?.start?.line ?? 0, col: g.range?.start?.character ?? 0, sev, msg: String(g.message || '').replace(/\s+/g, ' ') });
    }
  }
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0) || a.line - b.line || a.col - b.col);
}

const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

function go(app, p, back) {
  const d = app.curDoc();
  app.jumpTo({ file: p.file, line: p.line, col: p.col }, back && d?.file ? { file: d.file, cy: d.cy, cx: d.cx } : null);
}

// Nothing to show: either all is well, or nobody looked.
function none(app) {
  const d = app.curDoc();
  if (d?.file && HOW_TO[d.lang?.id] && !app.lspFor(d)) return app.focus === 'editor' ? app.noServer(d, { cy: d.cy, cx: d.cx }) : app.flash('no errors known: this language has no language server here');
  app.flash('no errors or warnings in the files opened so far');
}

export function list(app) {
  const rows = () => all(app).map((p) => ({ label: `${WORDS[p.sev].padEnd(5)}  ${p.msg}`, keys: placed(app, `${p.rel}:${p.line + 1}`), match: `${WORDS[p.sev]} ${p.msg} ${p.rel}`, p, run: () => go(app, p, true) }));
  const items = rows();
  if (!items.length) return none(app);
  const d = app.curDoc();
  const mine = items.filter((it) => sameFile(it.p.file, d?.file));
  const note = () => {
    const l = all(app);
    const e = l.filter((p) => p.sev === 1).length;
    return ` shown   ${count(e, 'error')}, ${count(l.length - e, 'warning')}`;
  };
  const p = new Palette(items, {
    title: 'ERRORS AND WARNINGS', note: note(), wide: true, current: mine.findLast((it) => it.p.line <= d.cy) || mine[0],
    foot: 'Enter go   F8 next, without this list   Esc close', empty: 'none left',
  });
  p.refresh = () => {
    p.note = note();
    p.setItems(rows(), (a, b) => a.label === b.label && a.p.file === b.p.file);
  };
  app.palette = p;
}

// The next (1) or previous (-1) one after the cursor, round to the first.
export function step(app, dir) {
  const l = all(app);
  if (!l.length) return none(app);
  const d = app.curDoc();
  const rel = d?.file ? app.rel(d.file) : '';
  const side = (p) => (p.rel < rel ? -1 : p.rel > rel ? 1 : 0) || p.line - (d?.cy ?? 0) || p.col - (d?.cx ?? 0);
  const p = dir > 0 ? l.find((x) => side(x) > 0) || l[0] : l.findLast((x) => side(x) < 0) || l[l.length - 1];
  go(app, p, false);
  app.flash(`${WORDS[p.sev]} ${l.indexOf(p) + 1} of ${l.length}: ${p.msg}   Ctrl+K . looks for a fix`, 6000);
}
