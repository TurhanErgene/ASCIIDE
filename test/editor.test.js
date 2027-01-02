import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Doc, visCol, idxAtVis } from '../src/editor.js';

const k = (name, extra = {}) => ({ name, ctrl: false, alt: false, shift: false, ...extra });
const typeInto = (d, s) => [...s].forEach((ch) => d.handleKey(k(ch, { ch }), 20));

test('typing, auto-indent and soft-tab backspace', () => {
  const d = new Doc({ text: '' });
  d.handleKey(k('tab'), 20);
  typeInto(d, 'if (x) {');
  d.handleKey(k('enter'), 20);
  assert.deepEqual(d.lines, ['    if (x) {', '        ', '    }']);
  d.handleKey(k('backspace'), 20);
  assert.deepEqual(d.lines, ['    if (x) {', '    ', '    }'], 'one backspace removes a whole indent level');
  assert.equal(d.dirty, true);
});

test('undo and redo', () => {
  const d = new Doc({ text: 'hello' });
  d.handleKey(k('end'), 20);
  typeInto(d, ' world');
  assert.equal(d.lines[0], 'hello world');
  d.handleKey(k('z', { ctrl: true }), 20);
  assert.equal(d.lines[0], 'hello');
  d.handleKey(k('y', { ctrl: true }), 20);
  assert.equal(d.lines[0], 'hello world');
});

test('join lines with backspace and delete', () => {
  const d = new Doc({ text: 'ab\ncd' });
  d.handleKey(k('down'), 20);
  d.handleKey(k('home'), 20);
  d.handleKey(k('backspace'), 20);
  assert.deepEqual(d.lines, ['abcd']);
  d.handleKey(k('end'), 20);
  d.handleKey(k('delete'), 20);
  assert.deepEqual(d.lines, ['abcd']);
});

test('tabs expand to 4-column stops', () => {
  assert.equal(visCol('\tx', 1), 4);
  assert.equal(visCol('ab\tx', 3), 4);
  assert.equal(idxAtVis('\tx', 4), 1);
});

test('paste keeps lines and CRLF files round-trip', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-')), 'f.txt');
  fs.writeFileSync(file, 'one\r\ntwo\r\n');
  const d = Doc.load(file);
  d.handleKey({ ...k('paste'), text: 'A\nB\n' }, 20);
  d.handleKey(k('s', { ctrl: true }), 20);
  assert.equal(fs.readFileSync(file, 'utf8'), 'A\r\nB\r\none\r\ntwo\r\n');
  assert.equal(d.dirty, false);
});

test('read-only windows refuse edits', () => {
  const d = new Doc({ text: 'x', readOnly: true });
  const msg = d.handleKey(k('a', { ch: 'a' }), 20);
  assert.match(msg, /read-only/);
  assert.equal(d.lines[0], 'x');
});

test('Left and Ctrl+Left move the cursor after the editor has drawn', async () => {
  const { Screen } = await import('../src/screen.js');
  const d = new Doc({ text: 'hello world' });
  const scr = new Screen(() => {});
  scr.resize(40, 10);
  d.render(scr, { x: 0, y: 0, w: 40, h: 10 }, true);
  d.handleKey({ name: 'end' }, 10);
  d.handleKey({ name: 'left' }, 10);
  assert.equal(d.cx, 10);
  d.handleKey({ name: 'left', ctrl: true }, 10);
  assert.equal(d.cx, 6);
});

const K1 = (name, more = {}) => ({ name, ctrl: false, alt: false, shift: false, ...(name.length === 1 && !more.ctrl ? { ch: name } : {}), ...more });
const many = (text, presses) => {
  const d = new Doc({ text });
  for (let i = 0; i < presses; i++) d.selectNextMatch();
  return d;
};
const typeAll = (d, ...names) => names.forEach((n) => d.handleKey(typeof n === 'string' ? K1(n) : n, 20));

test('Ctrl+D adds the next match; typing changes them all in one undo step', () => {
  const d = many('foo = foo + food\nfoo\nbar', 2);
  assert.equal(d.extra.length, 1);
  typeAll(d, 'x', 'y');
  assert.deepEqual(d.lines, ['xy = xy + food', 'foo', 'bar']);
  typeAll(d, 'backspace', 'enter', '!');
  assert.deepEqual(d.lines, ['x', '! = x', '! + food', 'foo', 'bar']);
  for (let i = 0; i < 9 && d.lines[0] !== 'foo = foo + food'; i++) typeAll(d, K1('z', { ctrl: true }));
  assert.deepEqual(d.lines, ['foo = foo + food', 'foo', 'bar']);
  assert.equal(d.extra.length, 1, 'undo brings the cursors back');
  assert.equal(d.selText(), 'foo');
  assert.equal(d.selectNextMatch(), null);
  assert.equal(d.selectNextMatch(), 'all 3 are selected', 'food is another word');
  typeAll(d, 'escape', 'Z');
  assert.deepEqual(d.lines, ['foo = foo + food', 'Z', 'bar']);
});

test('Ctrl+D goes on from the top after the last match', () => {
  const d = new Doc({ text: 'a b\na b\na b' });
  d.cy = 1;
  for (let i = 0; i < 3; i++) d.selectNextMatch();
  assert.deepEqual(d.cursors().map((c) => c.cy).sort(), [0, 1, 2]);
  assert.equal(d.cy, 0, 'the newest is the one in view');
});

test('select every match, also as part of words when selected by hand', () => {
  const d = new Doc({ text: 'foo food\nfoo' });
  assert.equal(d.selectAllMatches(), '2 selected');
  const e = new Doc({ text: 'foo food\nfoo' });
  e.anchor = { cy: 0, cx: 0 };
  e.setX(3);
  assert.equal(e.selectAllMatches(), '3 selected');
  typeAll(e, 'x');
  assert.deepEqual(e.lines, ['x xd', 'x']);
});

test('several cursors: move, select, delete, join lines, copy and paste', () => {
  const d = many('k: a\nk: bb\nk: c', 3);
  typeAll(d, 'end', K1('left', { shift: true, ctrl: true }));
  const clip = d.copyText();
  assert.equal(clip.text, 'a\nbb\nc');
  d.cut();
  assert.deepEqual(d.lines, ['k: ', 'k: ', 'k: ']);
  typeAll(d, '<');
  d.pasteClip(clip);
  assert.deepEqual(d.lines, ['k: <a', 'k: <bb', 'k: <c']);
  typeAll(d, 'home', 'delete', 'delete', 'backspace');
  assert.deepEqual(d.lines, [' <a <bb <c']);
  assert.equal(d.extra.length, 2);
  typeAll(d, '-');
  assert.deepEqual(d.lines, ['- <a- <bb- <c']);
  typeAll(d, K1('home', { ctrl: true }));
  assert.equal(d.extra.length, 0, 'cursors that meet become one');
});

test('several cursors: read-only stays as it is', () => {
  const d = new Doc({ text: 'a a', readOnly: true });
  d.selectNextMatch();
  d.selectNextMatch();
  assert.match(d.handleKey(K1('x'), 20), /read-only/);
  assert.deepEqual(d.lines, ['a a']);
});
