// Option, the wheel and exact keys on the way to a program such as Claude Code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.ASCIIDE_CONFIG = path.join(os.tmpdir(), `asciide-test-${process.pid}-none.json`);
process.env.ASCIIDE_NO_LSP = '1';
const { App } = await import('../src/app.js');
const { parseOne, encodeForPty } = await import('../src/input.js');
const { macColumns, macNames, macTerminal, onMac, optionSigns, readLayout } = await import('../src/mackeys.js');
const { buildBindings, normalizeKey } = await import('../src/keybindings.js');
const { TermSession, shellEnv } = await import('../src/terminal.js');

const SWEDISH = { id: 'com.apple.keylayout.Swedish-Pro', keys: [['e', 'E', 'é', 'É'], ['f', 'F', 'ƒ', '∫'], ['t', 'T', '†', '‡'], ['a', 'A', '', '◊'], ['8', '(', '[', '{'], ['2', '"', '@', '”'], ['å', 'Å', '˙', '˚'], ['s', 'S', 'ß', '∑']] };

function makeApp(mac = true, layout = SWEDISH) {
  const app = new App({ cwd: process.cwd(), input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.mac = mac;
  if (layout) app.setLayout(layout);
  const sent = [];
  app.terms[0] = { sent, title: '', send: (d) => sent.push(d), scrollToBottom() {}, resize() {} };
  app.termIdx = 0;
  app.focus = 'terminal';
  return { app, sent };
}
const press = (app, ...seqs) => seqs.forEach((s) => app.onKey(parseOne(s, true).key));

test('signs of the layout: only letters, none that a key types without Option', () => {
  const m = optionSigns(SWEDISH);
  assert.deepEqual(m.get('é'), { name: 'e', shift: false });
  assert.deepEqual(m.get('∫'), { name: 'f', shift: true });
  for (const c of '@[{å˙') assert.ok(!m.has(c), c);
  assert.ok(!optionSigns({ id: 'x', keys: [['o', 'O', 'ø', 'Ø'], ['ø', 'Ø', 'ö', 'Ö']] }).has('ø'), 'Norwegian ø is a key');
});

test('Polish keeps its letters, unless asked', () => {
  const pl = { id: 'com.apple.keylayout.PolishPro', keys: [['e', 'E', 'ę', 'Ę'], ['t', 'T', '†', '‡']] };
  assert.deepEqual([...optionSigns(pl).keys()], ['†', '‡']);
  assert.ok(optionSigns(pl, true).has('ę'));
});

test('Option+E in a shell opens the explorer; other signs are typed', () => {
  const { app, sent } = makeApp();
  press(app, '@', '[', 'ß', 'å');
  assert.deepEqual(sent, ['@', '[', 'ß', 'å']);
  press(app, 'é');
  assert.equal(app.focus, 'explorer');
  assert.equal(sent.length, 4);
});

test('"optionKeys": false, or no Mac: é is é', () => {
  const { app, sent } = makeApp();
  app.cfg.optionKeys = false;
  app.setLayout(SWEDISH);
  press(app, 'é');
  const other = makeApp(false, null);
  press(other.app, 'é');
  assert.deepEqual([sent, other.sent], [['é'], ['é']]);
});

test('Option+Left / Right in a shell on a Mac go by word, in every terminal app', () => {
  const { app, sent } = makeApp();
  press(app, '\x1bb', '\x1bf', '\x1b[1;3D', '\x1b[1;3C');
  assert.deepEqual(sent, ['\x1bb', '\x1bf', '\x1bb', '\x1bf']);
  assert.equal(app.searchOpen, false);
});

test('outside a shell they move the focus; with Option as Alt, ESC f searches', () => {
  const { app } = makeApp();
  app.focus = 'editor';
  press(app, '\x1bb');
  assert.equal(app.focus, 'explorer');
  press(app, '\x1bf');
  assert.notEqual(app.focus, 'explorer');
  assert.equal(app.searchOpen, false);
  app.focus = 'editor';
  press(app, '\x1bz', '\x1bf');
  assert.equal(app.searchOpen, true);
});

test('elsewhere ESC f stays Alt+F', () => {
  const { app } = makeApp(false, null);
  press(app, '\x1bf');
  assert.equal(app.searchOpen, true);
});

test('exact keys go on to a program that asked for them', () => {
  const k = parseOne('\x1b[13;2u').key;
  assert.equal(encodeForPty(k), '\r');
  assert.equal(encodeForPty(k, { kitty: true }), '\x1b[13;2u');
  assert.equal(encodeForPty(parseOne('\x1b[27;2;13~').key, { kitty: true }), '\x1b[13;2u');
});

test('programs do not take us for the terminal around us', () => {
  const e = shellEnv({ PATH: '/bin', TERM_PROGRAM: 'iTerm.app', TERM_PROGRAM_VERSION: '3', ITERM_SESSION_ID: 'x', KITTY_WINDOW_ID: '1' });
  assert.equal(e.TERM_PROGRAM, 'Asciide');
  assert.equal(e.PATH, '/bin');
  assert.ok(!('ITERM_SESSION_ID' in e) && !('KITTY_WINDOW_ID' in e) && e.TERM_PROGRAM_VERSION !== '3');
});

test('a pane answers for exact keys, and gives the wheel to who wants it', { skip: process.platform === 'win32' }, async () => {
  const t = new TermSession({ cols: 40, rows: 10, cwd: process.cwd(), onUpdate() {}, onExit() {}, exactKeys: () => true, run: { name: 'x', cmd: 'sleep 5' } });
  const sent = [];
  t.send = (d) => sent.push(d);
  const write = (s) => new Promise((r) => t.term.write(s, r));
  try {
    await write('\x1b[>1u\x1b[?u');
    assert.equal(t.kitty, true);
    await write('\x1b[<u\x1b[?u');
    assert.equal(t.kitty, false);
    assert.deepEqual(sent.splice(0), ['\x1b[?1u', '\x1b[?0u']);
    t.wheel(-1, 0, 0);
    assert.deepEqual(sent, [], 'a shell: our own history');
    await write('\x1b[?1049h');
    t.wheel(1, 0, 0);
    assert.deepEqual(sent.splice(0), ['\x1b[B\x1b[B\x1b[B']);
    await write('\x1b[?1000h\x1b[?1006h');
    t.wheel(-1, 4, 2);
    t.sendMouse(0, 4, 2, true);
    assert.deepEqual(sent, ['\x1b[<64;5;3M', '\x1b[<0;5;3m']);
  } finally {
    t.dispose();
  }
});

test('macOS tells its layout', { skip: !onMac() }, async () => {
  const l = await readLayout();
  assert.ok(l?.id && l.keys.length > 40);
  assert.ok(l.keys.some(([a]) => a === 'e' || a));
});

test('ESC f is Option+Right only in terminal apps that send it so', () => {
  assert.equal(macTerminal('darwin', { TERM_PROGRAM: 'Apple_Terminal' }), 'Apple_Terminal');
  assert.equal(macTerminal('darwin', { SSH_TTY: '/dev/x' }), false);
  assert.equal(macTerminal('linux', {}), false);
  for (const [name, search] of [['Apple_Terminal', false], ['iTerm.app', true]]) {
    const { app } = makeApp(true, null);
    app.useMac(name);
    for (const focus of ['explorer', 'terminal']) {
      app.searchOpen = false;
      app.focus = focus;
      press(app, '\x1bf');
      assert.equal(app.searchOpen, search, `${name}, ${focus}`);
    }
  }
});

test('Windows programs get classic keys: its console drops the exact ones', () => {
  const { app } = makeApp(false, null);
  app.kbd = 'kitty';
  assert.equal(app.exactKeys('win32'), false);
  assert.equal(app.exactKeys('linux'), true);
  const sent = [];
  app.terms[0].send = (d) => sent.push(d);
  app.terms[0].kitty = true;
  app.exactKeys = () => false;
  press(app, '\x1b[99;5u');
  assert.deepEqual(sent, ['\x03']);
});

test('keys are called what a Mac calls them, and only there', () => {
  assert.equal(macNames('Alt+T  Shift+Alt+F  Ctrl+G  Alt+\u0001T'), 'Alt+T  Shift+Alt+F  Ctrl+G  Alt+\u0001T');
  assert.equal(macNames('Alt+PgDn, Ctrl+PgUp/Dn, PgUp / PgDn, PageUp'), 'fn+Alt+Down, fn+Ctrl+Up/Down, fn+Up/Down, fn+Up');
  assert.equal(macNames('Shift+PgUp / Shift+PgDn scrollback'), 'fn+Shift+Up/Down scrollback');
  assert.equal(macColumns('  Ctrl+PgUp      explorer   x'), '  fn+Ctrl+Up     explorer   x');
  const { app } = makeApp(true);
  const keysOf = (what) => app.commands().find((c) => c.label.startsWith(what)).keys;
  assert.equal(keysOf('View: Explorer'), 'Alt+E');
  assert.equal(keysOf('Edit: Go 20 lines down'), 'fn+Alt+Down');
  app.openHelp();
  const help = app.curDoc().lines.join('\n');
  assert.match(help, /fn\+Alt\+Up\/Down 20 lines/);
  assert.doesNotMatch(help, /Option\+|PgUp|PgDn|\bDel\b/);
  assert.match(help, /rename {2,}d {2,}delete \(asks first\)/);
  app.mac = false;
  assert.equal(keysOf('View: Explorer'), 'Alt+E');
  assert.equal(keysOf('Edit: Go 20 lines up'), 'Alt+PgUp');
});

test('"Option+M" in the settings is Alt+M', () => assert.equal(normalizeKey('Option+Shift+M'), 'alt+shift+m'));

test('the status bar of the editor names Ctrl+G, and drops others when narrow', () => {
  const { app } = makeApp(true);
  app.openFile(path.resolve('package.json'));
  app.focus = 'editor';
  const bar = (w) => (app.scr.resize(w, 30), app.scr.clear(), app.drawStatus(w, 30), app.scr.ch.slice(29 * w).join(''));
  assert.match(bar(150), /Ctrl\+G line .*Alt\+1-9 window .*Ctrl\+B side F1 cmds/);
  for (const w of [120, 100]) assert.match(bar(w), /Ctrl\+G line .*F1 cmds/, `${w} wide`);
  assert.doesNotMatch(bar(100), /side/);
});

test('F1 finds the ways to move by lines', () => {
  const { app } = makeApp(false);
  app.openFile(path.resolve('src/app.js'));
  const run = (what) => app.commands().find((c) => c.label.startsWith(what)).run();
  run('Edit: Go 20 lines down');
  assert.equal(app.curDoc().cy, 20);
  assert.equal(app.focus, 'editor');
  run('Edit: Go 20 lines up');
  assert.equal(app.curDoc().cy, 0);
  run('Edit: Go to line');
  assert.equal(app.textIn.label, 'go to line');
});

test('Apple\'s Terminal: only keys that get through are shown, and they work', () => {
  const { app } = makeApp(true);
  const shown = (what) => app.commands().find((c) => c.label.startsWith(what)).keys;
  assert.equal(shown('Edit: Move the line up'), 'Alt+Up');
  app.macApp = 'Apple_Terminal';
  app.applyKeys();
  assert.equal(shown('Edit: Move the line up'), 'Ctrl+K Up');
  assert.equal(shown('Edit: Go 20 lines down'), 'Ctrl+K fn+Down');
  assert.match(app.focusHints('Alt+', (w) => w), /next/);
  assert.doesNotMatch(app.focusHints('Alt+', (w) => w), /switch/);
  app.openFile(path.resolve('src/app.js'));
  app.focus = 'editor';
  const d = app.curDoc();
  press(app, '\x0b', '\x1b[6~');
  assert.equal(d.cy, 20);
  press(app, '\x0b', '\x1b[5~');
  const [one, two] = d.lines;
  press(app, '\x0b', '\x1b[B');
  assert.deepEqual(d.lines.slice(0, 2), [two, one]);
  press(app, '\x0b', '\x1b[A');
  assert.deepEqual(d.lines.slice(0, 2), [one, two]);
});

function editing(t, { mac = true, kbd = 'legacy', keys = {} } = {}) {
  const { app } = makeApp(mac);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-line-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one two three\nsecond\n');
  app.openPath(path.join(dir, 'a.txt'));
  app.bindings = buildBindings(keys).map;
  app.kbd = kbd;
  const d = app.curDoc();
  const from = (cx, ...seqs) => {
    [d.cy, d.cx, d.anchor] = [0, cx, null];
    app.focus = 'editor';
    press(app, ...seqs);
    return d.cx;
  };
  return { app, d, from };
}

test('Cmd+Left / Right: start and end of the line, with Shift selecting', (t) => {
  const { app, d, from } = editing(t);
  assert.equal(from(5, '\x1b[1;9D'), 0);
  assert.equal(from(5, '\x1b[1;9C'), 13);
  assert.equal(d.selRange(), null);
  assert.equal(from(5, '\x1b[1;10C'), 13);
  assert.deepEqual(d.selRange(), { a: { cy: 0, cx: 5 }, b: { cy: 0, cx: 13 } });
  assert.equal(app.focus, 'editor');
});

test('Cmd+Left as Ctrl+A: only where a real Ctrl+A comes in another form', (t) => {
  const exact = editing(t, { kbd: 'kitty' });
  assert.equal(exact.from(5, '\x01'), 0);
  assert.equal(exact.d.selRange(), null, 'nothing is selected');
  assert.equal(exact.from(5, '\x05'), 13);
  assert.equal(exact.app.focus, 'editor');
  exact.from(5, '\x1b[97;5u');
  assert.equal(exact.d.selRange().b.cy, 2, 'the real Ctrl+A still selects all');
  exact.from(5, '\x1b[101;5u');
  assert.equal(exact.app.focus, 'explorer', 'the real Ctrl+E is still the explorer');
  for (const o of [{}, { mac: false, kbd: 'kitty' }]) {
    const w = editing(t, o);
    w.from(5, '\x01');
    assert.equal(w.d.selRange()?.b.cy, 2, `as before: ${JSON.stringify(o)}`);
  }
});

test('Cmd+Left in a shell is the Ctrl+A it knows', () => {
  const { app, sent } = makeApp();
  press(app, '\x1b[1;9D', '\x1b[1;9C');
  assert.deepEqual(sent, ['\x01', '\x05']);
});

test('Mac style: asked at the first Option+arrow in the editor, and only there', (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-style-')), 'config.json');
  const was = process.env.ASCIIDE_CONFIG;
  process.env.ASCIIDE_CONFIG = file;
  t.after(() => (process.env.ASCIIDE_CONFIG = was));
  const { app, from } = editing(t);
  app.applyKeys();
  assert.equal(from(8, '\x1b[1;3D'), 8, 'it asks first');
  assert.match(app.prompt.text, /Option\+Left/);
  press(app, 'y');
  assert.equal(app.prompt, null);
  assert.equal(app.curDoc().cx, 4, 'and then does it');
  assert.match(fs.readFileSync(file, 'utf8'), /"macStyle": true/);
  assert.equal(from(8, '\x01'), 0);
  assert.equal(from(8, '\x1b[1;4D'), 4);
  assert.equal(app.curDoc().selText(), 'two ');
  app.focus = 'terminal';
  press(app, '\x01');
  assert.deepEqual(app.terms[0].sent, ['\x01'], 'a shell keeps its keys');
  app.setMacStyle(false);
  from(8, '\x1b[1;3D');
  assert.equal(app.focus, 'explorer');
  assert.equal(app.prompt, null, 'never asked again');
  from(8, '\x01');
  assert.ok(app.curDoc().selRange());
});

test('Mac style is not for other keyboards', (t) => {
  const { app, from } = editing(t, { mac: false });
  from(8, '\x1b[1;3D');
  assert.equal(app.prompt, null);
  assert.equal(app.focus, 'explorer');
  app.cfg.macStyle = true;
  app.applyKeys();
  from(8, '\x01');
  assert.ok(app.curDoc().selRange());
});
