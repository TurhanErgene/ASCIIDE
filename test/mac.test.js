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
