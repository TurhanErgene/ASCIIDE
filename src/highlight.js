import path from 'node:path';
import { T } from './theme.js';

// Small line-based syntax highlighter. tokenize() returns a style per
// character plus the state carried to the next line (inside a block comment,
// inside a markdown code fence).

const words = (s) => new Set(s.split(/\s+/).filter(Boolean));

const JS_KW = words(`break case catch class const continue debugger default delete do else export extends finally for
  from function if import in instanceof let new of return static super switch this throw try typeof var void while with
  yield async await as interface type enum implements private protected public readonly declare namespace keyof get set`);
const C_KW = words(`auto break case char const continue default do double else enum extern float for goto if inline int
  long register return short signed sizeof static struct switch typedef union unsigned void volatile while class namespace
  template typename public private protected virtual override new delete this try catch throw using bool package import
  func go chan defer map range select type var fn let mut impl trait pub use mod match loop where crate self Self async
  await dyn ref move unsafe final abstract extends implements interface boolean byte instanceof synchronized throws val
  fun when object companion data sealed internal lateinit string echo function foreach as elseif endif require include`);
const PY_KW = words(`and as assert async await break class continue def del elif else except finally for from global if
  import in is lambda nonlocal not or pass raise return try while with yield match case self print`);
const SH_KW = words(`if then else elif fi for while until do done case esac function in return export local readonly
  exit set unset source alias select time sudo cd echo`);
const PS_KW = words(`function param if else elseif foreach for while do until switch return begin process end try catch
  finally throw break continue exit filter class using`);
const RB_KW = words(`def end if elsif else unless while until do class module return yield require require_relative
  begin rescue ensure case when then self super attr_accessor private puts lambda proc`);
const LUA_KW = words('and break do else elseif end for function goto if in local not or repeat return then until while');
const SQL_KW = words(`select from where insert into update delete create table drop alter join left right inner outer
  on and or not null is as order by group having limit offset values set distinct union all primary key foreign
  references index default exists case when then else end begin commit rollback`);
// Verilog (IEEE 1364-2005) plus the SystemVerilog (IEEE 1800) words people use most.
const VERILOG_KW = words(`always and assign automatic begin buf bufif0 bufif1 case casex casez cell cmos config deassign
  default defparam design disable edge else end endcase endconfig endfunction endgenerate endmodule endprimitive
  endspecify endtable endtask event for force forever fork function generate genvar highz0 highz1 if ifnone incdir
  include initial inout input instance integer join large liblist library localparam macromodule medium module nand
  negedge nmos nor noshowcancelled not notif0 notif1 or output parameter pmos posedge primitive pull0 pull1 pulldown
  pullup pulsestyle_onevent pulsestyle_ondetect rcmos real realtime reg release repeat rnmos rpmos rtran rtranif0
  rtranif1 scalared showcancelled signed small specify specparam strong0 strong1 supply0 supply1 table task time tran
  tranif0 tranif1 tri tri0 tri1 triand trior trireg unsigned use uwire vectored wait wand weak0 weak1 while wire wor
  xnor xor
  always_comb always_ff always_latch assert assume bit break byte chandle class clocking const constraint continue
  cover covergroup coverpoint do endclass endclocking endgroup endinterface endpackage endprogram endproperty
  endsequence enum export extends extern final foreach import inside int interface logic longint modport new null
  package packed priority program property rand randc return sequence shortint static string struct super this
  typedef union unique var virtual void`);
const CONSTS = words('true false null undefined NaN Infinity None True False nil TRUE FALSE NULL $true $false $null');

// Names of built-in types. Themes may give them their own colour (hlType).
const C_TYPES = words(`bool boolean byte char double float int long short signed string unsigned void
  int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t size_t ssize_t uintptr_t wchar_t
  i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 isize usize str int8 int16 int32 int64 uint uint8 uint16 uint32 uint64
  float32 float64 rune error decimal object dynamic`);
