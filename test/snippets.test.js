import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-snip-'));
process.env.ASCIIDE_CONFIG = path.join(dir, 'config.json');
process.env.ASCIIDE_NO_LSP = '1';
const { App } = await import('../src/app.js');
const { parseOne } = await import('../src/input.js');
const { fill, parse } = await import('../src/snippets.js');
const { normalize } = await import('../src/config.js');
const install = await import('../src/install.js');

function world(name, text = '', cfg = {}) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 100, rows: 30 } });
  app.scr.resize(100, 30);
  app.requestRender = () => {};
  Object.assign(app.cfg, cfg);
  app.openPath(file);
  const d = app.curDoc();
  d.gotoLine(d.lines.length, 999);
  const press = (...s) => s.forEach((x) => (x.length > 1 && !x.startsWith('\x1b') ? [...x].forEach((c) => app.onKey(parseOne(c, true).key)) : app.onKey(parseOne(x, true).key)));
  return { app, d, press, text: () => d.lines.join('\n') };
}
const TAB = '\t';

test('templates: places, texts in them, dollar signs', () => {
  assert.deepEqual(parse('a ${1:b c} $2\\$x'), ['a ', { n: 1, text: 'b c' }, ' ', { n: 2, text: '' }, '$x']);
  assert.deepEqual(fill(parse('$1-$1'), { 1: 'ab' }), { text: 'ab-ab', at: [{ n: 1, from: 0, len: 2 }, { n: 1, from: 3, len: 2 }] });
});

test('a word and Tab: the block, then place after place', () => {
  const w = world('a.py');
  w.press('for', TAB);
  assert.equal(w.text(), 'for item in items:\n    ');
  assert.equal(w.d.selText(), 'item');
  w.press('x', TAB, 'range(3)', TAB, 'pass', TAB);
  assert.equal(w.text(), 'for x in range(3):\n    pass    ', 'after the last place Tab is Tab');
});

test('one undo takes the block back', () => {
  const w = world('b.py');
  w.press('def', TAB, '\x1a');
  assert.equal(w.text(), 'def');
});

test('a place that is there more than once is typed everywhere; Shift+Tab goes back', () => {
  const w = world('a.js', 'function f() {\n  ');
  w.press('for', TAB);
  assert.equal(w.text(), 'function f() {\n  for (let i = 0; i < n; i++) {\n      \n  }');
  w.press('k', 'k', TAB, '9', '\x1b[Z');
  assert.equal(w.text().split('\n')[1], '  for (let kk = 0; kk < 9; kk++) {');
  assert.equal(w.d.extra.length, 2);
  w.press('j', TAB, TAB, 'go();');
  assert.equal(w.text().split('\n')[1], '  for (let j = 0; j < 9; j++) {');
  assert.equal(w.text().split('\n')[2], '      go();');
  assert.equal(w.d.snippet, null);
});

test('not in the middle of a text, a word or a member, nor after picking from the list', () => {
  for (const [name, text] of [['c.py', 'x = for'], ['d.py', '# wait for'], ['e.txt', 'for'], ['f.js', 'a.for'], ['g.js', 'xfor']]) {
    const w = world(name, text);
    w.press(TAB);
    assert.ok(!w.text().includes('\n'), `${text}: ${w.text()}`);
  }
  const w = world('h.py', 'format_it = 1\n');
  w.press('for', '\x1b[B', TAB);
  assert.equal(w.text(), 'format_it = 1\nformat_it');
});

test('typing elsewhere or Esc ends it, and Tab indents again', () => {
  const w = world('i.py');
  w.press('if', TAB, '\x1b[B', 'y', TAB);
  assert.equal(w.d.snippet, null);
  assert.match(w.text(), /^if condition:\n +y +$/);
  const v = world('j.py');
  v.press('if', TAB);
  v.app.onKey({ name: 'escape', ctrl: false, alt: false, shift: false, raw: '\x1b' });
  assert.equal(v.d.snippet, null);
});

test('your own: anywhere, as text or lines, by extension or for all', () => {
  const { cfg, warnings } = normalize({ snippets: { py: { pr: 'print($0)', t: ['def test_$1():', '\t$0'] }, '*': { me: 'someone' } } });
  assert.deepEqual(warnings, []);
  const w = world('k.py', 'x = 1; ', cfg);
  w.press('pr', TAB, '5');
  assert.equal(w.text(), 'x = 1; print(5)');
  const t = world('l.txt', 'by ', cfg);
  t.press('me', TAB);
  assert.equal(t.text(), 'by someone');
  assert.equal(normalize({ snippets: { py: 'x' } }).warnings.length, 1);
});

test('the list shows them all', () => {
  const w = world('m.py');
  w.app.commands().find((c) => c.label === 'Edit: Insert a snippet').run();
  assert.ok(w.app.palette.items.length >= 8);
  assert.equal(w.app.palette.items[0].keys, 'for item in items:');
  w.press('while', '\r');
  assert.match(w.text(), /^while condition:/);
});

test('installing a language server: only when asked, in a terminal; a failure stays to be read', async (t) => {
  const w = world('n.py');
  t.after(() => w.app.terms.forEach((x) => x?.dispose()));
  let ran = null;
  const make = w.app.newTerminal;
  w.app.newTerminal = (slot, run, tool) => (ran = tool);
  if (install.offer(w.app, 'py')) {
    assert.match(w.app.prompt.text, /Install pyright\?/);
    w.press('n');
    assert.equal(ran, null);
    install.offer(w.app, 'py');
    w.press('y');
    assert.equal(ran.cmd, 'npm install -g pyright');
  }
  assert.equal(install.offer(w.app, 'c'), false, 'clangd is not from npm');
  w.app.newTerminal = make;
  install.run(w.app, 'c', 'node -e "process.exit(3)"');
  for (let i = 0; i < 400 && !/not installed/.test(w.app.note?.text); i++) await new Promise((r) => setTimeout(r, 25));
  assert.match(w.app.note.text, /not installed \(code 3\)/);
  assert.ok(w.app.terms.some((x) => x?.tool?.id === 'install'));
});
