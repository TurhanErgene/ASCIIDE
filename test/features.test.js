import test from 'node:test';
import assert from 'node:assert/strict';
import { LineInput } from '../src/lineinput.js';
import { fuzzyScore } from '../src/palette.js';
import { tokenize, detectLang } from '../src/highlight.js';
import { T } from '../src/theme.js';
import { Doc } from '../src/editor.js';

const k = (name, extra = {}) => ({ name, ctrl: false, alt: false, shift: false, ...extra });

test('line input edits, moves and submits', () => {
  const li = new LineInput('helo');
  li.handleKey(k('left'));
  assert.equal(li.handleKey(k('l', { ch: 'l' })), 'change');
  assert.equal(li.value, 'hello');
  assert.equal(li.handleKey(k('u', { ctrl: true })), 'change');
  assert.equal(li.value, '');
  assert.equal(li.handleKey(k('enter')), 'submit');
  assert.equal(li.handleKey(k('escape')), 'cancel');
});

test('fuzzy score prefers tight, word-start matches', () => {
  assert.equal(fuzzyScore('src/editor.js', 'xyz'), -1);
  assert.ok(fuzzyScore('src/editor.js', 'edit') > fuzzyScore('test/editor.test.js', 'edit'));
  assert.ok(fuzzyScore('src/app.js', 'app') > fuzzyScore('src/palette.js', 'app'));
});

test('highlighter colours JS keywords, strings, numbers, comments', () => {
  const js = detectLang('x.js');
  const line = 'const s = "hi"; // note';
  const { st } = tokenize(line, js, false);
  assert.equal(st[0], T.hlKeyword);
  assert.equal(st[line.indexOf('"')], T.hlString);
  assert.equal(st[line.indexOf('//')], T.hlComment);
  assert.equal(tokenize('x = 42', js, false).st[4], T.hlNumber);
});

test('block comments carry over to the next line', () => {
  const js = detectLang('x.ts');
  const a = tokenize('let a = 1; /* start', js, false);
  assert.equal(a.state, true);
  const b = tokenize('still comment */ let b', js, a.state);
  assert.equal(b.st[0], T.hlComment);
  assert.equal(b.st[b.st.length - 5], T.hlKeyword);
  assert.equal(b.state, false);
});

test('python, shell and markdown are recognised', () => {
  assert.equal(tokenize('def f(): # hi', detectLang('a.py'), false).st[0], T.hlKeyword);
  assert.equal(tokenize('echo $HOME # c', detectLang('run.sh'), false).st[11], T.hlComment);
  assert.equal(tokenize('# Title', detectLang('README.md'), false).st[0], T.hlHeading);
  assert.equal(detectLang('notes.unknownext'), null);
});

test('shift+arrows select, typing replaces the selection', () => {
  const d = new Doc({ text: 'hello world' });
  for (let i = 0; i < 5; i++) d.handleKey(k('right', { shift: true }), 20);
  assert.equal(d.selText(), 'hello');
  d.handleKey(k('H', { ch: 'H' }), 20);
  assert.equal(d.lines[0], 'H world');
  assert.equal(d.selRange(), null);
});

test('multi-line selection indents and outdents together', () => {
  const d = new Doc({ text: 'a\nb\nc' });
  d.handleKey(k('down', { shift: true }), 20);
  d.handleKey(k('down', { shift: true }), 20);
  d.handleKey(k('tab'), 20);
  assert.deepEqual(d.lines, ['    a', '    b', 'c']);
  d.handleKey(k('tab', { shift: true }), 20);
  assert.deepEqual(d.lines, ['a', 'b', 'c']);
});

test('cut a whole line without a selection, paste it back above', () => {
  const d = new Doc({ text: 'one\ntwo\nthree' });
  d.handleKey(k('down'), 20);
  const c = d.cut();
  assert.deepEqual(d.lines, ['one', 'three']);
  d.handleKey(k('down'), 20);
  d.pasteClip(c);
  assert.deepEqual(d.lines, ['one', 'two', 'three']);
});

test('find wraps around and goes backwards', () => {
  const d = new Doc({ text: 'foo\nbar foo\nbaz' });
  d.gotoLine(3);
  assert.ok(d.find('foo', 1));
  assert.deepEqual([d.anchor.cy, d.anchor.cx], [0, 0]);
  assert.ok(d.find('foo', 1));
  assert.deepEqual([d.anchor.cy, d.anchor.cx], [1, 4]);
  assert.ok(d.find('foo', -1));
  assert.deepEqual([d.anchor.cy, d.anchor.cx], [0, 0]);
  assert.equal(d.countMatches('FOO'), 0, 'capitals make it case-sensitive');
  assert.equal(d.countMatches('foo'), 2);
});

