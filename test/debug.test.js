import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide dbg-'));
process.env.ASCIIDE_CONFIG = path.join(dir, 'config.json');
process.env.ASCIIDE_NO_LSP = '1';
const { App } = await import('../src/app.js');
const { parseOne } = await import('../src/input.js');
const { findExecutable } = await import('../src/lsp.js');
const { quote } = await import('../src/run.js');
const debug = await import('../src/debug.js');

const hasPython = ['python3', 'python'].some((p) => findExecutable(p));
const F5 = '\x1b[15~', F9 = '\x1b[20~', F10 = '\x1b[21~', F11 = '\x1b[23~', S_F11 = '\x1b[23;2~', S_F5 = '\x1b[15;2~';
let n = 0;

function world(t, files, open) {
  const cwd = path.join(dir, `p${n++}`);
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true });
    fs.writeFileSync(path.join(cwd, f), text);
  }
  const app = new App({ cwd, input: {}, output: { write() {}, columns: 110, rows: 32 } });
  app.scr.resize(110, 32);
  app.requestRender = () => {};
  t.after(() => {
    debug.end(app);
    app.terms.forEach((x) => x?.dispose());
  });
  app.openPath(path.join(cwd, open));
  const press = (...s) => s.forEach((x) => (x.length > 1 && !x.startsWith('\x1b') ? [...x].forEach((c) => app.onKey(parseOne(c, true).key)) : app.onKey(parseOne(x, true).key)));
  const screen = () => {
    app.renderNow();
    return Array.from({ length: 32 }, (_, y) => app.scr.ch.slice(y * 110, (y + 1) * 110).join('').trimEnd()).join('\n');
  };
  const until = async (f, what) => {
    for (let i = 0; i < 600; i++) {
      if (f()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`waited for ${what}; output:\n${output()}\nnote: ${app.note?.text}`);
  };
  const term = () => app.terms.find((x) => x?.run);
  const output = () => term()?.allLines().join('\n').trim() || '';
  const at = (line) => until(() => debug.paused(app)?.frames[0].line === line && debug.paused(app).at === 0, `a pause at line ${line}`);
  const breakAt = (line) => {
    app.focusEditor();
    app.curDoc().gotoLine(line);
    press(F9);
  };
  return { app, cwd, press, screen, until, output, at, breakAt, term, ended: () => until(() => term()?.exited && term().run.code !== undefined, 'the end') };
}

test('the Python command gets the helper in front of the file', () => {
  const q = (c) => debug.pyCommand(c, (s) => (s.endsWith('pydebug.py') ? 'H' : s));
  assert.equal(q('python a.py x y'), 'python H a.py x y');
  assert.equal(q('"C:\\my p\\.venv\\Scripts\\python.exe" "a b.py"'), '"C:\\my p\\.venv\\Scripts\\python.exe" H "a b.py"');
  assert.equal(q("'/a b/python3.12' -X dev -u src/a.py"), "'/a b/python3.12' -X dev -u H src/a.py");
  for (const c of ['node a.js', 'python -m pytest a.py', 'make', 'python -c "a.py"', 'mypy a.py', 'cd x && python a.py']) assert.equal(q(c), null, c);
  assert.ok(quote);
});

test('F9 marks a line, again removes it; only where it can work', (t) => {
  const w = world(t, { 'a.py': 'x = 1\ny = 2\n', 'a.c': 'int x;\n' }, 'a.py');
  w.breakAt(2);
  assert.match(w.screen(), /\* ?2 \| y = 2/);
  w.app.curDoc().gotoLine(1);
  w.app.curDoc().copyLines(1);
  assert.match(w.screen(), /\* ?3 \| y = 2/, 'it moves with its line');
  w.breakAt(3);
  assert.equal(w.app.breaks.size, 0);
  assert.doesNotMatch(w.screen(), /\* ?3/);
  w.app.openPath(path.join(w.cwd, 'a.c'));
  w.breakAt(1);
  assert.equal(w.app.breaks.size, 0);
  w.press(F10);
  assert.equal(w.app.dbg, null);
});

