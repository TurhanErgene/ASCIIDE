import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-assist-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { detectLang } = await import('../src/highlight.js');
const { LspClient, uriOf } = await import('../src/lsp.js');
const { importLine, moduleOf } = await import('../src/fixes.js');
const { callAt, fromAnswer, spansOf } = await import('../src/params.js');

// A language server for a made-up need: every "bad" is an error and every
// "meh" a warning; "bad" can become "good" in four ways.
const SERVER = `
import { frameReader } from ${JSON.stringify(new URL('../src/lsp.js', import.meta.url).href)};
const docs = new Map();
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); process.stdout.write('Content-Length: ' + b.length + '\\r\\n\\r\\n'); process.stdout.write(b); };
const R = (line, a, b) => ({ start: { line, character: a }, end: { line, character: b } });
const check = (uri) => { const out = []; (docs.get(uri) || '').split('\\n').forEach((l, i) => { for (const m of l.matchAll(/bad|meh|(nope\\w*)/g)) out.push({ range: R(i, m.index, m.index + m[0].length), severity: m[0] === 'meh' ? 2 : 1, message: m[1] ? '"' + m[1] + '" is not defined' : m[0] + ' word' }); }); send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: out } }); };
let after = null;
process.stdin.on('data', frameReader((m) => {
  const p = m.params;
  const uri = p?.textDocument?.uri;
  if (m.method === 'initialize') send({ id: m.id, result: { capabilities: { codeActionProvider: true, signatureHelpProvider: {} } } });
  if (m.method === 'textDocument/didOpen') { docs.set(uri, p.textDocument.text); check(uri); }
  if (m.method === 'textDocument/didChange') { docs.set(uri, p.contentChanges[0].text); check(uri); }
  if (m.method === 'textDocument/didClose') { docs.delete(uri); check(uri); }
  if (m.method === 'textDocument/codeAction') {
    const g = p.context.diagnostics[0];
    if (!g || g.message !== 'bad word') return send({ id: m.id, result: [] });
    const edit = { changes: { [uri]: [{ range: g.range, newText: 'good' }] } };
    send({ id: m.id, result: [{ title: 'Off', disabled: { reason: 'x' }, edit }, { title: 'Later', kind: 'refactor', data: { edit } }, { title: 'By command', kind: 'quickfix', command: { title: 'c', command: 'fix', arguments: [edit] } }, { title: 'Directly', kind: 'quickfix', isPreferred: true, edit }, { title: 'New file', edit: { documentChanges: [{ kind: 'create', uri: uri + 'x' }] } }, { title: 'Both files', edit: { changes: { ...edit.changes, [uri.replace('a.py', 'c.py')]: [{ range: R(0, 0, 0), newText: '# good\\n' }] } } }] });
  }
  if (m.method === 'codeAction/resolve') send({ id: m.id, result: { ...p, edit: p.data.edit } });
  if (m.method === 'workspace/executeCommand') { after = m.id; send({ id: 900, method: 'workspace/applyEdit', params: { edit: p.arguments[0] } }); }
  if (m.id === 900 && !m.method) send({ id: after, result: m.result.applied });
  if (m.method === 'textDocument/signatureHelp') send({ id: m.id, result: { signatures: [{ label: '(one: int, two: str) -> None', parameters: [{ label: 'one: int' }, { label: 'two: str' }] }, { label: 'x' }], activeParameter: p.position.character > 8 ? 1 : 0 } });
}));
`;

