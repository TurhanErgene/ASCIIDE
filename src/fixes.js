import path from 'node:path';
import { editsOf, applyEdits, docOf, prepare, putAll, serverFor } from './refs.js';
import { fileOf } from './lsp.js';
import { mapCursor } from './format.js';
import { sameFile } from './files.js';
import { Palette } from './palette.js';
import { rawAt } from './problems.js';
import { findNamed } from './symbols.js';

// Quick fixes: what the language server offers for the error under the
// cursor, and for Python the import that a name is missing, which pyright
// does not offer.

const MAX_ERRORS = 5; // of one line, to ask about

// Names people use from Python's own library, by module.
const PY_FROM = Object.fromEntries(Object.entries({
  pathlib: 'Path PurePath', datetime: 'datetime timedelta timezone', dataclasses: 'dataclass field asdict', enum: 'Enum IntEnum StrEnum Flag auto',
  collections: 'defaultdict Counter OrderedDict deque namedtuple ChainMap', functools: 'partial lru_cache wraps reduce cached_property cache total_ordering',
  itertools: 'chain product permutations combinations islice groupby accumulate zip_longest', abc: 'ABC abstractmethod',
  typing: 'Any Optional Union List Dict Tuple Set Callable Iterable Iterator Sequence Mapping Literal TypeVar Generic Protocol NamedTuple TypedDict cast TYPE_CHECKING overload Annotated ClassVar Final Self',
  contextlib: 'contextmanager suppress', decimal: 'Decimal', fractions: 'Fraction', io: 'StringIO BytesIO', pprint: 'pprint', textwrap: 'dedent',
  concurrent: '', 'concurrent.futures': 'ThreadPoolExecutor ProcessPoolExecutor as_completed', 'unittest.mock': 'Mock MagicMock patch', argparse: 'ArgumentParser', uuid: 'uuid4 UUID',
}).flatMap(([mod, names]) => names.split(' ').filter(Boolean).map((n) => [n, mod])));
const PY_MODULES = new Set(`abc argparse array ast asyncio base64 bisect calendar collections configparser contextlib copy csv ctypes dataclasses datetime
  decimal difflib dis email enum fnmatch fractions functools gc getpass glob gzip hashlib heapq hmac html http importlib inspect io ipaddress itertools json
  logging math mimetypes multiprocessing operator os pathlib pickle platform pprint queue random re sched secrets select shlex shutil signal smtplib socket
  sqlite3 ssl statistics string struct subprocess sys tarfile tempfile textwrap threading time timeit tkinter tokenize traceback types typing unicodedata
  unittest urllib uuid warnings weakref webbrowser xml zipfile zlib`.split(/\s+/));

const missing = (msg) => {
  const m = /undefined name ['"`]([\p{L}\p{N}_]+)|["'`]([\p{L}\p{N}_]+)["'`] is not defined/u.exec(msg || '');
  return m && (m[1] || m[2]);
};

