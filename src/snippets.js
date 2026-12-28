import path from 'node:path';
import { editorPrefs, visCol } from './editor.js';
import { Palette } from './palette.js';

// Snippets: a short word and Tab give a whole block. Tab goes to its next
// place to fill in, Shift+Tab back, Esc ends that. In a snippet "$1" or
// "${1:text}" is such a place, "$0" the last one, and a tab one indent.

const PY = {
  for: 'for ${1:item} in ${2:items}:\n\t$0',
  while: 'while ${1:condition}:\n\t$0',
  if: 'if ${1:condition}:\n\t$0',
  def: 'def ${1:name}($2):\n\t$0',
  class: 'class ${1:Name}:\n\tdef __init__(self$2):\n\t\t$0',
  try: 'try:\n\t$1\nexcept ${2:Exception} as e:\n\t$0',
  with: 'with ${1:open(path)} as ${2:f}:\n\t$0',
  main: 'def main():\n\t$0\n\n\nif __name__ == "__main__":\n\tmain()',
};
const BRACES = {
  while: 'while (${1:condition}) {\n\t$0\n}',
  if: 'if (${1:condition}) {\n\t$0\n}',
  switch: 'switch (${1:value}) {\n\tcase ${2:1}:\n\t\t$0\n\t\tbreak;\n\tdefault:\n}',
};
const JS = {
  ...BRACES,
  for: 'for (let ${1:i} = 0; $1 < ${2:n}; $1++) {\n\t$0\n}',
  forof: 'for (const ${1:item} of ${2:items}) {\n\t$0\n}',
  function: 'function ${1:name}($2) {\n\t$0\n}',
  class: 'class ${1:Name} {\n\tconstructor($2) {\n\t\t$0\n\t}\n}',
  try: 'try {\n\t$1\n} catch (${2:e}) {\n\t$0\n}',
  log: 'console.log($0);',
};
const C = {
  ...BRACES,
  for: 'for (int ${1:i} = 0; $1 < ${2:n}; $1++) {\n\t$0\n}',
  struct: 'struct ${1:name} {\n\t$0\n};',
  main: 'int main(void) {\n\t$0\n\treturn 0;\n}',
};
const SH = {
  for: 'for ${1:f} in ${2:*}; do\n\t$0\ndone',
  while: 'while ${1:true}; do\n\t$0\ndone',
  if: 'if [ ${1:condition} ]; then\n\t$0\nfi',
  case: 'case ${1:"$1"} in\n\t${2:*})\n\t\t$0\n\t\t;;\nesac'.replace('"$1"', '"\\$x"'),
};
const VERILOG = {
  module: 'module ${1:name} (\n\tinput wire clk,\n\t$2\n);\n\n$0\n\nendmodule',
  always: 'always @(posedge ${1:clk}) begin\n\t$0\nend',
  initial: 'initial begin\n\t$0\nend',
  if: 'if (${1:condition}) begin\n\t$0\nend',
  case: 'case (${1:value})\n\t${2:0}: $0\n\tdefault: ;\nendcase',
};
const GO = { for: 'for ${1:i} := 0; $1 < ${2:n}; $1++ {\n\t$0\n}', if: 'if ${1:condition} {\n\t$0\n}', func: 'func ${1:name}($2) $3{\n\t$0\n}' };
const RUST = { for: 'for ${1:x} in ${2:items} {\n\t$0\n}', if: 'if ${1:condition} {\n\t$0\n}', while: 'while ${1:condition} {\n\t$0\n}', fn: 'fn ${1:name}($2) {\n\t$0\n}' };

const BY_EXT = { c: C, h: C, cc: C, cpp: C, cxx: C, hpp: C, ino: C, java: { ...BRACES, for: C.for }, cs: { ...BRACES, for: C.for }, go: GO, rs: RUST };
const BY_LANG = { py: PY, js: JS, sh: SH, verilog: VERILOG };

const extOf = (d) => path.extname(d?.file || '').slice(1).toLowerCase();
const known = (d) => BY_EXT[extOf(d)] || BY_LANG[d.lang?.id] || {};
const own = (app, d) => {
  const all = app.cfg?.snippets || {};
  const pick = { ...all['*'], ...all[d.lang?.id], ...all[extOf(d)] };
  return Object.fromEntries(Object.entries(pick).map(([k, v]) => [k, Array.isArray(v) ? v.join('\n') : v]));
};

// A template as pieces: texts and places { n, text }. "\$" is a dollar sign.
export function parse(t) {
  const out = [];
  const add = (s) => (typeof out.at(-1) === 'string' ? (out[out.length - 1] += s) : out.push(s));
  for (const m of t.matchAll(/\\([$\\}])|\$\{(\d+)(?::((?:\\.|[^}\\])*))?\}|\$(\d+)|[^]/g)) {
    if (m[1]) add(m[1]);
    else if (m[2] ?? m[4]) out.push({ n: Number(m[2] ?? m[4]), text: (m[3] || '').replace(/\\([$\\}])/g, '$1') });
    else add(m[0]);
  }
  return out;
}

// The text for some values of the places, and where each place then is.
export function fill(pieces, values) {
  let text = '';
  const at = [];
  for (const p of pieces) {
    if (typeof p === 'string') text += p;
    else {
      at.push({ n: p.n, from: text.length, len: values[p.n].length });
      text += values[p.n];
    }
  }
  return { text, at };
}