function world(files, { server = true } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-assist-')));
  for (const [n, t] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true });
    fs.writeFileSync(path.join(dir, n), t);
  }
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.lsps.set('js', null);
  let c = null;
  if (server) {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-fakelsp-')), 'server.mjs');
    fs.writeFileSync(f, SERVER);
    c = new LspClient({ cmd: process.execPath, args: [f], root: dir, onDiagnostics: (p) => app.onDiagnostics(p, c), onExit: () => problemsForget(app, c) });
    c.name = 'fake';
    servers.push(c);
  }
  app.lsps.set('py', c);
  const parse = createInputParser((k) => app.onKey(k));
  const press = (...s) => s.forEach((x) => parse.feed(x));
  const until = async (f, what) => {
    for (const t0 = Date.now(); !f(); ) {
      if (Date.now() - t0 > 10000) throw new Error(`waited for ${what}; status: ${app.note?.text}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const open = (n) => app.openPath(path.join(dir, n));
  const at = () => [app.curDoc().title, app.curDoc().cy + 1, app.curDoc().cx];
  return { dir, app, c, press, until, open, at, text: () => app.curDoc().lines.join('\n'), labels: () => app.palette?.items.map((i) => i.label), say: () => app.note?.text || '', read: (n) => fs.readFileSync(path.join(dir, n), 'utf8'), end: () => c?.proc.kill() };
}
const { forget: problemsForget } = await import('../src/problems.js');
const servers = [];
test.after(() => servers.forEach((c) => c.proc.kill())); // also after a failure
const F8 = '\x1b[19~';
const SF8 = '\x1b[19;2~';
const LIST = ['\x0b', 'x'];
const FIX = ['\x0b', '.'];

test('F8 goes through the errors of all files and round again', async () => {
  const w = world({ 'a.py': 'x\n  bad\nmeh\n', 'b.py': 'bad\n' });
  w.open('b.py');
  w.open('a.py');
  await w.until(() => w.app.problems.size === 2, 'both files');
  const seen = [F8, F8, F8, F8, SF8, SF8].map((k) => (w.press(k), w.at()));
  assert.deepEqual(seen, [['a.py', 2, 2], ['a.py', 3, 0], ['b.py', 1, 0], ['a.py', 2, 2], ['b.py', 1, 0], ['a.py', 3, 0]]);
  assert.match(w.say(), /^warn 2 of 3: meh word/);
  w.end();
});

test('the list: filter, go there, and it follows what the server says', async () => {
  const w = world({ 'a.py': 'x\n  bad\nmeh\n', 'b.py': 'bad\n' });
  w.open('a.py');
  w.open('b.py');
  await w.until(() => w.app.problems.size === 2, 'both files');
  w.press(...LIST);
  assert.deepEqual(w.labels(), ['error  bad word', 'warn   meh word', 'error  bad word']);
  assert.equal(w.app.palette.sel, 2, 'starts at this file');
  assert.match(w.app.palette.note, /2 errors, 1 warning/);
  w.press(...'meh', '\r');
  assert.deepEqual(w.at(), ['a.py', 3, 0]);
  w.press('\x1b[24;2~');
  assert.equal(w.at()[0], 'b.py', 'Shift+F12 goes back');
  w.press(...LIST);
  w.app.curDoc().setText('fine\n');
  w.app.lspFor(w.app.curDoc());
  await w.until(() => w.labels().length === 2, 'one less');
  w.app.palette = null;
  w.app.curDoc().dirty = false;
  w.press('\x17'); // the window closes: a.py is left
  w.app.selectWindow(0);
  w.app.closeWindow();
  await w.until(() => !w.app.problems.size, 'none');
  w.press(...LIST);
  assert.equal(w.app.palette, null);
  assert.match(w.say(), /no errors or warnings/);
  w.end();
});

test('errors are there in a window opened later, and go when the server stops', async () => {
  const w = world({ 'a.py': 'bad\n' });
  w.app.onDiagnostics({ uri: uriOf(path.join(w.dir, 'a.py')), diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, message: 'early' }] }, w.c);
  w.app.lspFor = () => null;
  w.open('a.py');
  assert.equal(w.app.curDoc().diags.get(0).msg, 'early');
  w.end();
  await w.until(() => !w.app.problems.size, 'the server to stop');
  assert.equal(w.app.curDoc().diags.size, 0);
});

const fixed = async (pick, files = { 'a.py': 'x = 1\nif bad:\n' }) => {
  const w = world(files);
  w.open('a.py');
  await w.until(() => w.app.problems.size, 'the error');
  w.press(F8, ...FIX);
  await w.until(() => w.app.palette, 'the fixes');
  const labels = w.labels();
  w.press(...pick, '\r');
  return { w, labels };
};

test('a fix with its edit, one looked up later, and one by command', async () => {
  for (const pick of ['directly', 'later', 'by com']) {
    const { w, labels } = await fixed(pick);
    assert.deepEqual(labels, ['Directly', 'By command', 'Later', 'New file', 'Both files']);
    await w.until(() => w.text() === 'x = 1\nif good:\n', pick);
    await w.until(() => /Ctrl\+Z undoes it/.test(w.say()), 'the message');
    assert.ok(w.app.curDoc().dirty && w.read('a.py').includes('bad'), 'not saved by itself');
    w.press('\x1a');
    assert.equal(w.text(), 'x = 1\nif bad:\n');
    w.end();
  }
});

test('a fix that makes files is refused; one in a closed file can be undone', async () => {
  const one = await fixed('new file');
  await one.w.until(() => /not done: .*create or move/.test(one.w.say()), 'the refusal');
  assert.equal(one.w.text(), 'x = 1\nif bad:\n');
  one.w.end();
  const { w } = await fixed('both', { 'a.py': 'bad\n', 'c.py': 'c\n' });
  await w.until(() => w.read('c.py') === '# good\nc\n', 'the other file');
  assert.equal(w.text(), 'good\n');
  const { undo } = await import('../src/refs.js');
  undo(w.app);
  assert.equal(w.read('c.py'), 'c\n');
  assert.equal(w.text(), 'bad\n');
  assert.match(w.say(), /undone in 2 files: Both files/);
  w.end();
});

test('a server cannot change files on its own', async () => {
  const w = world({ 'a.py': 'bad\n' });
  w.open('a.py');
  await w.until(() => w.app.problems.size, 'the error');
  await w.c.request('workspace/executeCommand', { command: 'fix', arguments: [{ changes: { [uriOf(path.join(w.dir, 'a.py'))]: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, newText: 'evil' }] } }] });
  assert.equal(w.text(), 'bad\n');
  w.end();
});

test('Python: the import a name is missing, from the project and the library', async () => {
  const w = world({ 'a.py': '"""Doc."""\nimport os\n\nnope_this(1)\n', 'pkg/tools.py': 'def nope_this(n):\n    pass\nclass Z:\n    def nope_that(self): pass\n', 'bad-name.py': 'def nope_this(): pass\n' });
  w.open('a.py');
  await w.until(() => w.app.problems.size, 'the error');
  w.press(F8, ...FIX);
  await w.until(() => w.app.palette, 'the fix');
  assert.deepEqual(w.labels(), ['Add  from pkg.tools import nope_this']);
  w.press('\r');
  assert.equal(w.text(), '"""Doc."""\nimport os\nfrom pkg.tools import nope_this\n\nnope_this(1)\n');
  assert.deepEqual(w.at(), ['a.py', 5, 0], 'the cursor stays at the name');
  w.end();
});

test('where an import goes, and what a file is called in one', () => {
  const at = (t) => importLine(t.split('\n'));
  assert.equal(at('x = 1'), 0);
  assert.equal(at('#!/usr/bin/python\n# coding: utf-8\nx = 1'), 2);
  assert.equal(at('"""a\nb"""\nx = 1'), 2);
  assert.equal(at('"""a"""\nfrom a import (\n  b,\n)\nx = 1\nimport late'), 4);
  assert.equal(at('import a, \\\n  b\ntry:\n  import c\nexcept E:\n  c = 1\nimport d\n\ndef f():\n  import e'), 7);
  assert.equal(moduleOf('src/a/b.py'), 'a.b');
  assert.equal(moduleOf('a\\__init__.py'), 'a');
  assert.equal(moduleOf('my-a/b.py'), null);
});

test('the call around the cursor', () => {
  const py = detectLang('a.py');
  const js = detectLang('a.js');
  const call = (t, lang = js) => {
    const lines = t.split('\n');
    const c = callAt(lines, lines.length - 1, lines.at(-1).length, lang);
    return c && `${c.name}:${c.commas}`;
  };
  assert.equal(call('foo(1, "a, (b", '), 'foo:2');
  assert.equal(call('foo(bar(1, 2), '), 'foo:1');
  assert.equal(call('foo(bar(1, '), 'bar:1');
  assert.equal(call('a.b.foo([1, 2, '), 'foo:0');
  assert.equal(call('foo({ a: 1, '), 'foo:0');
  assert.equal(call('foo((a + b), (c'), 'foo:1');
  assert.equal(call('foo(1,\n  2,\n  '), 'foo:2');
  assert.equal(call('foo(() => {\n  x'), null);
  assert.equal(call('foo(1)'), null);
  assert.equal(call('if (a'), null);
  assert.equal(call('def foo(a, ', py), null);
  assert.equal(call('foo(1, # a (note\n 2', py), 'foo:1');
});

test('parameters: cut from a label, and from a server\'s answer', () => {
  const cut = (l) => spansOf(l).map(([a, b]) => l.slice(a, b));
  assert.deepEqual(cut('f(a, b = g(1, 2), { c, d }, m: Map<K, V>)'), ['a', 'b = g(1, 2)', '{ c, d }', 'm: Map<K, V>']);
  assert.deepEqual(cut('f(cb: (x) => void, y)'), ['cb: (x) => void', 'y']);
  assert.deepEqual(cut('f()'), []);
  const a = fromAnswer({ signatures: [{ label: '(a, b)', parameters: [{ label: 'a' }, { label: [4, 5] }], activeParameter: 1 }], activeParameter: 0 }, 'fun');
  assert.deepEqual([a.label, a.spans, a.active], ['fun(a, b)', [[4, 5], [7, 8]], 1]);
  assert.equal(fromAnswer({ signatures: [] }, 'x'), null);
});

const marked = (w) => w.app.sig && w.app.sig.label.slice(...(w.app.sig.spans[w.app.sig.active] || [0, 0]));
test('hints without a server: from the definition in an open file', async () => {
  const w = world({ 'a.js': 'function add(first, second = 2) {}\n\n' });
  w.open('a.js');
  w.app.curDoc().gotoLine(2);
  w.press(...'add(');
  assert.equal(w.app.sig.label, 'add(first, second = 2)');
  assert.equal(marked(w), 'first');
  w.press(...'1,');
  assert.equal(marked(w), 'second = 2');
  w.app.renderNow();
  w.press('\x1b');
  await w.until(() => !w.app.sig, 'Esc');
  assert.equal(w.text().split('\n')[1], 'add(1,)', 'Esc only closes the hint');
  w.press('\x0b', ' ');
  assert.equal(marked(w), 'second = 2');
  w.press('2', ')');
  w.app.sigTimer && clearTimeout(w.app.sigTimer);
});

test('hints from a server, gone after the last bracket', async () => {
  const w = world({ 'a.py': 'one\n' });
  w.open('a.py');
  w.app.curDoc().setText('\n');
  w.press(...'call(');
  await w.until(() => w.app.sig, 'the hint');
  assert.equal(w.app.sig.label, 'call(one: int, two: str) -> None');
  assert.deepEqual([marked(w), w.app.sig.more], ['one: int', 1]);
  w.press(...'123,');
  await w.until(() => marked(w) === 'two: str', 'the second one');
  w.press(')');
  await w.until(() => !w.app.sig, 'the end');
  w.end();
});

test('a completion brings its import along, in one undo step', async () => {
  const { Completion } = await import('../src/complete.js');
  const w = world({ 'a.js': 'one\n\nx = Pa\n' });
  w.open('a.js');
  const d = w.app.curDoc();
  d.gotoLine(3, 7);
  const c = new Completion(d, 2, 4, 'Pa');
  const top = { line: 0, character: 3 };
  c.setItems([{ label: 'Path', from: 'lib', edits: [{ range: { start: top, end: top }, newText: '\nimport Path' }] }, { label: 'Path', from: 'other' }]);
  assert.equal(c.items.length, 2);
  w.app.comp = c;
  w.press('\t');
  assert.equal(w.text(), 'one\nimport Path\n\nx = Path\n');
  assert.deepEqual(w.at(), ['a.js', 4, 8]);
  assert.match(w.say(), /imported from lib/);
  w.press('\x1a');
  assert.equal(w.text(), 'one\n\nx = Pa\n');
});

test('typing on before the server answers does not lose the hint', async () => {
  const w = world({ 'a.py': 'one\n' });
  w.open('a.py');
  w.app.curDoc().setText('\n');
  w.press(...'call(1234,');
  await w.until(() => marked(w) === 'two: str', 'the hint');
  w.end();
});