// The line where a new import goes: after the last one at the top of the
// file, or else after its comments and docstring.
export function importLine(lines) {
  let at = 0;
  let until = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (until) {
      if (l.includes(until)) {
        until = null;
        at = i + 1;
      }
      continue;
    }
    if (/^(from|import)\s/.test(l)) {
      at = i + 1;
      if (/\([^)]*$/.test(l)) until = ')';
      else if (/\\\s*$/.test(l)) at++;
      continue;
    }
    const doc = /^[rRuU]?("""|''')/.exec(l);
    if (doc && !at) {
      if (l.split(doc[1]).length < 3) until = doc[1];
      else at = i + 1;
      continue;
    }
    if (l.startsWith('#!') || (i < 2 && /^#.*coding[:=]/.test(l))) at = i + 1;
    else if (l.trim() && !/^\s*#/.test(l) && !/^\s/.test(l) && !/^(try|if|else|except)\b/.test(l)) break;
  }
  return Math.min(at, lines.length);
}

// "pkg/tools/a.py" -> "pkg.tools.a", or null when Python cannot import it.
export function moduleOf(rel) {
  const parts = rel.replace(/\\/g, '/').replace(/\.pyi?$/, '').replace(/^src\//, '').split('/');
  if (parts[parts.length - 1] === '__init__') parts.pop();
  return parts.length && parts.every((p) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(p)) ? parts.join('.') : null;
}

async function importsFor(app, d, name) {
  const out = [];
  if (PY_MODULES.has(name)) out.push(`import ${name}`);
  if (PY_FROM[name]) out.push(`from ${PY_FROM[name]} import ${name}`);
  const { found, all } = await findNamed(app, name, 'py');
  if (!all) out.partial = true;
  for (const f of found) {
    const mod = !sameFile(f.file, d.file) && moduleOf(path.relative(app.cwd, f.file));
    if (mod && !out.includes(`from ${mod} import ${name}`)) out.push(`from ${mod} import ${name}`);
  }
  return Object.assign(out.slice(0, 12), { partial: out.partial });
}

export async function show(app, d) {
  if (d.readOnly || !d.file) return app.flash(d.readOnly ? '! this window is read-only' : '! save the file first, so its type is known');
  const s = serverFor(app, d);
  if (!s) return app.noServer(d, { cy: d.cy, cx: d.cx });
  const { cy, cx, rev } = d;
  const on = (g) => (g.range.start.line < cy || g.range.start.character <= cx) && (g.range.end.line > cy || cx <= g.range.end.character);
  const errors = rawAt(app, d, cy).sort((a, b) => on(b) - on(a) || (a.severity || 1) - (b.severity || 1)).slice(0, MAX_ERRORS);
  app.flash('looking for fixes ...', 30000);
  const sel = d.selRange();
  const here = { start: { line: sel?.a.cy ?? cy, character: sel?.a.cx ?? cx }, end: { line: sel?.b.cy ?? cy, character: sel?.b.cx ?? cx } };
  const asked = !s.can('codeActionProvider') ? [] : (errors.length ? errors : [null]).map((g) => s.actions(d, g?.range || here, g ? [g] : []).catch(() => []));
  const names = d.lang?.id === 'py' ? [...new Set(errors.map((g) => missing(g.message)).filter(Boolean))] : [];
  const [answers, imports] = await Promise.all([Promise.all(asked), Promise.all(names.map((n) => importsFor(app, d, n)))]);
  if (app.exiting) return;
  app.safe(() => {
    app.requestRender();
    if (app.curDoc() !== d || app.focus !== 'editor' || app.palette || app.textIn || app.prompt || app.searchOpen || d.rev !== rev || d.cy !== cy) return app.flash('');
    const seen = new Set();
    const actions = answers.flat().filter((a) => a?.title && !a.disabled && !seen.has(a.title) && seen.add(a.title));
    const rank = (a) => (a.isPreferred ? 0 : /^quickfix/.test(a.kind || '') ? 1 : 2);
    actions.sort((a, b) => rank(a) - rank(b));
    const items = [
      ...imports.flat().filter((t) => !seen.has(t)).map((t) => ({ label: `Add  ${t}`, run: () => addImport(app, d, t) })),
      ...actions.map((a) => ({ label: a.title, run: () => void perform(app, s, a) })),
    ];
    if (!items.length) return app.flash(imports.some((x) => x.partial) ? 'nothing found yet: the project is too large to look at all of it in one go, try again to go on' : errors.length ? 'no fix known for this' : 'no error here, and nothing to offer', 5000);
    app.flash('');
    app.palette = new Palette(items, { title: 'QUICK FIX', note: '', wide: true, foot: 'Enter does it   Ctrl+Z undoes it   Esc close' });
  });
}

function addImport(app, d, text) {
  const y = importLine(d.lines);
  const lines = d.lines.slice();
  // apart from the code below, unless something is there already
  const gap = lines[y]?.trim() && !/^(from|import)\s/.test(lines[y - 1] || '') ? [''] : [];
  lines.splice(y, 0, text, ...gap);
  setText(app, d, lines);
  app.flash(`added ${text}   Ctrl+Z undoes it`);
}

// New text for a window, as if typed: unsaved, and the cursor stays with its line.
function setText(app, d, lines) {
  const at = mapCursor(d.lines, d, lines);
  const row = d.cy - d.top;
  d.setText(lines.join('\n'));
  d.cy = at.cy;
  d.setX(at.cx);
  if (d.top) d.top = Math.max(0, at.cy - row); // from the top, an added import is in view
  app.comp = null;
  app.lspTouch(d);
}

async function perform(app, s, action) {
  try {
    let a = action;
    if (!a.edit && a.data !== undefined && typeof a.command !== 'string') a = { ...a, ...await s.request('codeAction/resolve', a) };
    if (app.exiting) return;
    let did = null;
    if (a.edit) did = change(app, s, a.edit, a.title);
    const cmd = typeof a.command === 'string' ? a : a.command;
    if (cmd) {
      // the server does it, and asks for the changes while it is at it
      s.onApply = (we) => {
        did = change(app, s, we, a.title);
        return true;
      };
      try {
        await s.request('workspace/executeCommand', { command: cmd.command, arguments: cmd.arguments }, false, 20000);
      } finally {
        s.onApply = null;
      }
    }
    app.flash(did || `${a.title}: nothing to change`);
  } catch (e) {
    app.flash(`! not done: ${e.message}`, 7000);
  }
  app.requestRender();
}

// Make a server's changes. Open windows change like typing does; other files
// are written, and the F1 menu can take that back. Returns what to say.
export function change(app, s, we, title) {
  const files = editsOf(we);
  if (!files) throw new Error('the language server wants to create or move files');
  for (const [uri, k] of s.docs) {
    const f = files.find((x) => sameFile(x.file, fileOf(uri)));
    const d = f && docOf(app, f.file);
    if (d && d.lines.join('\n') !== k.text) throw new Error('the text has changed; try again');
  }
  const changes = files.map((f) => prepare(app, f)).filter((c) => c.before !== c.after);
  if (!changes.length) return null;
  if (changes.every((c) => c.doc)) {
    for (const c of changes) setText(app, c.doc, c.after.split('\n'));
    return `${title}   Ctrl+Z undoes it${changes.length > 1 ? `, in each of ${changes.length} windows` : ''}`;
  }
  const { done, failed } = putAll(app, changes, 'before', 'after');
  app.renamed = done.length ? { changes: done, fix: title } : null;
  if (failed.length) throw new Error(`${failed.join(', ')}; ${done.length} other files are changed, F1 > Undo the last rename or replace`);
  return `${title}: ${done.length} files   F1 > Undo the last rename or replace`;
}

// The edits that come with a completion, such as the import it needs. They
// lie above the cursor, or are left out. Returns whether they were made.
export function alongside(app, d, edits) {
  if (!edits?.length || !edits.every((e) => e.range.end.line < d.cy)) return false;
  const lines = applyEdits(d.lines.join('\n'), edits).split('\n');
  const by = lines.length - d.lines.length;
  const { cy, cx, top } = d;
  d.lastKind = 'setText'; // one undo step with the word itself
  d.lastAt = Date.now();
  d.edit('setText');
  d.lines = lines;
  d.hlFrom = 0;
  d.cy = cy + by;
  d.setX(cx);
  if (top) d.top = Math.max(0, top + by);
  d.lastKind = '';
  return true;
}