const PY_TYPES = words('int float complex str bytes bytearray bool list tuple dict set frozenset object type');
const TS_TYPES = words('string number boolean any unknown never void object symbol bigint null undefined');
const VERILOG_TYPES = words(`wire reg logic integer real realtime time genvar bit byte shortint int longint shortreal
  string tri tri0 tri1 wand wor supply0 supply1 signed unsigned`);

const LANGS = {
  js: { line: '//', block: ['/*', '*/'], quotes: '"\'`', multi: ['`'], kw: JS_KW, calls: true, ops: true, caps: true, annotations: TS_TYPES },
  c: { line: '//', block: ['/*', '*/'], quotes: '"\'`', kw: C_KW, calls: true, ops: true, caps: true, types: C_TYPES },
  py: { line: '#', quotes: '"\'', multi: ['"""', "'''"], kw: PY_KW, calls: true, ops: true, caps: true, types: PY_TYPES },
  sh: { line: '#', quotes: '"\'', kw: SH_KW },
  ps: { line: '#', block: ['<#', '#>'], quotes: '"\'', kw: PS_KW, ci: true },
  rb: { line: '#', quotes: '"\'', kw: RB_KW, calls: true, ops: true, caps: true },
  lua: { line: '--', block: ['--[[', ']]'], quotes: '"\'', kw: LUA_KW, calls: true, ops: true },
  sql: { line: '--', block: ['/*', '*/'], quotes: '"\'', kw: SQL_KW, ci: true },
  verilog: { line: '//', block: ['/*', '*/'], quotes: '"', kw: VERILOG_KW, hdl: true, ops: true, types: VERILOG_TYPES },
  conf: { line: '#', quotes: '"\'', kw: new Set(), key: /^(\s*(?:- +)?)([\w.-]+|"[^"]*")(?=\s*[:=](?:\s|$|[^:/]))/ },
  json: { line: '//', block: ['/*', '*/'], quotes: '"', kw: new Set(), json: true },
  css: { block: ['/*', '*/'], quotes: '"\'', kw: new Set(), key: /^(\s*)([\w-]+|[$@][\w-]+)(?=\s*:[^{]*$)/ },
  markup: { block: ['<!--', '-->'], quotes: '"\'', kw: new Set(), tags: true },
  md: { md: true },
  diff: { diff: true },
};
for (const [id, lang] of Object.entries(LANGS)) lang.id = id;
export const DIFF_LANG = LANGS.diff;

const BY_EXT = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js',
  c: 'c', h: 'c', cc: 'c', cpp: 'c', hpp: 'c', cs: 'c', java: 'c', go: 'c', rs: 'c', swift: 'c', kt: 'c', kts: 'c',
  scala: 'c', dart: 'c', php: 'c', zig: 'c',
  py: 'py', pyw: 'py', pyi: 'py',
  sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', ksh: 'sh',
  ps1: 'ps', psm1: 'ps', psd1: 'ps',
  rb: 'rb', lua: 'lua', sql: 'sql',
  yml: 'conf', yaml: 'conf', toml: 'conf', ini: 'conf', cfg: 'conf', conf: 'conf', env: 'conf', properties: 'conf',
  json: 'json', jsonc: 'json', json5: 'json',
  css: 'css', scss: 'css', less: 'css',
  html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', svelte: 'markup',
  v: 'verilog', vh: 'verilog', sv: 'verilog', svh: 'verilog', vg: 'verilog',
  pcf: 'conf', xdc: 'sh', sdc: 'sh', tcl: 'sh', lpf: 'conf', qsf: 'sh',
  md: 'md', markdown: 'md',
  diff: 'diff', patch: 'diff',
};
const BY_NAME = { makefile: 'sh', dockerfile: 'sh', '.bashrc': 'sh', '.zshrc': 'sh', '.profile': 'sh', '.gitignore': 'conf', '.env': 'conf' };

export function detectLang(file) {
  if (!file) return null;
  const base = path.basename(file).toLowerCase();
  const id = BY_NAME[base] || BY_EXT[path.extname(base).slice(1)] || (base.startsWith('dockerfile') ? 'sh' : null);
  return id ? LANGS[id] : null;
}

function tokenizeMd(line, inFence) {
  const st = new Array(line.length).fill('');
  const fill = (a, b, s) => st.fill(s, a, b);
  if (/^\s*(```|~~~)/.test(line)) {
    fill(0, line.length, T.hlString);
    return { st, state: !inFence };
  }
  if (inFence) {
    fill(0, line.length, T.hlString);
    return { st, state: true };
  }
  if (/^#{1,6}\s/.test(line)) fill(0, line.length, T.hlHeading);
  else {
    const m = line.match(/^(\s*)([-*+]|\d+\.)\s/);
    if (m) fill(m[1].length, m[1].length + m[2].length, T.hlKeyword);
    if (/^\s*>/.test(line)) fill(0, line.length, T.hlComment);
  }
  for (const re of [/`[^`]+`/g, /\[[^\]]*\]\([^)]*\)/g]) {
    for (const mm of line.matchAll(re)) fill(mm.index, mm.index + mm[0].length, re.source[0] === '`' ? T.hlString : T.hlConst);
  }
  return { st, state: false };
}

