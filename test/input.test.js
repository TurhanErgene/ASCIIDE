import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOne, createInputParser, encodeForPty } from '../src/input.js';

const one = (s) => parseOne(s, true).key;

test('legacy Ctrl+T is ambiguous with Ctrl+Shift+T', () => {
  const k = one('\x14');
  assert.equal(k.name, 't');
  assert.equal(k.ctrl, true);
  assert.equal(k.shift, false);
  assert.equal(k.legacy, true);
});

test('kitty protocol reports Ctrl+Shift+T exactly', () => {
  const k = one('\x1b[116;6u');
  assert.deepEqual([k.name, k.ctrl, k.shift, k.alt, k.enhanced], ['t', true, true, false, true]);
});

test('modifyOtherKeys reports Ctrl+Shift+W exactly', () => {
  const k = one('\x1b[27;6;119~');
  assert.deepEqual([k.name, k.ctrl, k.shift], ['w', true, true]);
});

test('Alt+T arrives as ESC t', () => {
  const k = one('\x1bt');
  assert.deepEqual([k.name, k.alt, k.ctrl, k.ch], ['t', true, false, undefined]);
});

test('arrows, modifiers and tilde keys', () => {
  assert.equal(one('\x1b[A').name, 'up');
  const cl = one('\x1b[1;5D');
  assert.deepEqual([cl.name, cl.ctrl], ['left', true]);
  assert.equal(one('\x1b[5~').name, 'pageup');
  const sp = one('\x1b[6;2~');
  assert.deepEqual([sp.name, sp.shift], ['pagedown', true]);
  assert.equal(one('\x1bOP').name, 'f1');
  assert.equal(one('\x1b[[A').name, 'f1');
});

test('uppercase letters carry shift', () => {
  const k = one('T');
  assert.deepEqual([k.name, k.shift, k.ch], ['t', true, 'T']);
});

test('terminal replies are flagged as responses', () => {
  const kf = one('\x1b[?1u');
  assert.equal(kf.name, '@kitty-flags');
  assert.equal(kf.response, true);
  assert.equal(one('\x1b[?62;22c').name, '@da1');
});

test('lone escape waits, then resolves to Escape', async () => {
  assert.equal(parseOne('\x1b', false), null);
  const keys = [];
  const p = createInputParser((k) => keys.push(k), { escTimeout: 5 });
  p.feed('\x1b');
  assert.equal(keys.length, 0);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(keys[0].name, 'escape');
});

test('split escape sequences are reassembled', () => {
  const keys = [];
  const p = createInputParser((k) => keys.push(k));
  p.feed('\x1b[1;');
  p.feed('5A');
  p.destroy();
  assert.deepEqual([keys[0].name, keys[0].ctrl], ['up', true]);
});

test('bracketed paste is one event', () => {
  const keys = [];
  const p = createInputParser((k) => keys.push(k));
  p.feed('\x1b[200~line 1\nline 2\x1b[201~x');
  assert.equal(keys[0].name, 'paste');
  assert.equal(keys[0].text, 'line 1\nline 2');
  assert.equal(keys[1].name, 'x');
});

test('enhanced keys are re-encoded the classic way for shells', () => {
  assert.equal(encodeForPty(one('\x1b[119;5u')), '\x17'); // Ctrl+W
  assert.equal(encodeForPty(one('\x1b[116;3u')), '\x1bt'); // Alt+T
  assert.equal(encodeForPty(one('\x1b[27u')), '\x1b'); // Escape
  assert.equal(encodeForPty(one('\x1b[97;6u')), '\x01'); // Ctrl+Shift+A
});

test('arrows switch to SS3 in application cursor mode', () => {
  assert.equal(encodeForPty(one('\x1b[A'), { appCursor: true }), '\x1bOA');
  assert.equal(encodeForPty(one('\x1b[A'), { appCursor: false }), '\x1b[A');
  assert.equal(encodeForPty(one('\x1b[1;5A'), { appCursor: true }), '\x1b[1;5A');
});
