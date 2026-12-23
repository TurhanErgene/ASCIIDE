import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-replace-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { finder, findPrefs, replaceIn } = await import('../src/match.js');

function world(files, first = Object.keys(files)[0]) {
  findPrefs.exact = false;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-replace-'));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.openPath(path.join(dir, first));
  const parse = createInputParser((k) => app.onKey(k));
  const press = (...s) => s.forEach((x) => parse.feed(x));
  const settled = async () => {
    for (let i = 0; i < 400 && app.search.state !== 'done' && app.search.state !== 'error'; i++) await new Promise((r) => setTimeout(r, 10));
  };
  const read = (n) => fs.readFileSync(path.join(dir, n), 'utf8');
  const say = () => app.note?.text || '';
  const ask = () => app.prompt?.text || '';
  const undoAll = () => app.commands().find((c) => c.label === 'Edit: Undo the last rename or replace in files').run();
  // In all files, up to the list.
  const all = async (q, to) => {
    press('\x1bf', CLEAR, ...q);
    await settled();
    press('\t', CLEAR, ...to, ENTER);
    await settled();
  };
  return { app, dir, d: app.curDoc(), press, settled, read, say, ask, undoAll, all, text: () => app.curDoc().lines.join('\n') };
}
const [ENTER, TAB, CTRLR, CTRLF, CTRLZ, CLEAR, ALTC, DOWN] = ['\r', '\t', '\x12', '\x06', '\x1a', '\x15', '\x1bc', '\x1b[B'];

test('finding: smart case, exact case, regex, and letters that change length', () => {
  const cols = (l, ...a) => finder(...a)(l).map((h) => h.col);
  assert.deepEqual(cols('foo Foo FOO', 'foo', false, false), [0, 4, 8]);
  assert.deepEqual(cols('foo Foo FOO', 'Foo', false, false), [4]);
  assert.deepEqual(cols('foo Foo FOO', 'foo', false, true), [0]);
  assert.deepEqual(cols('İİ foo', 'foo', false, false), [3]);
  assert.deepEqual(cols('a.b axb', 'a.b', false, false), [0]);
  assert.deepEqual(cols('a.b axb', 'a.b', true, false), [0, 4]);
  assert.deepEqual(cols('AB', '\\S', true, false), [0, 1]);
  assert.deepEqual(cols('ABab', '\\Sb', true, false), [0, 2], 'the S in \\S is no capital');
  assert.deepEqual(cols('xaax', 'a*', true, false), [1]);
  assert.equal(finder(''), null);
});

test('new text: plain is taken as it is, a regex fills in its groups', () => {
  const re = (l, q, to, ...more) => replaceIn(l, finder(q, true, true)(l), to, true, ...more);
  assert.equal(replaceIn('a a', finder('a')('a a'), '$& $1 \\n'), '$& $1 \\n $& $1 \\n');
  assert.equal(re('foo(1, 2)', '(\\d), (\\d)', '$2, $1'), 'foo(2, 1)');
  assert.equal(re('ab', '(?<x>a)', '[$<x>$&$$$9]'), '[aa$$9]b');
  assert.equal(re('ab', '(a)', '$12'), 'a2b');
  assert.equal(re('ab', 'a', 'x\\n\\t\\\\', '\r\n'), 'x\r\n\t\\b');
  assert.equal(re('foobar', '(?<=foo)bar', 'X'), 'fooX', 'it can look at what is around a match');
});

test('one file: yes, skip, then all the rest, each a step to undo', () => {
  const w = world({ 'a.txt': 'foo foo foo\nx Foo\nfoo' });
  w.press(CTRLR, ...'foo', ENTER, ...'longer', ENTER);
  assert.match(w.ask(), /^Replace with "longer"\? {2}1 of 5 {3}y yes/);
  w.press('y', 'n', 'y');
  assert.equal(w.text(), 'longer foo longer\nx Foo\nfoo');
  w.press('a');
  assert.equal(w.text(), 'longer foo longer\nx longer\nlonger');
  assert.match(w.say(), /^replaced 4, left 1/);
  assert.equal(w.app.prompt, null);
  assert.equal(w.d.search, '');
  w.press(CTRLZ);
  assert.equal(w.text(), 'longer foo longer\nx Foo\nfoo');
  w.press(CTRLZ, CTRLZ);
  assert.equal(w.text(), 'foo foo foo\nx Foo\nfoo');
  assert.equal(w.read('a.txt'), 'foo foo foo\nx Foo\nfoo', 'nothing is saved by itself');
});

test('one file: starts at the cursor, goes round once, and the new text is not found again', () => {
  const w = world({ 'a.txt': 'a\na\na' });
  w.press(DOWN, CTRLR, 'a', ENTER, ...'aa', ENTER);
  assert.equal(w.d.cy, 1);
  w.press('y');
  assert.equal(w.d.cy, 2);
  w.press('y');
  assert.equal(w.d.cy, 0);
  w.press('y');
  assert.equal(w.text(), 'aa\naa\naa');
  assert.equal(w.app.prompt, null);
});

test('one file: only in the selected lines; nothing as the new text deletes', () => {
  const w = world({ 'a.txt': 'ab\nab\nab\nab' });
  w.d.anchor = { cy: 1, cx: 0 };
  w.d.cy = 2;
  w.d.setX(1);
  w.press(CTRLR);
  assert.equal(w.app.textIn.label, 'replace in the selection');
  w.press(CLEAR, 'b', ENTER, ENTER);
  assert.match(w.ask(), /^Replace with nothing\? {2}1 of 1/);
  w.press('a');
  assert.equal(w.text(), 'ab\na\nab\nab');
});