// Index of the closing delimiter q at or after `from`, skipping escapes.
function findClose(line, from, q) {
  for (let j = from; j < line.length; j++) {
    if (line[j] === '\\') j++;
    else if (line.startsWith(q, j)) return j;
  }
  return -1;
}

function tokenizeDiff(line) {
  const st =
    line.startsWith('+++') || line.startsWith('---') || /^(diff |index |new file|deleted file|similarity|rename )/.test(line) ? T.dim
    : line.startsWith('+') ? T.diffAdd
    : line.startsWith('-') ? T.diffDel
    : line.startsWith('@@') ? T.diffHunk
    : '';
  return { st: new Array(line.length).fill(st), state: false };
}

// A built-in type, a TypeScript type after ":" or "<", or a CapitalisedName.
function isType(lang, word, line, i) {
  if (lang.types?.has(word)) return line[i - 1] !== '.';
  if (lang.annotations?.has(word)) return /[:<|]\s*$/.test(line.slice(0, i));
  return !!lang.caps && /^[A-Z][A-Za-z\d]*[a-z]/.test(word) && !CONSTS.has(word);
}

export function tokenize(line, lang, state) {
  if (lang.md) return tokenizeMd(line, state);
  if (lang.diff) return tokenizeDiff(line);
  const st = new Array(line.length).fill('');
  const n = line.length;
  const fill = (a, b, s) => st.fill(s, a, Math.min(b, n));
  let i = 0;
  // state: true = inside a block comment, a string = inside that multi-line string
  if (typeof state === 'string') {
    const end = findClose(line, 0, state);
    if (end < 0) {
      fill(0, n, T.hlString);
      return { st, state };
    }
    fill(0, end + state.length, T.hlString);
    i = end + state.length;
  } else if (state) {
    const end = line.indexOf(lang.block[1]);
    if (end < 0) {
      fill(0, n, T.hlComment);
      return { st, state: true };
    }
    fill(0, end + lang.block[1].length, T.hlComment);
    i = end + lang.block[1].length;
  }
  if (lang.key && i === 0 && T.hlProperty) {
    const m = line.match(lang.key);
    if (m) {
      fill(m[1].length, m[0].length, T.hlProperty);
      i = m[0].length;
    }
  }
  while (i < n) {
    const c = line[i];
    if (lang.block && line.startsWith(lang.block[0], i)) {
      const end = line.indexOf(lang.block[1], i + lang.block[0].length);
      if (end < 0) {
        fill(i, n, T.hlComment);
        return { st, state: true };
      }
      fill(i, end + lang.block[1].length, T.hlComment);
      i = end + lang.block[1].length;
      continue;
    }
    if (lang.line && line.startsWith(lang.line, i) && (lang.line !== '#' || i === 0 || /\s/.test(line[i - 1]))) {
      fill(i, n, T.hlComment);
      break;
    }
    const multi = lang.multi?.find((q) => line.startsWith(q, i));
    if (multi) {
      const end = findClose(line, i + multi.length, multi);
      if (end < 0) {
        fill(i, n, T.hlString);
        return { st, state: multi };
      }
      fill(i, end + multi.length, T.hlString);
      i = end + multi.length;
      continue;
    }
    if (lang.quotes.includes(c)) {
      let j = i + 1;
      while (j < n && line[j] !== c) j += line[j] === '\\' ? 2 : 1;
      fill(i, j + 1, lang.json && T.hlProperty && /^\s*:/.test(line.slice(j + 1)) ? T.hlProperty : T.hlString);
      i = j + 1;
      continue;
    }
    if (lang.tags && c === '<') {
      const m = line.slice(i).match(/^<\/?[\w:-]+/);
      if (m) {
        fill(i, i + m[0].length, T.hlTag);
        i += m[0].length;
        continue;
      }
    }
    if (lang.tags && (c === '>' || (c === '/' && line[i + 1] === '>'))) {
      fill(i, i + (c === '/' ? 2 : 1), T.hlTag);
      i += c === '/' ? 2 : 1;
      continue;
    }
    if (lang.hdl && (c === "'" || /\d/.test(c)) && (i === 0 || !/[\w$]/.test(line[i - 1]))) {
      // sized / based literals: 4'b1010, 8'hFF, 'd10, 1'bz
      const m = line.slice(i).match(/^(\d[\d_]*\s*)?'[sS]?[bBoOdDhH]\s*[\da-fA-FxXzZ_?]+/);
      if (m) {
        fill(i, i + m[0].length, T.hlNumber);
        i += m[0].length;
        continue;
      }
    }
    if (lang.hdl && c === '`') {
      const m = line.slice(i).match(/^`\w+/); // `define, `timescale, `MACRO
      if (m) {
        fill(i, i + m[0].length, T.hlKeyword);
        i += m[0].length;
        continue;
      }
    }
    if (/\d/.test(c) && (i === 0 || !/[\w$]/.test(line[i - 1]))) {
      const m = line.slice(i).match(/^(0x[\da-f_]+|\d[\d_]*(\.\d+)?(e[+-]?\d+)?)/i);
      fill(i, i + m[0].length, T.hlNumber);
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_$@]/.test(c)) {
      const m = line.slice(i).match(/^[$@]?[\w$-]*\w|^[$@\w]/);
      let word = m[0];
      if (!lang.tags && !lang.ci && word.includes('-')) word = word.slice(0, word.indexOf('-')) || word;
      const key = lang.ci ? word.toLowerCase() : word;
      if (lang.hdl && word[0] === '$') fill(i, i + word.length, T.hlFunc); // $display, $finish
      else if (T.hlType && isType(lang, word, line, i)) fill(i, i + word.length, T.hlType);
      else if (lang.kw.has(key)) fill(i, i + word.length, T.hlKeyword);
      else if (CONSTS.has(word)) fill(i, i + word.length, T.hlConst);
      else if (T.hlNamed && lang.caps && /^[A-Z][A-Z\d]*_?[A-Z\d_]+$/.test(word)) fill(i, i + word.length, T.hlNamed);
      else if (T.hlProperty && lang.tags && line[i + word.length] === '=') fill(i, i + word.length, T.hlProperty);
      else if (lang.calls && /^\s*\(/.test(line.slice(i + word.length))) fill(i, i + word.length, T.hlFunc);
      i += word.length;
      continue;
    }
    if (lang.ops && T.hlOperator && '+-*/%=<>!&|^~?'.includes(c)) st[i] = T.hlOperator;
    i++;
  }
  return { st, state: false };
}
