import { editorPrefs } from './editor.js';

// A typed ( [ { or quote brings its closing one along. Typing that one then
// steps over it, Backspace between the two takes both, and Enter between
// brackets puts the closing one on a line of its own.

const CLOSE = { '(': ')', '[': ']', '{': '}' };
const WORD = /[\p{L}\p{N}_$]/u;

// Where the closing ones we wrote are, counted from the end of the file and of
// the line, so that typing before them does not move them.
const here = (d, ch) => (p) => p.ch === ch && p.up === d.lines.length - d.cy && p.end === d.line().length - d.cx;
const ours = (d, ch) => (d.pairs || []).find(here(d, ch));
const drop = (d, p) => (d.pairs = d.pairs.filter((x) => x !== p));

function quotes(d) {
  const q = d.lang?.quotes || '';
  return /\.rs$/i.test(d.file || '') ? q.replace("'", '') : q; // &'a in Rust
}

// Is a quote at the cursor the start of a text?
function opens(d, q) {
  const before = d.line().slice(0, d.cx);
  if (before.at(-1) === q || before.at(-1) === '\\') return false; // """ and \"
  if (WORD.test(before.at(-1) || '') && !(d.lang.id === 'py' && /(^|[^\p{L}\p{N}_$])[fbru]{1,2}$/iu.test(before))) return false; // don't
  let open = null; // the quote a text on this line is in
  for (let i = 0; i < before.length; i++) {
    if (before[i] === '\\') i++;
    else if (open) open = before[i] === open ? null : open;
    else if ('"\'`'.includes(before[i])) open = before[i];
  }
  return !open;
}

// One typed character at the cursor.
export function type(d, ch) {
  const next = d.line()[d.cx] || '';
  const mine = !d.selRange() && next === ch && ours(d, ch);
  if (mine && d.edit('type')) {
    drop(d, mine);
    return d.setX(d.cx + 1);
  }
  const close = editorPrefs.closeBrackets && !d.readOnly && !d.selRange() && (!next || /[\s)\]},;:]/.test(next) || ours(d, next))
    && (CLOSE[ch] || (quotes(d).includes(ch) && opens(d, ch) && ch));
  d.insertText(ch);
  if (!close) return;
  const l = d.line();
  d.lines[d.cy] = l.slice(0, d.cx) + close + l.slice(d.cx);
  (d.pairs ||= []).push({ ch: close, up: d.lines.length - d.cy, end: d.line().length - d.cx });
}

// Backspace right between the two. True when it took both.
export function backspace(d) {
  const l = d.line();
  const next = l[d.cx];
  const p = !d.selRange() && next && ours(d, next);
  if (!p || (CLOSE[l[d.cx - 1]] || l[d.cx - 1]) !== next || !d.edit('delete')) return false;
  drop(d, p);
  d.lines[d.cy] = l.slice(0, d.cx - 1) + l.slice(d.cx + 1);
  d.setX(d.cx - 1);
  return true;
}

// Enter right between two brackets. True when it made a line in there.
export function enter(d) {
  const l = d.line();
  const next = l[d.cx];
  const p = !d.selRange() && next && CLOSE[l[d.cx - 1]] === next && ours(d, next);
  if (!p || !d.edit('newline')) return false;
  const indent = l.match(/^[ \t]*/)[0];
  const inner = indent + (d.useTabs ? '\t' : ' '.repeat(editorPrefs.tabSize));
  d.lines.splice(d.cy, 1, l.slice(0, d.cx), inner, indent + l.slice(d.cx));
  d.cy++;
  d.setX(inner.length);
  drop(d, p);
  return true;
}

// Do one of several cursors' changes. What is written before the cursor keeps
// its place from the start, so its distance from the end has to follow.
export function keep(d, change) {
  const { cy, cx } = d;
  const rows = d.lines.length;
  const len = d.line().length;
  const list = (d.pairs || []).map((p) => ({ p, y: rows - p.up, x: d.lines[rows - p.up]?.length - p.end }));
  change();
  for (const { p, y, x } of list) {
    if (y > cy || (y === cy && x >= cx)) continue;
    p.up = d.lines.length - y;
    if (y === cy && d.lines[y] && d.lines[y].length !== len) p.end = d.lines[y].length - x;
  }
}
