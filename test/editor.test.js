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
  assert.deepEqual(d.lines, ['    if (x) {', '    ']);
  d.handleKey(k('backspace'), 20);
  assert.deepEqual(d.lines, ['    if (x) {', ''], 'one backspace removes a whole indent level');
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
