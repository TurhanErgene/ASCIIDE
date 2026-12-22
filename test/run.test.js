import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-run-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { parseOne } = await import('../src/input.js');
const { normalize } = await import('../src/config.js');
const { findPlaces, findTasks, makeTargets, quote, withFile } = await import('../src/run.js');

const F5 = '\x1b[15~';
const SHIFT_F5 = '\x1b[15;2~';
const CTRL_F5 = '\x1b[15;5~';
const F4 = '\x1bOS';

function folder(files, name = 'asciide run ') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

function open(t, files) {
  const dir = folder(files);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  t.after(() => app.terms.forEach((x) => x?.dispose()));
  const press = (...s) => s.forEach((x) => app.onKey(parseOne(x, true).key));
  const until = async (f, what) => {
    for (let i = 0; i < 1600 && !f(); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(f(), `${what}: ${app.note?.text}\n${app.terms.find((x) => x?.run)?.allLines().join('\n').trim()}`);
  };
  const term = () => app.terms.find((x) => x?.run);
  const text = () => term()?.allLines().join('\n') || '';
  const ended = () => until(() => /\[(finished|failed|stopped)/.test(text()) && /after/.test(app.note?.text), 'ended');
  return { dir, app, press, until, term, text, ended, say: () => app.note?.text || '', file: (f) => path.join(dir, f) };
}

test('what can be run: the open file, scripts, make, cargo, go', () => {
  const dir = folder({
    'package.json': JSON.stringify({ scripts: { lint: 'x', test: 'x', start: 'x', 'bad name; rm': 'x' } }),
    Makefile: 'CC := gcc\nV = 1\n.PHONY: all\nclean:\n\trm x\nall: a.o\nbuild run: all\na.o: a.c\n%.o: %.c\n',
    'sub/Cargo.toml': '',
    'sub/src/main.rs': '',
    'a.py': '',
  });
  const cmds = (f, own) => findTasks(dir, f && path.join(dir, f), own).map((t) => t.cmd);
  assert.deepEqual(cmds(null), ['npm start', 'npm run test', 'npm run lint', 'make', 'make run', 'make build', 'make clean']);
  assert.match(cmds('a.py')[0], /py\S* a\.py$/);
  assert.deepEqual(cmds('a.py', { py: 'pypy {file}' })[0], 'pypy a.py');
  const rs = findTasks(dir, path.join(dir, 'sub/src/main.rs'));
  assert.deepEqual(rs.slice(1, 4).map((t) => `${t.cmd} in ${path.basename(t.dir)}`), ['cargo run in sub', 'cargo build in sub', 'cargo test in sub']);
  assert.deepEqual(makeTargets('a := b\nx::\n\ty\n'), ['x']);
});

test('file names are quoted for the shell', () => {
  assert.equal(quote("it's $(rm)", false), `'it'\\''s $(rm)'`);
  assert.equal(quote('a b&c', true), '"a b&c"');
  assert.equal(quote('a.py'), 'a.py');
  const dir = path.resolve('p');
  assert.match(withFile('x {file}', path.join(dir, '-rf.py'), dir), /^x "?\.[\\/]-rf\.py"?$/);
  assert.equal(withFile('x {file}', path.join(dir, '$&.py'), dir).includes('$&.py'), true);
});

test('places in the output of compilers and programs', () => {
  const dir = folder({ 'a.py': '', 'lib/b.py': '', 'm.c': '', 't.ts': '', 'with space.js': '', 'node_modules/x/i.js': '', Makefile: '' });
  const at = (...lines) => findPlaces(lines, dir).map((p) => `${path.relative(dir, p.file).replaceAll('\\', '/')}:${p.line}:${p.col}`);
  assert.deepEqual(at('Traceback (most recent call last):', `  File "${path.join(dir, 'a.py')}", line 9, in <module>`, '    f()', '  File "lib/b.py", line 2, in f', '  File "/usr/lib/python3/json.py", line 3, in g', 'ValueError: x'), ['lib/b.py:2:0', 'a.py:9:0']);
  assert.deepEqual(at('m.c:5:3: error: x', 'm.c:5:9: error: y', 'm.c:1:1: note: here', 't.ts(4,2): error TS1', 'Makefile:3: *** x'), ['m.c:5:2', 't.ts:4:1', 'Makefile:3:0']);
  assert.deepEqual(at(`    at f (${path.join(dir, 'with space.js')}:3:7)`, `    at g (${path.join(dir, 'node_modules/x/i.js')}:1:1)`, '    at node:internal/x.js:1:2'), ['with space.js:3:6']);
  assert.deepEqual(at(`${new URL(`file://${path.join(dir, 'with space.js').replaceAll('\\', '/').replace(/^(?=\w:)/, '/')}`)}:8:1`), ['with space.js:8:0']);
  assert.deepEqual(at('with space.js: line 4: nope: command not found'), ['with space.js:4:0']);
  assert.deepEqual(at('listening on localhost:3000 at 12:30:45', 'nothere.c:3:1: error'), []);
});

test('F5 runs the open file, F4 goes to the error, F5 runs the fixed file', async (t) => {
  const w = open(t, { 'app.js': "console.log('hello');\n\n  oops();\n" });
  w.app.openFile(w.file('app.js'));
  const d = w.app.curDoc();
  w.press(F5);
  assert.equal(w.app.focus, 'terminal');
  await w.ended();
  assert.match(w.text(), /hello/);
  assert.match(w.say(), /app\.js failed with code 1.*F4 goes to app\.js:3/);
  assert.equal(w.term().label, 'app.js !');
  w.press(F4);
  assert.deepEqual([w.app.focus, w.app.curDoc(), d.cy, d.cx], ['editor', d, 2, 2]);
  d.setText("console.log('fixed');\n");
  w.press(F5);
  assert.equal(d.dirty, false, 'saved first');
  await w.until(() => /fixed/.test(w.text()) && /finished after/.test(w.say()), 'second run');
  assert.equal(w.term().label, 'app.js ok');
  assert.equal(w.app.terms.filter((x) => x?.run).length, 1, 'same terminal');
  w.press('\r');
  assert.equal(w.app.focus, 'editor');
  w.press(F4);
  assert.match(w.say(), /no search results|names no place/);
});

test('several things to run: asks once, remembers, Ctrl+F5 asks again', async (t) => {
  const w = open(t, { 'package.json': JSON.stringify({ scripts: { start: 'node -e "console.log(6*7)"' } }), 'app.js': 'console.log("file")\n', 'README.md': '' });
  w.app.openFile(w.file('app.js'));
  w.press(F5);
  assert.deepEqual(w.app.palette.all.map((i) => i.label), ['the open file (app.js)', 'npm start', 'Another command ...']);
  w.press('\x1b[B', '\r');
  await w.ended();
  assert.match(w.text(), /^42/m);
  w.press(F5);
  assert.equal(w.app.palette, null, 'remembered');
  await w.ended();
  w.press(CTRL_F5, '\r');
  await w.until(() => /^file/m.test(w.text()), 'the file');
  await w.ended();
  w.app.openFile(w.file('README.md'));
  w.press(F5);
  await w.ended();
  assert.equal(w.app.lastRun.name, 'app.js', 'a README runs the last one again');
  w.press(CTRL_F5, '\x1b[A', '\r');
  for (const c of 'exit 3') w.press(c);
  w.press('\r');
  await w.ended();
  assert.match(w.say(), /exit 3 failed with code 3/);
});

test('a program that keeps running: Shift+F5 stops it, F5 asks', async (t) => {
  const w = open(t, { 'srv.js': "console.log('up ' + process.pid); setInterval(() => {}, 1000);\n" });
  w.app.openFile(w.file('srv.js'));
  w.press(F5);
  await w.until(() => /up \d+/.test(w.text()), 'started');
  const pid = Number(/up (\d+)/.exec(w.text())[1]);
  w.press(F5);
  assert.match(w.app.prompt.text, /srv\.js is still running/);
  w.press('n');
  process.kill(pid, 0);
  w.press(F5, 'y');
  await w.until(() => /up \d+/.test(w.text()) && !w.text().includes(`up ${pid}`), 'restarted');
  assert.throws(() => process.kill(pid, 0), 'the old one is gone');
  w.press(SHIFT_F5);
  await w.ended();
  assert.match(w.say(), /srv\.js stopped after/);
  w.press(SHIFT_F5);
  assert.match(w.say(), /nothing is running/);
});

test('F5 is left to a shell; the "run" setting is checked', (t) => {
  const w = open(t, { 'a.js': '' });
  const sent = [];
  w.app.terms[0] = { send: (s) => sent.push(s), scrollToBottom() {}, dispose() {}, label: 'sh' };
  w.app.termIdx = 0;
  w.app.panel = true;
  w.app.focus = 'terminal';
  w.press(F5);
  assert.deepEqual(sent, [F5]);
  assert.equal(normalize({ run: { py: 'x {file}' } }).cfg.run.py, 'x {file}');
  assert.equal(normalize({ run: { py: 3 } }).warnings.length, 1);
});
