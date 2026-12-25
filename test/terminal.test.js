// What a program inside a terminal pane gets: exact keys, the mouse, its own
// environment. Uses a real pseudo-terminal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeForPty, parseOne } from '../src/input.js';
import { TermSession, shellEnv } from '../src/terminal.js';

function session(exact = true) {
  const t = new TermSession({ cols: 40, rows: 10, cwd: process.cwd(), onUpdate() {}, onExit() {}, exactKeys: () => exact });
  const sent = [];
  t.send = (d) => sent.push(d);
  return { t, sent, write: (s) => new Promise((r) => t.term.write(s, r)) };
}

test('Shift+Enter stays apart from Enter for a program that asked for exact keys', async () => {
  const { t, sent, write } = session();
  const k = parseOne('\x1b[13;2u', true).key;
  try {
    await write('\x1b[?u');
    assert.ok(sent.includes('\x1b[?0u'));
    assert.equal(encodeForPty(k, { kitty: t.kitty }), '\r');
    await write('\x1b[>1u\x1b[?u');
    assert.ok(sent.includes('\x1b[?1u'));
    assert.equal(encodeForPty(k, { kitty: t.kitty }), '\x1b[13;2u');
    assert.equal(encodeForPty(parseOne('\x1b[27;2;13~', true).key, { kitty: t.kitty }), '\x1b[13;2u');
    await write('\x1b[?1049h');
    assert.equal(t.kitty, false, 'the full screen has its own');
    await write('\x1b[=1u');
    assert.equal(t.kitty, true);
    await write('\x1b[?1049l\x1b[<u');
    assert.equal(t.kitty, false);
    await write('\x1b[<5u\x1b[<u');
    assert.equal(t.kitty, false, 'too many pops do no harm');
  } finally {
    t.dispose();
  }
});

test('no exact keys are promised when the outer terminal has none', async () => {
  const { t, sent, write } = session(false);
  await write('\x1b[?u');
  assert.ok(!sent.some((s) => s.endsWith('u')));
  t.dispose();
});

test('the wheel goes to a program that takes the mouse or fills the screen', async () => {
  const { t, sent, write } = session();
  try {
    await write('\x1b[?1049h');
    sent.length = 0;
    t.wheel(-1, 0, 0);
    await write('\x1b[?1000h\x1b[?1006h');
    t.wheel(1, 4, 2);
    assert.deepEqual(sent, ['\x1b[A\x1b[A\x1b[A', '\x1b[<65;5;3M']);
  } finally {
    t.dispose();
  }
});

test('programs are told they run in Asciide, not in the terminal around it', () => {
  const e = shellEnv({ PATH: '/bin', TERM_PROGRAM: 'iTerm.app', TERM_PROGRAM_VERSION: '3', ITERM_SESSION_ID: 'x', KITTY_WINDOW_ID: '1', TERM_SESSION_ID: 'y' });
  assert.equal(e.TERM_PROGRAM, 'Asciide');
  assert.equal(e.PATH, '/bin');
  assert.ok(!e.ITERM_SESSION_ID && !e.KITTY_WINDOW_ID && !e.TERM_SESSION_ID && e.TERM_PROGRAM_VERSION !== '3');
});
