// Keys as Windows' consoles and terminals really send them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-winkeys-'));
process.env.ASCIIDE_CONFIG = path.join(dir, 'config.json');
process.env.ASCIIDE_NO_LSP = '1';
const { App } = await import('../src/app.js');
const { createInputParser, encodeForPty } = await import('../src/input.js');
const { LineInput } = await import('../src/lineinput.js');
const { free, KEYS, offer, settingsFile } = await import('../src/wtkeys.js');
const { parseJsonc } = await import('../src/config.js');

const BACK = '\x7f';
const CTRL_BACK = '\x1b[127;5u';
const CTRL_DEL = '\x1b[3;5~';
const CTRLK = '\x0b';
const keysOf = (...s) => {
  const out = [];
  const p = createInputParser((k) => out.push(k));
  s.forEach((x) => p.feed(x));
  return out;
};

function world(name, text, { mac = false } = {}) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 100, rows: 30 } });
  app.scr.resize(100, 30);
  app.requestRender = () => {};
  app.mac = mac;
  app.applyKeys();
  app.openPath(file);
  const d = app.curDoc();
  const p = createInputParser((k) => app.onKey(k));
  return { app, d, press: (...s) => s.forEach((x) => p.feed(x)), text: () => d.lines.join('\n') };
}

test('Ctrl+Backspace and Ctrl+Delete take a word, as one undo step', () => {
  const w = world('a.txt', 'one two  three\nnext');
  w.d.gotoLine(1, 9);
  w.press(CTRL_BACK);
  assert.equal(w.d.lines[0], 'one  three');
  w.press(CTRL_DEL);
  assert.equal(w.d.lines[0], 'one ');
  w.press('\x1a');
  assert.equal(w.d.lines[0], 'one two  three');
  w.d.gotoLine(2, 1);
  w.press('\x1b\x7f');
  assert.equal(w.text(), 'one two  threenext', 'Alt+Backspace too; at the start of a line it joins');
});

test('Ctrl+Backspace at several cursors and on a selection', () => {
  const w = world('b.txt', 'cat a\ncat b');
  w.press('\x04', '\x04', '\x1b[C', CTRL_BACK);
  assert.equal(w.text(), ' a\n b');
  const v = world('c.txt', 'abc def');
  v.press('\x1b[1;2C', CTRL_BACK);
  assert.equal(v.text(), 'bc def');
});

test('0x08 is Ctrl+Backspace only where Backspace is 0x7f', () => {
  assert.deepEqual(keysOf('\b').map((k) => k.ctrl), [false]);
  assert.deepEqual(keysOf(BACK, '\b', BACK).map((k) => k.ctrl), [false, true, false]);
  assert.deepEqual(keysOf(CTRL_BACK, '\b').map((k) => k.ctrl), [true, false]);
  assert.equal(encodeForPty(keysOf(BACK, '\b')[1]), '\b', 'a shell gets it as it was');
  assert.equal(encodeForPty(keysOf(CTRL_BACK)[0]), '\b');
});

test('Ctrl+Backspace in the text fields and lists', () => {
  const l = new LineInput('git commit --all');
  const [back, del, left] = keysOf(CTRL_BACK, CTRL_DEL, '\x1b[1;5D');
  assert.equal(l.handleKey(back), 'change');
  assert.equal(l.value, 'git commit --');
  l.handleKey(left);
  l.handleKey(left);
  assert.equal(l.pos, 4);
  l.handleKey(del);
  assert.equal(l.value, 'git  --');
  const w = world('d.txt', '');
  w.press('\x1bOP', 'go line', CTRL_BACK);
  assert.equal(w.app.palette.q, 'go ');
});

test('Ctrl+Enter opens a line below, Ctrl+Shift+Enter above, Ctrl+Shift+Z is redo', () => {
  const w = world('e.txt', '  ab\nz');
  w.d.gotoLine(1, 4);
  w.press('\x1b[13;5u', 'x');
  assert.equal(w.text(), '  ab\n  x\nz');
  w.press('\x1b[13;6u', 'y');
  assert.equal(w.text(), '  ab\n  y\n  x\nz');
  w.press('\x1a');
  assert.equal(w.text(), '  ab\n  \n  x\nz');
  w.press('\x1b[122;6u');
  assert.equal(w.text(), '  ab\n  y\n  x\nz');
});

