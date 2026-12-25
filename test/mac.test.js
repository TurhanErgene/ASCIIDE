import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { pbcopy, usesPbcopy } from '../src/pasteboard.js';
import { cleanName, sockPath } from '../src/session.js';

test('pbcopy is for a Mac in front of you, not one over SSH', () => {
  assert.equal(usesPbcopy('darwin', {}), true);
  assert.equal(usesPbcopy('darwin', { SSH_CONNECTION: '1 2 3 4' }), false);
  assert.equal(usesPbcopy('linux', {}), false);
  assert.equal(usesPbcopy('win32', {}), false);
});

test('a missing pbcopy does no harm', async () => {
  pbcopy('x', 'asciide-no-such-program');
  await new Promise((r) => setTimeout(r, 200));
});

// Only on a build machine: it would replace what you have copied.
test('the clipboard of a Mac gets every letter', { skip: process.platform !== 'darwin' || !process.env.CI }, async () => {
  const text = 'na\u00efve \u2713 \u{1f600}\nsecond line';
  pbcopy(text);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(execFileSync('pbpaste', { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }), text);
});

test('the longest session name can be listened on', async () => {
  const at = sockPath(`${cleanName('n'.repeat(80))}-99`);
  const s = net.createServer();
  await new Promise((ok, bad) => s.on('error', bad).listen(at, ok));
  await new Promise((r) => s.close(r));
});

test('Option that types signs: says once which setting makes it Alt', async () => {
  process.env.ASCIIDE_NO_LSP = '1';
  const { App } = await import('../src/app.js');
  const app = new App({ cwd: process.cwd(), input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.optionHint({ name: 't', ch: 't' });
  assert.equal(app.note, null);
  app.optionHint({ name: '†', ch: '†' });
  assert.match(app.note.text, /Use Option as Meta key/);
  assert.match(app.note.text, /Ctrl\+K, then the letter/);
  app.note = null;
  app.optionHint({ name: '†', ch: '†' });
  assert.equal(app.note, null);
});

test('signs of other keyboards count too, but not in text', async () => {
  const { isOptionSign } = await import('../src/input.js');
  for (const c of 'Ωéª') assert.ok(isOptionSign(c), c);
  assert.ok(!isOptionSign('é', true), 'é may be meant while typing');
  assert.ok(isOptionSign('Ω', true));
  assert.ok(!isOptionSign('t') && !isOptionSign(undefined));
});

// ---- Option as Alt, with the layout macOS reports

const SWEDISH = { id: 'com.apple.keylayout.Swedish-Pro', keys: [['e', 'E', 'é', 'É'], ['f', 'F', 'ƒ', '∫'], ['t', 'T', '†', '‡'], ['g', 'G', '¸', '¯'], ['o', 'O', 'œ', 'Œ'], ['s', 'S', 'ß', '∑'], ['2', '"', '@', '”'], ['8', '(', '[', '{'], ['ö', 'Ö', 'ø', 'Ø']] };

async function macApp(layout = SWEDISH, focus = 'terminal') {
  process.env.ASCIIDE_NO_LSP = '1';
  process.env.ASCIIDE_CONFIG = '/nonexistent/asciide-test.json';
  const { App } = await import('../src/app.js');
  const { parseOne } = await import('../src/input.js');
  const app = new App({ cwd: process.cwd(), input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.requestRender = () => {};
  const t = { sent: [], mouse: [], send(d) { this.sent.push(d); }, scrollToBottom() {}, scroll() {}, resize() {}, title: '', shellName: 'sh', label: 'sh' };
  app.terms[0] = t;
  app.selectTerminal(0);
  app.focus = focus;
  app.mac = true;
  app.setLayout(layout);
  return { app, t, press: (...s) => s.forEach((x) => app.onKey(parseOne(x, true).key)) };
}

test('Option+E goes to the explorer from a shell, though it types é', async () => {
  const { app, t, press } = await macApp();
  press('é');
  assert.equal(app.focus, 'explorer');
  assert.deepEqual(t.sent, []);
});

test('Option+T starts the terminal keys; signs Asciide has no key for are typed', async () => {
  const { app, t, press } = await macApp();
  press('@', '[', 'ß', 'É', 'ø', 'ö');
  assert.deepEqual(t.sent, ['@', '[', 'ß', 'É', 'ø', 'ö']);
  press('†');
  assert.equal(app.chord?.what, 'terminal');
});

test('Option+Right in a shell is the word key, not a search', async () => {
  const { app, t, press } = await macApp();
  press('\x1bb', '\x1bf', '\x1b[1;3D', '\x1b[1;3C');
  assert.deepEqual(t.sent, ['\x1bb', '\x1bf', '\x1bb', '\x1bf']);
  assert.ok(!app.searchOpen);
});

test('elsewhere Option+Right moves the focus, and ESC f is Alt+F once Option is Alt', async () => {
  const { app, press } = await macApp(SWEDISH, 'explorer');
  press('\x1bf');
  assert.ok(!app.searchOpen);
  assert.notEqual(app.focus, 'explorer');
  app.focus = 'explorer';
  press('\x1bw', '\x1b', '\x1bf');
  assert.ok(app.searchOpen);
});

test('"optionKeys": false types every sign, and other systems are left alone', async () => {
  const { app, t, press } = await macApp();
  app.cfg.optionKeys = false;
  app.setLayout(SWEDISH);
  press('é');
  assert.deepEqual(t.sent, ['é']);
  app.mac = false;
  press('\x1bf');
  assert.ok(app.searchOpen, 'ESC f is Alt+F on Windows and Linux');
});

test('layouts that write with Option keep their letters', async () => {
  const { optionSigns } = await import('../src/mackeys.js');
  const polish = { id: 'com.apple.keylayout.PolishPro', keys: [['e', 'E', 'ę', 'Ę'], ['t', 'T', '†', '‡']] };
  assert.deepEqual([...optionSigns(polish).keys()], ['†', '‡']);
  assert.ok(optionSigns(polish, true).has('ę'));
  const norwegian = { id: 'Norwegian', keys: [['o', 'O', 'ø', 'Œ'], ['ø', 'Ø', 'ö', 'Ö']] };
  assert.ok(!optionSigns(norwegian).has('ø'), 'a letter with a key of its own');
});

test('macOS tells what Option types', { skip: process.platform !== 'darwin' }, async () => {
  const { readLayout } = await import('../src/mackeys.js');
  const l = await readLayout();
  assert.ok(l?.id);
  assert.ok(l.keys.some(([k]) => k === 'e'));
});
