// Chord logic, driven in-process with parsed keys and a fake shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOne } from '../src/input.js';
import { App } from '../src/app.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const key = (s) => parseOne(s, true).key;

function fakeTerm(label) {
  return {
    label,
    shellName: label,
    title: '',
    appCursor: false,
    scrolledBack: 0,
    sent: [],
    send(d) {
      this.sent.push(d);
    },
    paste() {},
    scroll() {},
    scrollToBottom() {},
    resize() {},
    render(scr, r) {
      scr.text(r.x, r.y, `$ ${label}`);
    },
    cursor() {
      return { x: 2, y: 0 };
    },
    dispose() {},
  };
}

function makeApp(kbd) {
  const app = new App({ cwd: root, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.kbd = kbd;
  app.terms[0] = fakeTerm('one');
  app.terms[1] = fakeTerm('two');
  app.termIdx = 0;
  app.focus = 'terminal';
  app.openFile(path.join(root, 'package.json'));
  app.openHelp();
  app.selectTerminal(0);
  return app;
}

const press = (app, ...seqs) => seqs.forEach((s) => app.onKey(key(s)));

test('kitty: Ctrl+Shift+W then 2 switches to window 2', () => {
  const app = makeApp('kitty');
  press(app, '\x1b[119;6u');
  assert.equal(app.chord?.what, 'window');
  press(app, '2');
  assert.equal(app.focus, 'editor');
  assert.equal(app.winIdx, 1);
  assert.deepEqual(app.terms[0].sent, []);
});

test('kitty: Ctrl+Shift+T then 2 switches terminal', () => {
  const app = makeApp('kitty');
  press(app, '\x1b[116;6u', '2');
  assert.equal(app.focus, 'terminal');
  assert.equal(app.termIdx, 1);
});

test('kitty: plain Ctrl+W goes straight to the shell', () => {
  const app = makeApp('kitty');
  press(app, '\x1b[119;5u');
  assert.equal(app.chord, null);
  assert.deepEqual(app.terms[0].sent, ['\x17']);
});

test('legacy: Ctrl+T then a digit in a shell switches terminal', () => {
  const app = makeApp('legacy');
  press(app, '\x14', '2');
  assert.equal(app.termIdx, 1);
  assert.deepEqual(app.terms[0].sent, []);
});

test('legacy: Ctrl+W then a letter in a shell passes both keys through', () => {
  const app = makeApp('legacy');
  press(app, '\x17');
  assert.equal(app.chord?.what, 'window');
  press(app, 'x');
  assert.equal(app.chord, null);
  assert.deepEqual(app.terms[0].sent, ['\x17', 'x']);
  assert.equal(app.wins.filter(Boolean).length, 2, 'no window was closed');
});

test('legacy: Ctrl+W Ctrl+W then a letter deletes two words', () => {
  const app = makeApp('legacy');
  press(app, '\x17', '\x17', 'a');
  assert.deepEqual(app.terms[0].sent, ['\x17', '\x17', 'a']);
});

test('legacy: Ctrl+E stays with the shell, Alt+E opens the explorer', () => {
  const app = makeApp('legacy');
  press(app, '\x05');
  assert.equal(app.focus, 'terminal');
  assert.deepEqual(app.terms[0].sent, ['\x05']);
  press(app, '\x1be');
  assert.equal(app.focus, 'explorer');
  press(app, '\x1be');
  assert.equal(app.focus, 'terminal', 'pressing E again goes back');
});

test('Alt+W x closes the window; Esc cancels a chord', () => {
  const app = makeApp('legacy');
  press(app, '\x1bw', '2');
  press(app, '\x1bw', 'x');
  assert.equal(app.wins.filter(Boolean).length, 1);
  press(app, '\x1bt', '\x1b[27u');
  assert.equal(app.chord, null);
});

test('closing a dirty window asks first', () => {
  const app = makeApp('legacy');
  press(app, '\x1bw', '1');
  const doc = app.curDoc();
  doc.lines[0] = 'changed';
  doc.dirty = true;
  press(app, '\x1bw', 'x');
  assert.ok(app.prompt, 'prompt shown');
  press(app, '\x1b[27u');
  assert.equal(app.prompt, null);
  assert.equal(app.wins[0], doc, 'still open after cancel');
  press(app, '\x1bw', 'x', 'd');
  assert.equal(app.wins[0], null, 'discarded');
});

test('empty window slot only flashes a hint', () => {
  const app = makeApp('legacy');
  press(app, '\x1bw', '7');
  assert.equal(app.focus, 'terminal');
  assert.match(app.note.text, /window 7 is empty/);
});

test('every UI state renders without throwing, at any size', () => {
  for (const [w, h] of [[120, 40], [80, 24], [50, 16], [40, 12], [30, 8]]) {
    const app = makeApp('legacy');
    let out = '';
    app.output = { write: (s) => (out += s), columns: w, rows: h };
    app.scr.write = (s) => (out += s);
    app.scr.resize(w, h);
    const states = [
      () => {},
      () => press(app, '\x1bt'),
      () => press(app, '\x1b'),
      () => press(app, '\x1bw'),
      () => press(app, '\x1b[27u', '\x1bp', 'w', 'i', 'n'),
      () => press(app, '\x1b[27u', '\x1bq'),
      () => press(app, 'n', '\x1bt', 'm'),
      () => press(app, '\x1bt', 'h'),
      () => press(app, '\x1be', 'j', 'j', 'l'),
      () => app.toggleSidebar(),
      () => press(app, '\x1bw', '2', '\x1b[6~', '\x1b[1;5F'),
      () => press(app, '\x1bt', 'x', '\x1bt', 'x'),
    ];
    for (const s of states) {
      s();
      app.renderNow();
    }
    assert.ok(out.length > 0, `rendered at ${w}x${h}`);
    assert.ok(!/[^\x00-\x7f]/.test(out.replace(/\x1b\[[0-9;?<>]*[a-zA-Z]/g, '')), `chrome is pure ASCII at ${w}x${h}`);
  }
});
