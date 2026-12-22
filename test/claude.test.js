import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-claude-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { ready, reference } = await import('../src/claude.js');
const { normalize } = await import('../src/config.js');

const RULE = '─'.repeat(40);
const BOX = [' Welcome', RULE, '❯  ', RULE, '  ? for shortcuts'];
const TRUST = [RULE, ' Accessing workspace:', '', ' ❯ 1. Yes, I trust this folder', '   2. No, exit'];

function world(files = { 'a.txt': 'one\ntwo\nthree\n' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-claude-'));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.cfg.claude = ['claude'];
  const started = [];
  app.makeTerm = (o) => {
    const t = { tool: o.tool, label: o.tool?.name || 'sh', exited: false, bracketed: true, lines: BOX, got: '', screenLines() { return this.lines; }, scrollToBottom() {}, paste(s) { this.got += s; }, dispose() {} };
    started.push(t);
    return t;
  };
  const parse = createInputParser((k) => app.onKey(k));
  app.openPath(path.join(dir, 'a.txt'));
  return { dir, app, started, d: app.curDoc(), press: (...s) => s.forEach((x) => parse.feed(x)), say: () => app.note?.text || '', file: (n) => path.join(dir, n) };
}

test('a place in a file, as Claude Code writes it', () => {
  const p = (cy, cx) => ({ cy, cx });
  assert.equal(reference('src/a.js', null), '@src/a.js ');
  assert.equal(reference('src/a.js', { a: p(2, 0), b: p(8, 3) }), '@src/a.js#L3-9 ');
  assert.equal(reference('src/a.js', { a: p(2, 0), b: p(3, 0) }), '@src/a.js#L3 ', 'the line the selection only touches is left out');
  assert.equal(reference('my file.js', { a: p(0, 1), b: p(0, 2) }), '@"my file.js#L1" ');
});

test('its input box is told apart from its questions', () => {
  assert.ok(ready(BOX));
  assert.ok(ready(['╭──────────────╮', '│ > Try "fix it" │', '╰──────────────╯']));
  assert.ok(!ready(TRUST));
  assert.ok(!ready([RULE, ' ❯ 2. Dark mode']));
  assert.ok(!ready(['', '']));
});

test('Ctrl+K A: saves, opens it once, and puts the lines into the prompt', () => {
  const w = world();
  w.press('x', '\x1b[1;2B', '\x0b', 'a');
  assert.equal(fs.readFileSync(w.file('a.txt'), 'utf8'), 'xone\ntwo\nthree\n');
  assert.equal(w.started.length, 1);
  assert.equal(w.started[0].got, '@a.txt#L1-2 ');
  assert.equal(w.app.focus, 'terminal');
  w.app.focusEditor();
  w.d.anchor = null;
  w.press('\x0b', 'a');
  assert.equal(w.started.length, 1, 'the running one is used again');
  assert.equal(w.started[0].got, '@a.txt#L1-2 @a.txt ');
});

test('it waits for the prompt, and gives up when the program ends', async () => {
  const w = world();
  const make = w.app.makeTerm;
  w.app.makeTerm = (o) => Object.assign(make(o), { lines: TRUST });
  w.press('\x0b', 'a');
  const [t] = w.started;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(t.got, '');
  t.lines = BOX;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(t.got, '@a.txt ');
});

test('a file with a secret: asks first', () => {
  const w = world();
  w.app.explorer.secrets = { has: () => true };
  w.press('\x0b', 'a');
  assert.match(w.app.prompt.text, /holds a SECRET/);
  w.press('n');
  assert.equal(w.started.length, 0);
  w.press('\x0b', 'a', 'y');
  assert.equal(w.started[0].got, '@a.txt ');
});

test('settings: off, a command of your own, nonsense', () => {
  assert.equal(normalize({ claude: false }).cfg.claude, false);
  assert.deepEqual(normalize({ claude: ['x', '-y'] }).cfg.claude, ['x', '-y']);
  assert.match(normalize({ claude: 'x' }).warnings[0], /"claude" must be/);
  const w = world();
  w.app.cfg.claude = false;
  w.press('\x0b', 'a');
  assert.match(w.say(), /turned off/);
  assert.equal(w.started.length, 0);
});

test('windows follow files changed on disk; unsaved text is kept', () => {
  const w = world();
  const write = (t, s) => (fs.writeFileSync(w.file('a.txt'), t), fs.utimesSync(w.file('a.txt'), s, s));
  w.app.followDisk();
  assert.equal(w.d.rev, 0, 'nothing happened');
  w.d.cy = 2;
  write('one\nTWO\nthree\n', 2e9);
  w.app.followDisk();
  assert.deepEqual([w.d.lines[1], w.d.dirty, w.d.cy], ['TWO', false, 2]);
  w.press('\x1a');
  assert.equal(w.d.lines[1], 'two', 'Ctrl+Z brings the old text back');
  write('one\nthird\n', 2e9 + 5);
  w.app.followDisk();
  assert.equal(w.d.lines[1], 'two');
  assert.match(w.say(), /a\.txt changed on disk too; your unsaved text was kept/);
  w.app.note = null;
  w.app.followDisk();
  assert.equal(w.app.note, null, 'said once');
  w.press('\x13');
  w.app.followDisk();
  assert.equal(w.app.note.error, false, 'our own save is not news');
  fs.rmSync(w.file('a.txt'));
  w.app.followDisk();
  assert.ok(w.app.curDoc(), 'the window of a deleted file stays');
});