const PY = `import json
from lib import double


def add(a, b):
    total = a + b
    return total


items = [1, 2, {"k": "v"}]
n = add(2, 3)
m = double(n)
print("n is", n, m, json.dumps(items))
`;

test('Python: stops, steps over, into and out, shows values, goes on', { skip: !hasPython }, async (t) => {
  const w = world(t, { 'main.py': PY, 'lib.py': 'def double(x):\n    y = x * 2\n    return y\n' }, 'main.py');
  w.breakAt(9); // a line without code: the next one is meant
  w.press(F5);
  await w.at(10);
  assert.equal(w.app.focus, 'editor');
  w.press(F10);
  await w.at(11);
  assert.match(w.screen(), />11 \| n = add\(2, 3\)/);
  assert.match(w.screen(), /paused {2}F5 go on {2}F10 next line/);
  await w.until(() => /items = \[1, 2, \{'k': 'v'\}\]/.test(w.screen()), 'the value beside the line');
  w.press(F11);
  await w.at(5 + 1);
  assert.equal(debug.paused(w.app).frames.length, 2);
  await w.until(() => /a = 2 {3}b = 3/.test(w.screen()), 'the arguments');
  w.press(S_F11);
  await w.at(12);
  w.press(F11);
  await w.until(() => path.basename(w.app.curDoc().file) === 'lib.py', 'the other file');
  w.press(F10);
  await w.at(3);
  w.press('\x0b', 'v');
  await w.until(() => w.app.palette, 'the list');
  assert.deepEqual(w.app.palette.items.map((i) => i.label), ['x = 5', 'y = 10', 'Work out another value ...', 'called from the file itself']);
  w.app.palette = null;
  w.app.dbg.stop.conn.evaluate('x + y', 0).then((v) => (w.sum = v.value));
  await w.until(() => w.sum === '15', 'a worked out value');
  await assert.rejects(w.app.dbg.stop.conn.evaluate('nope', 0), /NameError/);
  w.press(F5);
  await w.ended();
  assert.match(w.output(), /n is 5 10 \[1, 2, \{"k": "v"\}\]/);
  assert.equal(w.term().run.code, 0);
  assert.equal(w.app.dbg, null);
  assert.equal(w.app.wins.every((d) => !d || d.pausedAt === null), true);
});

test('Python: an error stops it where it happens; Shift+F5 ends a paused program', { skip: !hasPython }, async (t) => {
  const w = world(t, { 'e.py': 'import sys\ndef f(d):\n    return d["no"]\n\ntry:\n    f({})\nexcept KeyError:\n    pass\nprint(__name__, sys.argv)\nf({"a": 1})\n' }, 'e.py');
  w.breakAt(9);
  w.press(F5);
  await w.at(9);
  w.press(F5);
  await w.at(3);
  assert.match(w.screen(), /stopped by an error/);
  assert.match(w.screen(), /KeyError: 'no'/);
  w.press(F5);
  await w.ended();
  assert.match(w.output(), /__main__ \['e.py'\]/);
  assert.match(w.output(), /Traceback[^]*line 10[^]*line 3[^]*KeyError/);
  assert.doesNotMatch(w.output(), /pydebug/);
  assert.equal(w.term().run.code, 1);
  w.app.focusEditor();
  w.press(F5);
  await w.at(9);
  w.press(S_F5);
  await w.ended();
  assert.equal(w.app.dbg, null);
});

const JS = `const { double } = require('./lib');

function add(a, b) {
  const total = a + b;
  return total;
}

const items = [1, 'two', { k: 'v' }];
const n = add(2, 3);
const m = double(n);
console.log('n is', n, m, items.length);
`;