test('one file: from the find bar, with exact case', () => {
  const w = world({ 'a.txt': 'foo Foo' });
  w.press(CTRLF, ...'foo');
  assert.equal(w.app.textIn.info(), '2 matches');
  w.press(ALTC);
  assert.equal(w.app.textIn.info(), '1 match, exact case');
  w.press(TAB, 'x', ENTER, 'a');
  assert.equal(w.text(), 'x Foo');
  findPrefs.exact = false;
});

test('one file: no match, read-only, stopping, and a file that changes meanwhile', () => {
  const w = world({ 'a.txt': 'foo foo' });
  w.press(CTRLR, ...'zzz', ENTER);
  assert.match(w.say(), /no match for "zzz"/);
  w.press(CTRLR, CLEAR, ...'foo', ENTER, 'x', ENTER);
  w.app.onKey({ name: 'escape' });
  assert.equal(w.app.prompt, null);
  assert.equal(w.text(), 'foo foo');
  w.press(CTRLR, CLEAR, ...'foo', ENTER, CLEAR, 'x', ENTER);
  w.d.setText('other');
  w.press('y');
  assert.equal(w.text(), 'other');
  assert.match(w.say(), /changed in the meantime/);
  w.d.readOnly = true;
  w.press(CTRLR);
  assert.equal(w.app.textIn, null);
  assert.match(w.say(), /read-only/);
});

test('all files: shows the lines, leaves some out, replaces the rest, undoes it', async () => {
  const files = { 'a.js': 'foo(foo)\nbar\n', 'b.js': 'x\r\nfoo\r\n', 'c.js': 'foo 1\nfoo 2\n' };
  const w = world(files);
  await w.all('foo', 'new');
  const s = w.app.search;
  assert.equal(s.at, 'list');
  assert.equal(s.summary(), '5 matches in 3 files');
  s.sel = s.results.findIndex((r) => r.text === 'foo 2');
  w.press(' ');
  assert.equal(s.summary(), '4 matches in 3 files');
  w.press(ENTER);
  assert.match(w.ask(), /^Replace 4 matches in 3 files with "new"\?/);
  assert.equal(w.read('a.js'), files['a.js'], 'nothing before y');
  w.press('y');
  assert.equal(w.read('a.js'), 'new(new)\nbar\n');
  assert.equal(w.read('b.js'), 'x\r\nnew\r\n');
  assert.equal(w.read('c.js'), 'new 1\nfoo 2\n');
  assert.equal(w.text(), 'new(new)\nbar\n', 'the open window shows it');
  assert.ok(!w.d.dirty);
  assert.equal(w.app.searchOpen, false);
  assert.match(w.say(), /^replaced 4 matches in 3 files/);
  w.undoAll();
  for (const [n, t] of Object.entries(files)) assert.equal(w.read(n), t);
});

test('all files: unsaved text is searched and stays unsaved', async () => {
  const w = world({ 'a.txt': 'one', 'b.txt': 'two foo' });
  w.d.setText('foo unsaved');
  await w.all('foo', 'x');
  w.press(ENTER, 'y');
  assert.equal(w.text(), 'x unsaved');
  assert.ok(w.d.dirty);
  assert.equal(w.read('a.txt'), 'one');
  assert.equal(w.read('b.txt'), 'two x');
  assert.match(w.say(), /1 not saved yet/);
});

test('all files: nothing is written when a file changed or is not UTF-8', async () => {
  const w = world({ 'a.txt': 'foo', 'b.txt': 'foo' });
  await w.all('foo', 'x');
  fs.writeFileSync(path.join(w.dir, 'b.txt'), 'other foo');
  w.press(ENTER, 'y');
  assert.match(w.say(), /nothing replaced: b\.txt has changed/);
  assert.equal(w.read('a.txt'), 'foo');
  fs.writeFileSync(path.join(w.dir, 'b.txt'), Buffer.from([0x66, 0x6f, 0x6f, 0xff]));
  w.app.search.run();
  await w.settled();
  w.press(ENTER, 'y');
  assert.match(w.say(), /b\.txt is not UTF-8/);
  assert.equal(w.read('a.txt'), 'foo');
  const s = w.app.search;
  s.sel = s.results.findIndex((r) => r.rel === 'b.txt');
  w.press('f', ENTER, 'y');
  assert.equal(w.read('a.txt'), 'x', 'without that file it works');
});

test('all files: a regex, and Enter right after typing waits for the search', async () => {
  const w = world({ 'a.txt': 'f(1, 2)\r\n', 'b.txt': 'none' });
  w.press('\x1bf', CLEAR, CTRLR, ...'(\\d), (\\d)');
  w.press(TAB, ...'$2\\n$1', ENTER, ENTER);
  assert.equal(w.app.prompt, null);
  assert.match(w.say(), /still searching/);
  await w.settled();
  w.press(ENTER, 'n');
  assert.equal(w.read('a.txt'), 'f(1, 2)\r\n');
  w.press(ENTER, 'y');
  assert.equal(w.read('a.txt'), 'f(2\r\n1)\r\n');
});

test('all files: draws in small and large windows', async () => {
  const w = world({ 'a.txt': `${'long '.repeat(60)}foo\n${'foo\n'.repeat(50)}` });
  await w.all('foo', 'bar');
  for (const [c, r] of [[120, 40], [60, 16], [40, 10], [20, 8]]) {
    w.app.scr.resize(c, r);
    for (const at of ['find', 'with', 'list']) {
      w.app.search.at = at;
      w.app.renderNow();
    }
  }
});
