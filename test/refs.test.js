import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-refs-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { LspClient, fileOf, uriOf } = await import('../src/lsp.js');
const { applyEdits, editsOf, onlyRenames, usesIn } = await import('../src/refs.js');

// A language server that knows one thing: a whole word is a symbol. It reads
// files from disk unless they are open, and counts notifications.
const SERVER = `
import fs from 'node:fs';
import { frameReader, fileOf, uriOf } from ${JSON.stringify(new URL('../src/lsp.js', import.meta.url).href)};
import { usesIn } from ${JSON.stringify(new URL('../src/refs.js', import.meta.url).href)};
const docs = new Map();
const dir = process.argv[2];
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m })); process.stdout.write('Content-Length: ' + b.length + '\\r\\n\\r\\n'); process.stdout.write(b); };
const key = (u) => fileOf(u);
process.stdin.on('data', frameReader((m) => {
  const p = m.params;
  if (m.method === 'textDocument/didOpen') docs.set(key(p.textDocument.uri), p.textDocument.text);
  if (m.method === 'textDocument/didChange') docs.set(key(p.textDocument.uri), p.contentChanges[0].text);
  if (m.method === 'textDocument/didClose') docs.delete(key(p.textDocument.uri));
  if (m.method === 'initialize') send({ id: m.id, result: { capabilities: {} } });
  if (m.method === 'shutdown') send({ id: m.id, result: null });
  if (m.method === 'exit') process.exit(0);
  if (!/references|rename/.test(m.method)) return;
  const names = fs.readdirSync(dir).filter((n) => n.endsWith('.py'));
  const text = (f) => docs.get(f) ?? fs.readFileSync(f, 'utf8');
  const here = text(key(p.textDocument.uri)).split(/\\r?\\n/)[p.position.line];
  let a = p.position.character; while (/\\w/.test(here[a - 1] || '')) a--;
  const word = /^\\w+/.exec(here.slice(a))[0];
  if (p.newName && word === 'fixed') return send({ id: m.id, error: { code: 1, message: 'cannot rename fixed' } });
  const at = names.flatMap((n) => { const f = dir + (dir.includes('\\\\') ? '\\\\' : '/') + n; return usesIn(text(f).split(/\\r?\\n/), word).map((u) => ({ uri: uriOf(f), range: { start: { line: u.line, character: u.col }, end: { line: u.line, character: u.col + u.len } } })); });
  if (!p.newName) return send({ id: m.id, result: at });
  const by = {};
  for (const l of at) (by[l.uri] ||= []).push({ range: l.range, newText: p.newName });
  send({ id: m.id, result: { documentChanges: Object.entries(by).map(([uri, edits]) => ({ textDocument: { uri, version: null }, edits })) } });
}));
`;