test('Node: stops, steps, shows values, goes on, and its output is as always', async (t) => {
  const w = world(t, { 'main.js': JS, 'lib.js': 'exports.double = (x) => {\n  const y = x * 2;\n  return y;\n};\n' }, 'main.js');
  w.breakAt(9);
  w.press(F5);
  await w.at(9);
  await w.until(() => /items = \[1, "two", \{\.\.\}\]/.test(w.screen()), 'the value beside the line');
  w.press(F11);
  await w.at(4);
  assert.equal(debug.paused(w.app).frames[0].name, 'add');
  w.press(S_F11);
  await w.at(10);
  w.press(F11);
  await w.at(2);
  w.press(F10);
  await w.at(3);
  assert.equal(path.basename(w.app.curDoc().file), 'lib.js');
  w.press('\x0b', 'v');
  await w.until(() => w.app.palette, 'the list');
  assert.ok(w.app.palette.items.some((i) => i.label === 'x = 5'));
  w.app.palette = null;
  assert.equal((await w.app.dbg.stop.conn.evaluate('x * 100', 0)).value, '500');
  await assert.rejects(w.app.dbg.stop.conn.evaluate('nope', 0), /nope is not defined/);
  const all = await w.app.dbg.stop.conn.vars(1);
  const inside = await w.app.dbg.stop.conn.more(all.find((v) => v.name === 'items').ref);
  assert.deepEqual(inside.map((v) => `${v.name} ${v.value}`), ['0 1', '1 "two"', '2 {k: "v"}']);
  w.press(F5);
  await w.ended();
  assert.equal(w.output().split('\n')[0].trim(), 'n is 5 10 3');
  assert.equal(w.term().run.code, 0);
});

test('Node: ES modules, through npm, and an error', async (t) => {
  const w = world(t, { 'package.json': '{"type":"module","scripts":{"start":"node src/a.js"}}', 'src/a.js': 'import { f } from "./b.js";\nconst o = new Map([["k", 1]]);\nconsole.log(f(o));\nsetTimeout(() => { throw new TypeError("bad"); });\n', 'src/b.js': 'export function f(o) {\n  return o.size;\n}\n' }, 'src/b.js');
  w.breakAt(2);
  fs.writeFileSync(`${process.env.ASCIIDE_CONFIG}.run`, JSON.stringify({ [process.platform === 'win32' ? w.cwd.toLowerCase() : w.cwd]: { cmd: 'npm start', dir: '' } }));
  w.press(F5);
  await w.at(2);
  await w.until(() => /o = Map\(1\) \{"?k"? => 1\}/.test(w.screen()), 'the map');
  w.press(F5);
  await w.at(4);
  assert.match(w.screen(), /TypeError: bad/);
  w.press(F5);
  await w.ended();
  assert.match(w.output(), /TypeError: bad/);
  assert.doesNotMatch(w.output(), /ebugger/);
});

test('breakpoints set while it runs work; without any F5 is as before', async (t) => {
  const w = world(t, { 'a.js': 'let i = 0;\nsetInterval(() => {\n  i++;\n  if (i > 400) process.exit();\n}, 20);\n' }, 'a.js');
  w.press(F5);
  await w.until(() => w.term(), 'the terminal');
  assert.equal(w.app.dbg, null);
  assert.equal(w.term().run.env, undefined);
  w.press(S_F5);
  await w.ended();
  w.app.focusEditor();
  w.breakAt(1);
  w.press(F5);
  await w.at(1);
  w.breakAt(1);
  w.press(F5);
  await w.until(() => !debug.paused(w.app), 'going on');
  w.breakAt(4);
  await w.at(4);
  w.press(S_F5);
  await w.ended();
});

test('a program that cannot be debugged says so', async (t) => {
  const w = world(t, { 'a.py': 'x = 1\n' }, 'a.py');
  w.breakAt(1);
  fs.writeFileSync(`${process.env.ASCIIDE_CONFIG}.run`, JSON.stringify({ [process.platform === 'win32' ? w.cwd.toLowerCase() : w.cwd]: { cmd: 'echo hi', dir: '', own: true } }));
  w.press(F5);
  await w.until(() => /Python and Node programs only/.test(w.app.note?.text), 'the note');
});

test('Node: breakpoints work in a folder opened by another name, such as a link', async (t) => {
  const there = path.join(dir, 'the real ~folder');
  fs.mkdirSync(there);
  const link = path.join(dir, `p${n}`);
  fs.symlinkSync(there, link, 'junction');
  const w = world(t, { 'a.js': 'let a = 1;\na += 1;\nconsole.log(a);\n' }, 'a.js');
  assert.equal(w.cwd, link);
  w.breakAt(2);
  w.press(F5);
  await w.at(2);
  w.press(F5);
  await w.ended();
});
