import { finder, findPrefs, replaceIn } from './match.js';
import { docOf, putAll, read } from './refs.js';

// Replacing text: in the open file one match after the other, or in all files
// from the list of the search.

const count = (n, what, many = `${what}s`) => `${n} ${n === 1 ? what : many}`;
const quote = (s) => `"${s.length > 30 ? `${s.slice(0, 29)}~` : s}"`;

// ------------------------------------------------------------ the open file

// Every match, in the order to go through them: from the cursor to the end,
// then from the top. In a selection of several lines, only those inside it.
export function matchesFrom(d, q, scope = null) {
  const all = finder(q);
  if (!all) return [];
  const at = d.selRange()?.a || { cy: d.cy, cx: d.cx };
  const before = (a, line, col) => a.cy < line || (a.cy === line && a.cx <= col);
  const [later, earlier] = [[], []];
  d.lines.forEach((l, line) => {
    if (scope && (line < scope.a.cy || line > scope.b.cy)) return;
    for (const { col, len } of all(l)) {
      if (scope && !(before(scope.a, line, col) && (line < scope.b.cy || col + len <= scope.b.cx))) continue;
      (scope || before(at, line, col) ? later : earlier).push({ line, col, len });
    }
  });
  return [...later, ...earlier];
}

export function replaceBar(app) {
  const d = app.curDoc();
  if (!d) return;
  if (d.readOnly) return app.flash('! this window is read-only');
  const r = d.selRange();
  const scope = r && r.a.cy !== r.b.cy ? r : null;
  const preset = r && !scope ? d.selText() : app.lastSearch;
  d.search = preset;
  app.askText({
    label: scope ? 'replace in the selection' : 'replace',
    value: preset,
    hint: 'Enter next  Alt+C exact case  Esc close',
    info: () => about(matchesFrom(d, d.search, scope).length),
    onChange: (q) => (d.search = q),
    onKey: caseKey,
    onSubmit: (q) => (q ? askWith(app, d, q, scope) : (d.search = '')),
    onCancel: () => (d.search = ''),
  });
}

export const about = (n) => `${count(n, 'match', 'matches')}${findPrefs.exact ? ', exact case' : ''}`;

export function caseKey(k) {
  if (!k.alt || k.ctrl || k.name !== 'c') return false;
  findPrefs.exact = !findPrefs.exact;
  return true;
}

// Second question: what to put there. Also reached with Tab in the find bar.
export function askWith(app, d, q, scope = null) {
  app.lastSearch = q;
  const list = matchesFrom(d, q, scope);
  if (d.readOnly || !list.length) {
    d.search = '';
    return app.flash(d.readOnly ? '! this window is read-only' : `! no match for "${q}"`);
  }
  d.search = q;
  app.askText({
    label: `replace ${quote(q)} with`,
    value: app.replaced?.q === q ? app.replaced.to : '',
    hint: 'Enter go on (asks before each)  Esc close',
    info: () => about(list.length),
    onSubmit: (to) => {
      app.replaced = { q, to };
      walk(app, d, list, to);
    },
    onCancel: () => (d.search = ''),
  });
}

function walk(app, d, list, to) {
  let i = 0;
  let done = 0;
  let rev = d.rev;
  const stop = (why = '') => {
    d.search = '';
    app.prompt = null;
    const left = list.length - done;
    app.lspTouch(d);
    app.flash(why || (done ? `replaced ${done}${left ? `, left ${left}` : ''}   Ctrl+Z undoes` : 'nothing replaced'));
    return true;
  };
  // Put the new text at some matches, as one step to undo.
  const put = (some) => {
    d.lastKind = '';
    d.extra = [];
    if (!d.edit('replace')) return;
    const rows = new Map();
    for (const m of some) rows.set(m.line, [...(rows.get(m.line) || []), m]);
    for (const [line, ms] of rows) d.lines[line] = replaceIn(d.lines[line], ms.sort((a, b) => a.col - b.col), to);
    d.lastKind = '';
    d.hlFrom = 0;
    done += some.length;
    rev = d.rev;
  };
  const show = () => {
    if (i >= list.length) return stop();
    const m = list[i];
    d.anchor = { cy: m.line, cx: m.col };
    d.cy = m.line;
    d.setX(m.col + m.len);
    d.centerNext = true;
    app.ask(`Replace with ${to ? quote(to) : 'nothing'}?  ${i + 1} of ${list.length}   y yes   n skip   a all the rest   Esc stop`, onKey);
    return false;
  };
  const onKey = (k) => {
    if (d.rev !== rev || !app.wins.includes(d)) return stop('! stopped: the file changed in the meantime');
    if (k.name === 'escape' || k.name === 'q') return stop();
    if (k.ctrl || k.alt) return false;
    const m = list[i];
    if (k.name === 'y') {
      put([m]);
      d.anchor = null;
      d.setX(m.col + to.length);
      for (const n of list.slice(i + 1)) if (n.line === m.line && n.col > m.col) n.col += to.length - m.len;
    } else if (k.name === 'a') {
      put(list.slice(i));
      d.anchor = null;
      d.setX(Math.min(m.col, d.line().length));
      return stop();
    } else if (k.name !== 'n') return false;
    i++;
    return show();
  };
  show();
}

