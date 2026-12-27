import fs from 'node:fs';
import { fileOf } from './lsp.js';
import { detectLang } from './highlight.js';
import { listFiles, sameFile } from './files.js';
import { Palette } from './palette.js';

// Jump to a function, class or the like by its name, in the open file or in
// the whole project. In the open file a language server's own list replaces
// the one from the rules below as soon as it answers. The project always goes
// by the rules: a server knows one language, and some only the open files.

const MAX_FILE = 2 * 1024 * 1024;
const MAX_LINE = 400; // longer ones are generated code, and slow to match
const MAX_SYMBOLS = 100000;
const SLICE_MS = 12;
const SHOW_MS = 200;

const NAME = '[\\p{L}_$][\\p{L}\\p{N}_$]*';
const re = (s, flags = 'u') => new RegExp(s.replaceAll('NAME', NAME), flags);
// Words that stand before a "(" without being a function's name.
const NOT_NAMES = new Set(`if else for foreach while until switch match catch return throw new delete typeof sizeof await yield do
  try with using lock synchronized function super assert defined case in not and or elif when unless echo print super
  static_assert alignof decltype void int char`.split(/\s+/));

// [rule, kind]: group 1 is the name. The first rule that fits a line counts.
// A kind of "" takes the word in the group "kind".
const JS = [
  [re('^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?function\\s*\\*?\\s*(NAME)'), 'fn'],
  [re('^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+(?!extends\\b)(NAME)'), 'class'],
  [re('^\\s*(?:export\\s+)?(?:declare\\s+)?interface\\s+(NAME)'), 'intf'],
  [re('^\\s*(?:export\\s+)?(?:declare\\s+)?type\\s+(NAME)\\s*(?:<.*>)?\\s*='), 'type'],
  [re('^\\s*(?:export\\s+)?(?:declare\\s+)?(?:const\\s+)?enum\\s+(NAME)'), 'enum'],
  [re('^\\s*(?:export\\s+)?(?:const|let|var)\\s+(NAME)\\s*(?::[^=]+)?=\\s*(?:async\\s+)?(?:function\\b|NAME\\s*=>|\\([^()]*(?:\\([^()]*\\)[^()]*)*\\)\\s*(?::[^=]+)?=>|\\($)'), 'fn'],
  [re('^(?:export\\s+)?(?:const|let|var)\\s+(NAME)\\s*(?::[^=]+)?='), 'const'],
  [re('^\\s*(?:module\\.)?(?:exports|NAME\\.prototype)\\.(NAME)\\s*=\\s*(?:async\\s+)?(?:function\\b|\\()'), 'fn'],
  [re('^\\s+(?:(?:static|async|get|set|public|private|protected|readonly|override|abstract)\\s+)*\\*?\\s*(#?NAME)\\s*(?:<[^>]*>)?\\((?!.*\\bfunction\\b).*\\)\\s*(?::.+)?\\{(?:.*\\})?,?\\s*$'), 'meth'],
  [re('^\\s+(?:(?:static|public|private|protected|readonly)\\s+)*(#?NAME)\\s*[=:]\\s*(?:async\\s+)?(?:function\\b|(?:\\([^()]*\\)|NAME)\\s*=>)'), 'meth'],
];
const RULES = {
  js: JS,
  py: [
    [re('^\\s*(?:async\\s+)?def\\s+(NAME)'), 'fn'],
    [re('^\\s*class\\s+(NAME)'), 'class'],
    [re('^([A-Z][A-Z\\d_]+)\\s*(?::[^=]+)?=(?!=)'), 'const'],
  ],
  // C, C++, C#, Java, Go, Rust, Swift, Kotlin, PHP ...
  c: [
    [re('^\\s*#\\s*define\\s+(NAME)'), 'macro'],
    [re('^\\s*func\\s+(?:\\([^)]*\\)\\s*)?(NAME)'), 'fn'], // Go, Swift
    [re('^\\s*(?:[\\w()]+\\s+)*(?:fn|fun|function)\\s+(?:<[^>]*>\\s*)?&?(?:NAME\\.)*(NAME)'), 'fn'],
    [re('^\\s*macro_rules!\\s*(NAME)'), 'macro'],
    [re('^\\s*type\\s+(?<name>NAME)\\s+(?<kind>struct|interface)\\b'), ''], // Go
    [re('^\\s*(?:(?:[\\w()]+|\\[\\[.*\\]\\]|template\\s*<.*>)\\s+)*(?<kind>class|struct|interface|enum|trait|union|namespace|record|protocol|object|mod)\\s+(?:class\\s+)?(NAME)[^;=(){]*(?:\\{.*)?$'), ''],
    [re('^\\s*impl\\b(?:<.*?>)?\\s+(?:.*\\bfor\\s+)?&?(NAME)'), 'impl'],
    [re('^\\s*(?:pub\\s+)?type\\s+(NAME)'), 'type'],
    [re('^\\s*typedef\\b.*?\\b(NAME)\\s*;'), 'type'],
    // int main(void) {   std::string Foo::bar() const   public void run() {
    [re('^(?!\\s*(?:return|else|throw|new|delete|case|goto|using|await|yield)\\b)\\s*(?:[\\w:<>,\\[\\]*&~@?.]+\\s+)*[*&]*(?:NAME::)*(~?NAME)\\s*\\((?:[^;"]*\\{.*|[^;={}"]*)$'), 'fn'],
  ],
  sh: [
    [/^\s*function\s+([\w:.-]+)/, 'fn'],
    [/^\s*([\w:.-]+)\s*\(\)/, 'fn'],
    [/^\s*proc\s+([\w:.-]+)/, 'fn'],
    [/^([A-Za-z][\w./-]*)\s*:(?![=:])/, 'rule'], // a Makefile's
  ],
  ps: [
    [/^\s*(?:function|filter)\s+(?:\w+:)?([\w-]+)/i, 'fn'],
    [/^\s*class\s+(\w+)/i, 'class'],
  ],
  rb: [
    [/^\s*def\s+(?:self\.)?([\p{L}_][\p{L}\p{N}_]*[?!=]?)/u, 'fn'],
    [/^\s*(?<kind>class|module)\s+(?:\w+::)*([\p{L}_][\p{L}\p{N}_]*)/u, ''],
  ],
  lua: [
    [/^\s*(?:local\s+)?function\s+(?:[\w.]+[.:])?(\w+)/, 'fn'],
    [/^\s*(?:local\s+)?(?:[\w.]+\.)?(\w+)\s*=\s*function\b/, 'fn'],
  ],
  sql: [[/^\s*create\s+(?:or\s+replace\s+)?(?:(?:temp|temporary|unique|materialized)\s+)*(?<kind>table|view|function|procedure|trigger|index|type)\s+(?:if\s+not\s+exists\s+)?["`[]?(?:\w+["`\]]?\.["`[]?)?(\w+)/i, '']],
  verilog: [
    [/^\s*(?:virtual\s+)?(?<kind>module|interface|package|class|program|primitive)\s+(?:automatic\s+|static\s+)?(\w+)/, ''],
    [/^\s*(?:(?:virtual|static|protected|local|extern|pure)\s+)*function\b[^;(]*?(\w+)\s*(?:[;(]|$)/, 'fn'],
    [/^\s*(?:(?:virtual|static|protected|local|extern|pure)\s+)*task\s+(?:automatic\s+|static\s+)?(?:\w+::)?(\w+)/, 'task'],
    [/^\s*`define\s+(\w+)/, 'macro'],
  ],
  md: [[/^#{1,6}\s+(.+?)\s*#*\s*$/, 'head']],
};
const SHORT = { interface: 'intf', namespace: 'ns', module: 'mod', package: 'pkg', function: 'fn', procedure: 'proc', protocol: 'intf', primitive: 'prim', program: 'prog', trigger: 'trig' };
// What the functions inside belong to.
const HOLDERS = new Set(['class', 'struct', 'intf', 'trait', 'impl', 'ns', 'mod', 'object', 'record', 'enum', 'union']);

export const hasRules = (lang) => !!RULES[lang?.id];

const IN_WORD = /[\p{L}\p{N}_$]/u;
// Where the name starts: after the kind, as in "class class_a", or before it.
function columnOf(l, m, name, named) {
  const after = named && !m.groups.name ? l.indexOf(named) + named.length : 0;
  // One pattern for each name would be simpler, and take most of the time.
  for (let i = l.indexOf(name, after); i >= 0; i = l.indexOf(name, i + 1)) if (!IN_WORD.test(l[i - 1] || '') && !IN_WORD.test(l[i + name.length] || '')) return i;
  return l.indexOf(name);
}

// The names defined in some lines: [{ name, kind, line, col, inside }] (0-based).
export function symbolsIn(lines, lang) {
  const rules = RULES[lang?.id];
  const out = [];
  if (!rules) return out;
  const holders = []; // open classes: { name, indent }
  let until = null; // the end of a comment or a text over several lines
  for (let line = 0; line < lines.length; line++) {
    const l = lines[line];
    if (until) {
      if (l.includes(until)) until = null;
      continue;
    }
    if (l.length > MAX_LINE || !l.trim()) continue;
    if (lang.md) {
      const f = /^\s*(```|~~~)/.exec(l);
      if (f) {
        until = f[1];
        continue;
      }
    } else {
      if (lang.line && l.trimStart().startsWith(lang.line)) continue;
      // Only where a line starts with it: "/*" may also be part of a text.
      const open = lang.block?.[0];
      if (open && l.trimStart().startsWith(open)) {
        if (!l.includes(lang.block[1], l.indexOf(open) + open.length)) until = lang.block[1];
        continue;
      }
    }
    const indent = l.length - l.trimStart().length;
    // Back at its indent, a class is over; "{" and "public:" still belong to it.
    if (!/^\s*(?:[^\p{L}}@_]|(?:public|private|protected)\s*:)/u.test(l)) while (holders.length && holders[holders.length - 1].indent >= indent) holders.pop();
    for (const [rule, given] of rules) {
      const m = rule.exec(l);
      if (!m) continue;
      const named = m.groups?.kind;
      const name = m.groups?.name ?? (named ? m[2] : m[1]);
      if (!name || NOT_NAMES.has(name)) continue;
      let kind = given || named.toLowerCase();
      kind = SHORT[kind] || kind;
      const inside = holders[holders.length - 1]?.name || '';
      if (kind === 'fn' && inside) kind = 'meth';
      out.push({ name, kind, line, col: columnOf(l, m, name, named), inside });
      if (HOLDERS.has(kind) && !/[};]\s*$/.test(l)) holders.push({ name, indent });
      break;
    }
    if (lang.id === 'py') {
      const q = /"""|'''/.exec(l)?.[0];
      if (q && l.split(q).length % 2 === 0) until = q;
    }
  }
  return out;
}

// LSP SymbolKind -> the same short words.
const KINDS = { 2: 'mod', 3: 'ns', 4: 'pkg', 5: 'class', 6: 'meth', 7: 'prop', 8: 'field', 9: 'ctor', 10: 'enum', 11: 'intf', 12: 'fn', 13: 'var', 14: 'const', 22: 'value', 23: 'struct', 24: 'event', 25: 'oper', 26: 'type' };
const CODE = new Set([6, 9, 12]); // what is declared inside these is local

// A documentSymbol answer (a tree, or the older flat list) in the same form.
export function fromServer(list) {
  const out = [];
  const add = (s, inside, local) => {
    const r = s.selectionRange || s.location?.range || s.range;
    if (!r) return;
    const isLocal = local && !CODE.has(s.kind) && s.kind !== 5;
    if (!isLocal) out.push({ name: s.name, kind: KINDS[s.kind] || '', line: r.start.line, col: r.start.character, inside: inside || s.containerName || '' });
    for (const c of s.children || []) add(c, s.name, local || CODE.has(s.kind));
  };
  for (const s of list || []) add(s, '', false);
  return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

const boost = (it, q) => {
  const n = it.name.toLowerCase();
  return n === q ? 80 : n.startsWith(q) ? 50 : n.includes(q) ? 25 : 0;
};
const row = (s, where, run) => ({ label: `${s.kind.padEnd(6)} ${s.name}`, name: s.name, match: s.inside ? `${s.inside}.${s.name}` : s.name, keys: where, s, run });
const from = (d) => (d?.file ? { file: d.file, cy: d.cy, cx: d.cx } : null);

function jump(app, s, loc) {
  app.jumpTo({ ...loc, line: s.line, col: s.col }, from(app.curDoc()));
  app.flash(`${s.name}   Shift+F12 goes back`);
}

// In the open file; Tab goes on to the whole project.
export function inFile(app, q = '') {
  const d = app.curDoc();
  if (!d) return inProject(app, q);
  const rows = (list) => list.map((s) => row(s, `${s.inside ? `${s.inside}  ` : ''}${s.line + 1}`, () => jump(app, s, { doc: d, file: d.file })));
  const items = rows(symbolsIn(d.lines, d.lang));
  const here = (list) => list.findLast((it) => it.s.line <= d.cy);
  const p = new Palette(items, {
    title: `GO TO IN ${d.title}`, note: ' names', wide: true, boost, current: here(items), q,
    foot: 'Enter go   Tab whole project   Esc close', empty: 'nothing here - Tab looks in the whole project', onTab: (t) => inProject(app, t),
  });
  app.palette = p;
  const text = d.lines.join('\n');
  app.lspFor(d)?.symbols(d).then((r) => {
    const list = rows(fromServer(r));
    if (app.palette !== p || !list.length || d.lines.join('\n') !== text) return;
    p.setItems(list, (a, b) => a.s.line === b.s.line && a.name === b.name);
    app.requestRender();
  }, () => {}); // it cannot, or stopped: the list stays as it is
}

const known = new Map(); // file -> { at, size, list }, to read only what changed

// The names in one file, as its window has it or from disk.
function namesOf(app, file, lang) {
  const w = app.wins.find((x) => x?.dirty && sameFile(x.file, file));
  if (w) return symbolsIn(w.lines, lang);
  try {
    const st = fs.statSync(file);
    const k = known.get(file);
    if (k && k.at === st.mtimeMs && k.size === st.size) return k.list;
    let list = [];
    if (st.size <= MAX_FILE) {
      const buf = fs.readFileSync(file);
      if (!buf.subarray(0, 8000).includes(0)) list = symbolsIn(buf.toString('utf8').split(/\r?\n/), lang);
    }
    known.set(file, { at: st.mtimeMs, size: st.size, list });
    return list;
  } catch {
    return [];
  }
}

// In every file, read in slices so that typing goes on meanwhile.
export function inProject(app, q = '') {
  const { files: all, partial } = listFiles(app.cwd, { limit: 50000, budgetMs: 1500 });
  const files = all.map((f) => [f, detectLang(f)]).filter(([, lang]) => hasRules(lang) && !lang.md);
  const back = app.curDoc() ? (t) => inFile(app, t) : null;
  const p = new Palette([], {
    title: 'GO TO IN THE PROJECT', wide: true, boost, q,
    foot: `Enter go   ${back ? 'Tab this file   ' : ''}Esc close`, empty: 'looking ...', onTab: back,
  });
  app.palette = p;
  const items = [];
  const room = Math.max(12, Math.floor(Math.min(130, app.scr.cols - 4) / 2));
  let i = 0;
  let shown = 0;
  const step = () => {
    if (app.palette !== p || app.exiting) return;
    const t0 = Date.now();
    while (i < files.length && items.length < MAX_SYMBOLS && Date.now() - t0 < SLICE_MS) {
      const [file, lang] = files[i++];
      const rel = app.rel(file);
      for (const s of namesOf(app, file, lang)) {
        const at = `${rel}:${s.line + 1}`;
        items.push(row(s, at.length > room ? `~${at.slice(1 - room)}` : at, () => jump(app, s, { file })));
      }
    }
    const more = i < files.length && items.length < MAX_SYMBOLS;
    if (!more || Date.now() - shown > SHOW_MS) {
      p.note = more ? ` names (${i}/${files.length} files)` : `${partial || i < files.length ? '+' : ''} names`;
      if (!more) p.empty = 'no match';
      p.setItems(items);
      app.requestRender();
      shown = Date.now();
    }
    if (more) setImmediate(() => app.safe(step));
  };
  step();
}
