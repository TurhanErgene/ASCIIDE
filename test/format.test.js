import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { App } from '../src/app.js';
import { normalizeKey } from '../src/keybindings.js';
import { parseOne } from '../src/input.js';
import { errorLine, formatterFor, mapCursor, projectDirs, runFormatter } from '../src/format.js';

process.env.ASCIIDE_NO_LSP = '1';

// A project with a stand-in "prettier": it upper-cases, or fails on "bad".
function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide format & '));
  const pkg = path.join(dir, 'node_modules', 'prettier');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'prettier', bin: './bin/p.cjs' }));
  fs.writeFileSync(path.join(pkg, 'bin', 'p.cjs'), `
let s = '';
process.stdin.on('data', (d) => (s += d)).on('end', () => {
  if (s.includes('bad')) {
    console.error('[error] ' + process.argv[3] + ': SyntaxError: Unexpected token (1:2)');
    process.exit(2);
  }
  setTimeout(() => process.stdout.write(s.toUpperCase()), 50);
});`);
  return dir;
}

function open(text, cfg = {}) {
  const dir = project();
  const file = path.join(dir, 'src', 'a b.js');
  fs.writeFileSync(file, text);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 100, rows: 30 } });
  app.requestRender = () => {};
  Object.assign(app.cfg, cfg);
  app.openFile(file);
  app.setFocus('editor');
  const press = (s) => app.onKey(parseOne(s, true).key);
  const idle = async (want) => {
    for (let i = 0; i < 200 && !want.test(app.note?.text || ''); i++) await new Promise((r) => setTimeout(r, 25));
    assert.match(app.note.text, want);
  };
  return { app, file, d: app.curDoc(), press, idle };
}

test('Shift+Alt+F formats with the project tool, in one undo step; Alt+F still searches', async () => {
  const { app, d, press, idle } = open('one\r\ntwo\r\n');
  press('\x1bF');
  await idle(/formatted with prettier/);
  assert.deepEqual(d.lines, ['ONE', 'TWO', '']);
  assert.equal(d.eol, '\r\n');
  assert.ok(d.dirty);
  assert.ok(!app.searchOpen);
  press('\x1a');
  assert.deepEqual(d.lines, ['one', 'two', '']);
  press('\x1bf');
  assert.ok(app.searchOpen);
});

test('a syntax error or typing meanwhile leaves the text alone', async () => {
  const a = open('bad\n');
  a.press('\x1bF');
  await a.idle(/not formatted, prettier: a b\.js: SyntaxError/);
  assert.deepEqual([a.d.lines, a.d.dirty], [['bad', ''], false]);
  const b = open('one\n');
  b.press('\x1bF');
  b.press('x');
  await b.idle(/text changed/);
  assert.deepEqual(b.d.lines, ['xone', '']);
});

test('format on save: only when switched on, and the result is saved', async () => {
  const a = open('one\n', { formatOnSave: true });
  a.press('\x13');
  await a.idle(/saved a b\.js, formatted/);
  assert.equal(fs.readFileSync(a.file, 'utf8'), 'ONE\n');
  assert.ok(!a.d.dirty);
  const b = open('bad\n', { formatOnSave: true });
  b.press('x');
  b.press('\x13');
  await b.idle(/saved, but not formatted/);
  assert.equal(fs.readFileSync(b.file, 'utf8'), 'xbad\n');
  const c = open('one\n');
  c.press('\x13');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(fs.readFileSync(c.file, 'utf8'), 'one\n');
});

test('which formatter: missing, unknown, own, off', async () => {
  const dir = project();
  const at = (f) => path.join(dir, f);
  const PATH = process.env.PATH;
  process.env.PATH = '';
  try {
    assert.match(formatterFor(at('x.py'), dir).missing, /ruff or black is not installed: pip install ruff/);
  } finally {
    process.env.PATH = PATH;
  }
  assert.match(formatterFor(at('x.zzz'), dir).missing, /no formatter known for \.zzz/);
  assert.match(formatterFor(at('x.js'), dir, false).missing, /turned off/);
  const own = formatterFor(at('x.zzz'), dir, { zzz: [process.execPath, '-e', 'process.stdout.write(process.argv[1])', '{file}'] });
  assert.equal(await runFormatter(own, 'text', at('x.zzz')), at('x.zzz'));
  assert.equal(normalizeKey('Shift+Alt+F'), 'alt+shift+f');
});

test('project folders: up to the git folder, else the open one', () => {
  const dir = project();
  const deep = path.join(dir, 'src', 'deep');
  fs.mkdirSync(deep);
  const f = path.join(deep, 'x.js');
  assert.deepEqual(projectDirs(f, path.join(dir, 'src')), [deep, path.join(dir, 'src')]);
  fs.mkdirSync(path.join(dir, '.git'));
  assert.deepEqual(projectDirs(f, deep), [deep, path.join(dir, 'src'), dir]);
});

test('the cursor stays with its text', () => {
  const from = ['if(a){', 'b( c );', 'same()', '}'];
  const to = ['if (a) {', '  b(c);', '  same();', '  same()', '}'];
  assert.deepEqual(mapCursor(from, { cy: 2, cx: 2 }, to), { cy: 3, cx: 4 });
  assert.deepEqual(mapCursor(from, { cy: 1, cx: 4 }, to), { cy: 1, cx: 5 });
  assert.deepEqual(mapCursor(['a', ''], { cy: 1, cx: 0 }, ['a']), { cy: 0, cx: 1 });
});

test('error text: one line, short file name', () => {
  assert.equal(errorLine('\x1b[31mwarning: x\nerror: Failed to parse /p/a.py:1:3: Expected', '/p/a.py'), 'error: Failed to parse a.py:1:3: Expected');
  assert.equal(errorLine('', 'x'), 'it gave no reason');
});