// --------------------------------------------------------------- all files

// The rows of the search that are not left out, as one change per file.
// Throws when a file is not what the list shows.
export function changesOf(app, view) {
  const all = finder(view.query, view.regex);
  const byFile = new Map();
  for (const r of view.results) if (!view.out.has(r)) byFile.set(r.file, [...(byFile.get(r.file) || []), r]);
  return [...byFile].map(([file, rows]) => {
    const name = app.rel(file);
    const doc = docOf(app, file);
    if (doc?.readOnly) throw new Error(`${name} cannot be edited here`);
    const before = doc ? doc.lines.join('\n') : read(file, name);
    const lines = before.split('\n');
    for (const r of rows) {
      const cr = lines[r.line - 1]?.endsWith('\r') ? '\r' : '';
      const l = cr ? lines[r.line - 1].slice(0, -1) : lines[r.line - 1];
      if (l !== r.text) throw new Error(`${name} has changed, search again`);
      lines[r.line - 1] = replaceIn(l, all(l), view.to, view.regex, `${cr}\n`) + cr;
    }
    return { file, doc, before, after: lines.join('\n') };
  }).filter((c) => c.before !== c.after);
}

export function replaceAll(app) {
  const view = app.search;
  if (view.state !== 'done') return app.flash(view.state === 'searching' ? 'still searching ...' : '! nothing to replace');
  if (view.truncated) return app.flash('! too many matches to replace at once: search for something longer');
  const rows = view.results.filter((r) => !view.out.has(r));
  if (!rows.length) return app.flash('! nothing to replace');
  const n = rows.reduce((s, r) => s + r.n, 0);
  const files = new Set(rows.map((r) => r.file)).size;
  const missed = view.skipped ? `   (${count(view.skipped, 'file')} over 2 MB not searched)` : view.partial ? '   (not every file was searched)' : '';
  app.ask(`Replace ${count(n, 'match', 'matches')} in ${count(files, 'file')} with ${view.to ? quote(view.to) : 'nothing'}?   y yes   n no${missed}`, (k) => {
    if (k.name === 'y' && !k.ctrl && !k.alt) {
      apply(app, view, n);
      return true;
    }
    return k.name === 'n' || k.name === 'escape';
  });
}

function apply(app, view, n) {
  let changes;
  try {
    changes = changesOf(app, view);
  } catch (e) {
    return app.flash(`! nothing replaced: ${e.message}`, 8000);
  }
  if (!changes.length) return app.flash('nothing replaced: the new text is the same');
  const { done, failed } = putAll(app, changes, 'before', 'after');
  app.renamed = done.length ? { changes: done, word: view.query, to: view.to, replace: true } : null;
  app.refs = null; // the places have moved
  app.searchOpen = false;
  view.results = [];
  view.out.clear();
  const undo = 'F1 > Undo the last rename or replace';
  if (failed.length) return app.flash(`! NOT replaced in ${failed.join(', ')}; done in ${count(done.length, 'file')}   ${undo}`, 12000);
  const unsaved = done.filter((c) => docOf(app, c.file)?.dirty).length;
  app.flash(`replaced ${count(n, 'match', 'matches')} in ${count(done.length, 'file')}${unsaved ? `, ${unsaved} not saved yet` : ''}   ${undo}`, 8000);
}