test('Ctrl+K then Up / Down goes 20 lines, as its hint says; on a Mac it moves the line', () => {
  const text = Array.from({ length: 60 }, (_, i) => `l${i + 1}`).join('\n');
  const w = world('f.txt', text);
  w.press(CTRLK);
  assert.match(w.app.pairHint('ctrl+k'), /Up\S* go 20 lines up/);
  w.press('\x1b[B');
  assert.equal(w.d.cy, 20);
  w.press(CTRLK, '\x1b[A');
  assert.equal(w.d.cy, 0);
  assert.equal(w.text(), text);
  const m = world('g.txt', text, { mac: true });
  m.press(CTRLK, '\x1b[B');
  assert.equal(m.d.lines[1], 'l1');
});

test('Ctrl+/ on a keyboard where / is Shift+7', () => {
  const w = world('h.py', 'x = 1');
  w.press('\x1b[55:47:49;6u');
  assert.equal(w.text(), '# x = 1');
  w.press('\x1b[55::49;5u');
  assert.equal(w.text(), '# x = 1');
  const [k] = keysOf('\x1b[55:47:49;6u');
  assert.equal(encodeForPty(k, { kitty: true }), '\x1b[55;6u');
});

test('the list under a word offers its snippet, and Enter writes it', () => {
  const w = world('i.py', '');
  w.press('for');
  assert.deepEqual({ ...w.app.comp.items[0], run: 0 }, { label: 'for', kind: 'snip', from: 'for item in items:', run: 0 });
  w.press('\r');
  assert.equal(w.text(), 'for item in items:\n    ');
  assert.equal(w.d.selText(), 'item');
  const v = world('j.py', 'x = ');
  v.d.gotoLine(1, 5);
  v.press('for');
  assert.ok(!v.app.comp?.items.some((it) => it.kind === 'snip'), 'only for a word alone on its line');
});

test('Windows Terminal: its settings let the keys through, the rest stays', () => {
  const own = '{\r\n    // mine\r\n    "keybindings": \r\n    [\r\n        { "id": "User.x", "keys": "ctrl+shift+k" }\r\n    ],\r\n    "a": 1\r\n}\r\n';
  const next = free(own);
  const got = parseJsonc(next);
  assert.equal(got.a, 1);
  assert.match(next, /\/\/ mine\r\n/);
  assert.deepEqual(got.keybindings.map((b) => [b.keys, b.id]), [...KEYS.filter((k) => k !== 'ctrl+shift+k').map((k) => [k, null]), ['ctrl+shift+k', 'User.x']]);
  assert.equal(free(next), next, 'a second time changes nothing');
  for (const t of ['{}', '{ "keybindings": [] }', '{ "profiles": {} }']) assert.equal(parseJsonc(free(t)).keybindings.length, KEYS.length);
});

test('Windows Terminal: nothing is written before a yes, and the old file is kept', () => {
  const base = path.join(dir, 'Packages', 'Microsoft.WindowsTerminal_8wekyb3d8bbwe', 'LocalState');
  fs.mkdirSync(base, { recursive: true });
  const file = path.join(base, 'settings.json');
  fs.writeFileSync(file, '{}');
  assert.equal(settingsFile(dir), file);
  const w = world('k.txt', '');
  offer(w.app, file);
  w.press('n');
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
  offer(w.app, file);
  w.press('y');
  assert.equal(parseJsonc(fs.readFileSync(file, 'utf8')).keybindings.length, KEYS.length);
  assert.equal(fs.readFileSync(`${file}.before-asciide`, 'utf8'), '{}');
});

test('Left and Right with a selection go to its edge, and do not start a new one', () => {
  const w = world('l.txt', 'one two');
  w.press('\x1b[1;5C', '\x1b[1;6C', '\x1b[D');
  assert.deepEqual([w.d.cx, w.d.selRange()], [3, null]);
  w.press('\x1b[1;6C', '\x1b[C');
  assert.deepEqual([w.d.cx, w.d.selRange()], [7, null]);
  w.press('\x1b[1;2D', '\x1b[1;2C', '\x1b[D', '\x1b[D');
  assert.deepEqual([w.d.cx, w.d.selRange()], [5, null]);
});