function world(files, { server = true } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-refs-')));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  let c = null;
  if (server) {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-fakelsp-')), 'server.mjs');
    fs.writeFileSync(f, SERVER);
    c = new LspClient({ cmd: process.execPath, args: [f, dir], root: dir });
    c.name = 'fake';
  }
  app.lsps.set('py', c);
  const parse = createInputParser((k) => app.onKey(k));
  const press = (...s) => s.forEach((x) => parse.feed(x));
  const until = async (f, what) => {
    for (const t0 = Date.now(); !f(); ) {
      if (Date.now() - t0 > 20000) throw new Error(`waited for ${what}; status: ${app.note?.text}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const open = (n) => app.openPath(path.join(dir, n));
  const read = (n) => fs.readFileSync(path.join(dir, n), 'utf8');
  const say = () => app.note?.text || '';
  return { dir, app, press, until, open, read, say, end: () => c?.proc.kill() };
}
const F2 = '\x1bOQ';
const REFS = '\x1b[24;4~';
const clear = '\x15'; // Ctrl+U empties the input

test('whole words only, also beside $ and accents', () => {
  assert.deepEqual(usesIn(['ab ab_ $ab ab', 'éab ab.x'], 'ab').map((u) => [u.line, u.col]), [[0, 0], [0, 11], [1, 4]]);
  assert.equal(usesIn(['$x + $x1'], '$x').length, 1);
});

test('edits: line ends stay, order does not matter, bad ones are refused', () => {
  const r = (l, a, b) => ({ start: { line: l, character: a }, end: { line: l, character: b } });
  const text = 'a b\r\nb a\n';
  assert.equal(applyEdits(text, [{ range: r(1, 2, 3), newText: 'long' }, { range: r(0, 0, 1), newText: 'x' }]), 'x b\r\nb long\n');
  assert.throws(() => applyEdits(text, [{ range: r(0, 0, 9), newText: 'x' }]), /changed/);
  assert.throws(() => applyEdits(text, [{ range: r(0, 0, 2), newText: 'x' }, { range: r(0, 1, 3), newText: 'y' }]), /overlap/);
  assert.ok(onlyRenames(text, [{ range: r(0, 0, 1), newText: 'x' }], 'a', 'x'));
  assert.ok(onlyRenames(text, [{ range: r(0, 0, 1), newText: 'a: x' }], 'a', 'x'), '{ a } becomes { a: x }');
  assert.ok(!onlyRenames(text, [{ range: r(0, 2, 3), newText: 'x' }], 'a', 'x'), 'that is another word');
  const whole = { start: { line: 0, character: 0 }, end: { line: 2, character: 0 } };
  assert.ok(onlyRenames(text, [{ range: whole, newText: 'x b\nb a\n' }], 'a', 'x'), 'servers may send the whole file');
  assert.ok(!onlyRenames(text, [{ range: whole, newText: 'x b\n' }], 'a', 'x'));
  assert.equal(editsOf({ documentChanges: [{ kind: 'rename' }] }), null);
});

test('uses: listed from the server, F4 steps, Shift+F12 goes back', async () => {
  const w = world({ 'a.py': 'def go():\n    pass\n\ngo()\n', 'b.py': 'from a import go\ngo()\n', 'c.py': 'goes = 1\n' });
  w.open('a.py');
  w.press('\x1b[B', '\x1b[B', '\x1b[B', REFS);
  await w.until(() => w.app.palette, 'the list');
  assert.deepEqual(w.app.palette.all.map((i) => i.label), ['a.py:1  def go():', 'a.py:4  go()', 'b.py:1  from a import go', 'b.py:2  go()']);
  assert.equal(w.app.palette.sel, 1, 'starts on the use under the cursor');
  assert.match(w.say(), /4 uses of go in 2 files$/);
  w.press('\x1b[B', '\r');
  assert.equal(w.app.curDoc().title, 'b.py');
  assert.equal(w.app.curDoc().selText(), 'go');
  w.press('\x1bOS');
  assert.equal(w.app.curDoc().cy, 1);
  w.press('\x1bOS');
  assert.equal(w.app.curDoc().title, 'a.py', 'after the last comes the first');
  w.press('\x1b[24;2~', '\x1b[24;2~');
  assert.deepEqual([w.app.curDoc().title, w.app.curDoc().cy], ['b.py', 0]);
  w.end();
});

test('uses without a server: the same word as text', async () => {
  const w = world({ 'a.py': 'go()\n', 'notes.txt': 'let it go\ngoing\n' }, { server: false });
  w.open('a.py');
  w.press('\x0b', 'r');
  await w.until(() => w.app.palette, 'the list');
  assert.equal(w.app.palette.all.length, 2);
  assert.match(w.say(), /as text/);
});

test('rename: shows the changes, then changes open, unsaved and closed files, and undoes it', async () => {
  const w = world({ 'a.py': 'def go():\r\n    pass\r\n', 'b.py': 'from a import go\ngo()\n', 'c.py': 'from a import go\r\ngo(); go()\r\n' });
  w.open('b.py');
  w.press('\x1b[B', '\x1b[B', 'x = 1'); // unsaved text
  w.open('a.py');
  w.press('\x1b[C', '\x1b[C', '\x1b[C', '\x1b[C', F2);
  assert.equal(w.app.textIn.line.value, 'go');
  w.press(clear, 'run', '\r');
  await w.until(() => w.app.palette, 'the changes');
  assert.match(w.app.palette.all[0].label, /Change 5 lines in 3 files: go -> run/);
  assert.ok(w.app.palette.all.some((i) => i.label === 'c.py:2  run(); run()'));
  assert.equal(w.read('c.py').includes('run'), false, 'nothing changes before Enter');
  w.press('\r');
  assert.equal(w.read('a.py'), 'def run():\r\n    pass\r\n');
  assert.equal(w.read('c.py'), 'from a import run\r\nrun(); run()\r\n');
  assert.equal(w.read('b.py'), 'from a import go\ngo()\n', 'a window with unsaved text is not saved');
  const b = w.app.wins.find((d) => d.title === 'b.py');
  assert.deepEqual([b.lines.join('\n'), b.dirty], ['from a import run\nrun()\nx = 1', true]);
  assert.match(w.say(), /in 3 files, not all saved yet/);
  w.app.commands().find((c) => c.label === 'Edit: Undo the last rename or replace in files').run();
  assert.equal(w.read('a.py'), 'def go():\r\n    pass\r\n');
  assert.equal(w.read('c.py'), 'from a import go\r\ngo(); go()\r\n');
  assert.equal(b.lines[1], 'go()');
  w.end();
});

test('rename: Esc changes nothing, a refusal is said, text thrown away with its window is forgotten', async () => {
  const w = world({ 'a.py': 'go = 1\nfixed = 2\n', 'b.py': 'import a\na.go\n' });
  w.open('b.py');
  w.press('go go ', '\x17', 'd'); // typed, closed, discarded
  w.open('a.py');
  w.press(F2, clear, 'run', '\r');
  await w.until(() => w.app.palette, 'the changes');
  assert.match(w.app.palette.all[0].label, /2 lines in 2 files/, 'the discarded text does not count');
  w.press('\x1b');
  await w.until(() => !w.app.palette, 'the list to close');
  assert.equal(w.read('a.py') + w.read('b.py'), 'go = 1\nfixed = 2\nimport a\na.go\n');
  w.press('\x1b[B', F2, clear, 'free', '\r');
  await w.until(() => /cannot rename fixed/.test(w.say()), 'the refusal');
  assert.equal(w.app.palette, null);
  w.end();
});

test('rename: a file changed in between is left alone, and said', async () => {
  const w = world({ 'a.py': 'go = 1\n', 'b.py': 'import a\na.go\n' });
  w.open('a.py');
  w.press(F2, clear, 'run', '\r');
  await w.until(() => w.app.palette, 'the changes');
  fs.writeFileSync(path.join(w.dir, 'b.py'), 'other\n');
  w.press('\r');
  assert.equal(w.read('b.py'), 'other\n');
  assert.equal(w.read('a.py'), 'run = 1\n');
  assert.match(w.say(), /NOT renamed in b\.py/);
  w.end();
});

test('rename without a server: whole words of this file, one undo step', async () => {
  const w = world({ 'a.py': 'go = 1\ngoes = go\n' }, { server: false });
  w.open('a.py');
  w.press(F2, clear, 'run', '\r');
  await w.until(() => w.app.palette, 'the changes');
  assert.match(w.app.palette.all[0].label, /this file, as text/);
  w.press('\r');
  assert.equal(w.read('a.py'), 'run = 1\ngoes = run\n');
  w.press('\x1a');
  assert.equal(w.app.curDoc().lines[0], 'go = 1');
});

test('a file URI and a path are the same file', () => {
  const f = path.join(os.tmpdir(), 'a b.py');
  assert.equal(fileOf(uriOf(f)), f.replace(/^[a-z]:/, (d) => d.toUpperCase()));
  if (process.platform === 'win32') assert.equal(fileOf('file:///c%3A/x/y.py'), 'C:\\x\\y.py');
});