const offsetOf = (d, cy, cx) => {
  let n = cx;
  for (let i = 0; i < cy; i++) n += d.lines[i].length + 1;
  return n;
};
const placeOf = (d, offset) => {
  let cy = 0;
  while (cy < d.lines.length - 1 && offset > d.lines[cy].length) offset -= d.lines[cy++].length + 1;
  return { cy, cx: Math.min(offset, d.lines[cy].length) };
};

function insert(app, d, template, start) {
  const unit = d.useTabs ? '\t' : ' '.repeat(editorPrefs.tabSize);
  const base = d.lines[d.cy].slice(0, start).match(/^[ \t]*/)[0];
  const pieces = parse(template.replace(/\r\n/g, '\n').replace(/\t/g, unit).replace(/\n(?=[^\n])/g, () => `\n${base}`));
  if (!pieces.some((p) => p.n === 0)) pieces.push({ n: 0, text: '' });
  const values = {};
  for (const p of pieces) if (typeof p !== 'string') values[p.n] ||= p.text;
  if (!d.edit('snippet')) return app.flash('! this window is read-only');
  const { text } = fill(pieces, values);
  const line = d.lines[d.cy];
  const from = offsetOf(d, d.cy, start);
  const rows = (line.slice(0, start) + text + line.slice(d.cx)).split('\n');
  d.lines.splice(d.cy, 1, ...rows);
  d.anchor = null;
  d.lastKind = '';
  const order = [...new Set(pieces.filter((p) => p.n > 0).map((p) => p.n))].sort((a, b) => a - b).concat(0);
  d.snippet = { pieces, values, order, i: -1, from, total: offsetOf(d, d.lines.length - 1, d.lines.at(-1).length) };
  go(d, 1);
  app.comp = null;
  app.lspTouch(d);
}

// To the next (1) or previous (-1) place. False when the text no longer is
// what the snippet knows, as after an edit somewhere else.
function go(d, dir) {
  const s = d.snippet;
  if (s.i >= 0) {
    // Every spot of the place was typed in alike, so its text follows from
    // how much longer the file is.
    const n = s.order[s.i];
    const spots = s.pieces.filter((p) => p.n === n).length;
    const total = offsetOf(d, d.lines.length - 1, d.lines.at(-1).length);
    const len = s.values[n].length + (total - s.total) / spots;
    const all = d.lines.join('\n');
    const first = fill(s.pieces, s.values).at.find((p) => p.n === n).from + s.from;
    const now = Number.isInteger(len) && len >= 0 ? { ...s.values, [n]: all.slice(first, first + len) } : null;
    if (!now || !all.startsWith(fill(s.pieces, now).text, s.from)) return (d.snippet = null), false;
    s.values = now;
    s.total = total;
  }
  s.i = Math.max(0, s.i + dir);
  const n = s.order[s.i];
  const spots = fill(s.pieces, s.values).at.filter((p) => p.n === n).map((p) => {
    const a = placeOf(d, s.from + p.from);
    const b = placeOf(d, s.from + p.from + p.len);
    return { anchor: p.len ? a : null, ...b, want: visCol(d.lines[b.cy], b.cx) };
  });
  d.extra = [];
  d.setCursors(spots, spots[0]);
  d.lastKind = '';
  if (n === 0) d.snippet = null; // the last place: Tab is Tab again
  return true;
}

// Tab in the editor. True when it was for a snippet.
export function tab(app, d, back) {
  if (d.snippet) {
    if (go(d, back ? -1 : 1)) return true;
  }
  if (back || d.readOnly || d.anchor || d.extra.length || app.comp?.moved) return false;
  const line = d.line();
  const before = line.slice(0, d.cx);
  if (/[\p{L}\p{N}_$]/u.test(line[d.cx] || '')) return false;
  const word = /[^\s]+$/.exec(before)?.[0];
  if (!word) return false;
  const mine = own(app, d);
  const tail = /[\p{L}\p{N}_$-]+$/u.exec(before)?.[0];
  const name = Object.hasOwn(mine, word) ? word : tail && Object.hasOwn(mine, tail) ? tail : null;
  if (name) return insert(app, d, mine[name], d.cx - name.length), true;
  // Asciide's own are for a word alone on its line: "for" in a text is only a word.
  if (word !== line.trim() || !Object.hasOwn(known(d), word)) return false;
  insert(app, d, known(d)[word], d.cx - word.length);
  return true;
}

// The ones that begin with the word being typed, for the list under it.
export function starting(app, d, start, prefix) {
  if (!prefix || d.snippet) return [];
  const mine = own(app, d);
  const all = d.line().trim() === prefix ? { ...known(d), ...mine } : mine;
  return Object.keys(all).filter((n) => n.startsWith(prefix)).sort((a, b) => a.length - b.length)
    .map((n) => ({ label: n, kind: 'snip', from: preview(all[n]), run: () => insert(app, d, all[n], start) }));
}

export function end(d) {
  const had = !!d.snippet;
  d.snippet = null;
  if (had) d.extra = [];
  return had;
}

const preview = (t) => fill(parse(t), new Proxy({}, { get: (_, n) => parse(t).find((p) => String(p.n) === n)?.text || '' })).text.split('\n')[0].slice(0, 44);

// All of them for this file, to pick one.
export function list(app, d) {
  const all = { ...known(d), ...own(app, d) };
  const items = Object.entries(all).map(([name, t]) => ({
    label: name,
    keys: preview(t),
    run: () => insert(app, d, t, d.cx),
  }));
  if (!items.length) return app.flash('no snippets for this kind of file: "snippets" in the settings adds some');
  app.palette = new Palette(items, { title: 'SNIPPETS', note: ' for this file', foot: 'or type the word and press Tab' });
}