test('multi-line template strings and docstrings stay strings', () => {
  const js = detectLang('a.js');
  const a = tokenize('const k = `break case', js, false);
  assert.equal(a.state, '`');
  const b = tokenize('  return if` + x', js, a.state);
  assert.equal(b.st[2], T.hlString, 'keyword inside template is a string');
  assert.equal(b.state, false);
  const py = detectLang('a.py');
  const c = tokenize('    """Docstring with def', py, false);
  assert.equal(c.state, '"""');
  const d = tokenize('    and if """ return', py, c.state);
  assert.equal(d.st[4], T.hlString);
  assert.equal(d.st[d.st.length - 1], T.hlKeyword);
});

import { EventEmitter } from 'node:events';
import { cleanName, readMessages } from '../src/session.js';

test('session names are safe for sockets and pipes', () => {
  assert.equal(cleanName('My Project!'), 'My-Project');
  assert.equal(cleanName('../../etc'), 'etc');
  assert.equal(cleanName(''), 'main');
  assert.equal(cleanName('x'.repeat(80)).length, process.platform === 'darwin' ? 30 : 40);
});

test('session messages survive being split across packets', () => {
  const sock = new EventEmitter();
  sock.setEncoding = () => {};
  const got = [];
  readMessages(sock, (m) => got.push(m));
  const wire = JSON.stringify({ t: 'out', d: 'a\nb' }) + '\n' + JSON.stringify({ t: 'bye', reason: 'quit' }) + '\n';
  for (let i = 0; i < wire.length; i += 7) sock.emit('data', wire.slice(i, i + 7));
  assert.deepEqual(got, [{ t: 'out', d: 'a\nb' }, { t: 'bye', reason: 'quit' }]);
});

import { parseJsonc, normalize, TEMPLATE } from '../src/config.js';

test('settings files allow comments and trailing commas', () => {
  const v = parseJsonc('// top\n{\n  "a": "x // not a comment", /* b */\n  "list": [1, 2,],\n}\n');
  assert.deepEqual(v, { a: 'x // not a comment', list: [1, 2] });
  assert.throws(() => parseJsonc('{\n  "a": 1\n  "b": 2\n}'), /line 3/);
});

test('the settings template is valid and complete', () => {
  const { cfg, warnings } = normalize(parseJsonc(TEMPLATE));
  assert.deepEqual(warnings, []);
  assert.equal(cfg.keys.terminal, 't');
  assert.deepEqual(cfg.exclude, ['dist', 'build']);
});

test('bad settings are reported and ignored', () => {
  const { cfg, warnings } = normalize({ tabSize: 99, keys: { window: 't' }, colors: { accent: 'red', keyword: '#ff00aa' }, nope: 1 });
  assert.equal(cfg.tabSize, 4);
  assert.equal(cfg.keys.window, 'w', 'a letter already taken is refused');
  assert.equal(cfg.colors.keyword, '#ff00aa');
  assert.equal(warnings.length, 4);
});

import { makeMatcher, searchText } from '../src/search.js';

test('search matching: smart case and regex', () => {
  const out = [];
  searchText('Foo bar\r\nfoo\nnothing', makeMatcher('foo', false), out);
  assert.deepEqual(out.map((r) => [r.line, r.col, r.text]), [[1, 0, 'Foo bar'], [2, 0, 'foo']]);
  const exact = [];
  searchText('Foo bar\nfoo', makeMatcher('Foo', false), exact);
  assert.equal(exact.length, 1, 'a capital makes it case-sensitive');
  const re = [];
  searchText('a1\nb22\nc', makeMatcher('\\d+', true), re);
  assert.deepEqual(re.map((r) => [r.line, r.col, r.len]), [[1, 1, 1], [2, 1, 2]]);
  assert.throws(() => makeMatcher('(', true));
});

import { KeyTest } from '../src/keytest.js';
import { parseOne } from '../src/input.js';

test('key test sorts keys into arrived, changed and missing', () => {
  const t = new KeyTest();
  const feed = (s) => t.onKey(parseOne(s, true).key);
  feed('\x1bt'); // Alt+T as asked
  feed('\x1bw'); // Alt+W
  feed('\r'); // Alt+E never arrived
  for (let i = 3; i < 9; i++) feed('\x1b' + 'ofgpdq'[i - 3]);
  feed('\x14'); // Ctrl+Shift+T arrives as plain Ctrl+T
  feed('x'); // Ctrl+Shift+E arrives as something else
  assert.match(t.render(80, 24), /Press:  Ctrl\+Shift\+E[^]*arrived as X/, 'a wrong key does not move on');
  feed('\r'); // that is how it arrives
  const r = t.report();
  assert.match(r, /Reach Asciide \(8\): Alt\+T  Alt\+W  Alt\+O/);
  assert.match(r, /Never arrive \(1\)[^\n]*\n  Alt\+E/);
  assert.match(r, /Arrive without Shift \(1\)[^\n]*\n  Ctrl\+Shift\+T -> Ctrl\+T/);
  assert.match(r, /different key \(1\):\n  Ctrl\+Shift\+E -> X/);
  assert.match(t.render(80, 24), /Press:  Ctrl\+Shift\+O/);
  feed('q');
  assert.ok(t.done);

  const mac = new KeyTest();
  mac.onKey(parseOne('†', true).key);
  assert.match(mac.render(100, 24), /Press:  Alt\+T[^]*Option typed †[^]*Option/);
  mac.onKey(parseOne('é', true).key);
  assert.match(mac.render(100, 24), /Option typed É[^]*Ctrl\+K/, 'whatever the keyboard types');
  mac.onKey(parseOne('\x1bt', true).key);
  assert.match(mac.render(100, 24), /Press:  Alt\+W[^]*\[ok\] Alt\+T/);
});

import { sessionFor } from '../src/main.js';
import path from 'node:path';

test('each folder gets its own session, even when two folders share a name', async () => {
  const running = { app: { cwd: path.resolve('/work/a/app') }, 'app-2': { cwd: path.resolve('/work/b/app') } };
  const sessionInfo = async (n) => running[n] || null;
  const pick = (dir) => sessionFor(path.resolve(dir), { cleanName, sessionInfo });
  assert.equal(await pick('/work/a/app'), 'app', 'same folder: back to its session');
  assert.equal(await pick('/work/b/app'), 'app-2', 'the other app folder has its own');
  assert.equal(await pick('/work/c/app'), 'app-3', 'a third one gets a new number');
  assert.equal(await pick('/work/notes'), 'notes');
});

import { frameReader, languageId } from '../src/lsp.js';

test('language server messages are framed by Content-Length, even split or joined', () => {
  const got = [];
  const feed = frameReader((m) => got.push(m));
  const frame = (o) => { const b = Buffer.from(JSON.stringify(o)); return Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b]); };
  const both = Buffer.concat([frame({ id: 1, result: 'ä' }), frame({ method: 'x' })]);
  feed(both.subarray(0, 10));
  feed(both.subarray(10, 40));
  feed(both.subarray(40));
  assert.deepEqual(got, [{ id: 1, result: 'ä' }, { method: 'x' }]);
  assert.equal(languageId({ id: 'py' }, 'a.py'), 'python');
  assert.equal(languageId({ id: 'js' }, 'a.ts'), 'typescript');
});

import { detectLang as langFor } from '../src/highlight.js';
import { T as THEME } from '../src/theme.js';

test('Verilog highlighting: keywords, sized numbers, directives, system tasks', () => {
  const lang = langFor('top.v');
  assert.equal(lang.id, 'verilog');
  assert.equal(langFor('pkg.sv').id, 'verilog');
  const line = "`define W 8 always @(posedge clk) q <= 4'b10_1z; $display(\"x\"); // done";
  const { st } = tokenize(line, lang, false);
  const at = (s) => st[line.indexOf(s)];
  assert.equal(at('`define'), THEME.hlKeyword);
  assert.equal(at('always'), THEME.hlKeyword);
  assert.equal(at('posedge'), THEME.hlKeyword);
  assert.equal(at("4'b"), THEME.hlNumber);
  assert.equal(st[line.indexOf("4'b") + 6], THEME.hlNumber, 'the whole literal');
  assert.equal(at('$display'), THEME.hlFunc);
  assert.equal(at('"x"'), THEME.hlString);
  assert.equal(at('// done'), THEME.hlComment);
});

import { findDefinition, hoverText, locationOf } from '../src/lsp.js';
import { pathToFileURL } from 'node:url';

test('hover text: markdown fences and rules go, escapes are undone, lists are joined', () => {
  assert.equal(hoverText({ kind: 'markdown', value: '```python\ndef hi(name) -> None\n```\n---\nSays hi\\_there' }), 'def hi(name) -> None\nSays hi_there');
  assert.equal(hoverText(['plain', { language: 'js', value: 'let x' }]), 'plain\n\nlet x');
  assert.equal(hoverText(null), '');
});

test('definition answers: a Location, a list, or a LocationLink', () => {
  const uri = pathToFileURL(path.resolve('a.py')).href;
  const range = { start: { line: 3, character: 4 }, end: { line: 3, character: 9 } };
  assert.equal(locationOf({ uri, range }).line, 3);
  assert.equal(locationOf([{ uri, range }]).col, 4);
  assert.equal(locationOf([{ targetUri: uri, targetRange: range, targetSelectionRange: { start: { line: 3, character: 8 } } }]).col, 8);
  assert.equal(locationOf([]), null);
});

test('without a language server, definitions are found by their look', () => {
  const docs = [{ lines: ['x = hi(1)', 'def hi(name):'] }, { lines: ['const add = (a, b) => a + b', '  run() {', 'local function sum(t)'] }];
  assert.deepEqual([findDefinition('hi', docs).line, findDefinition('hi', docs).col], [1, 4]);
  assert.equal(findDefinition('add', docs).col, 6);
  assert.equal(findDefinition('run', docs).line, 1);
  assert.equal(findDefinition('sum', docs).col, 15);
  assert.equal(findDefinition('nothing', docs), null);
});
