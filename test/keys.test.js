import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_NO_LSP = '1';
const CONF = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-keys-cfg-')), 'config.json');
process.env.ASCIIDE_CONFIG = CONF;
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { TEMPLATE, loadConfig, normalize, parseJsonc, setIn } = await import('../src/config.js');
const { buildBindings, lookup } = await import('../src/keybindings.js');
const { losers, rebind, writeKeys } = await import('../src/keys.js');

function world(conf = null, lines = 200) {
  if (conf === null) fs.rmSync(CONF, { force: true });
  else fs.writeFileSync(CONF, conf);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-keys-'));
  fs.writeFileSync(path.join(dir, 'a.js'), Array.from({ length: lines }, (_, i) => `line${i + 1}`).join('\n'));
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.applyConfig(loadConfig(), true);
  const parse = createInputParser((k) => app.onKey(k));
  app.openPath(path.join(dir, 'a.js'));
  const press = (...s) => s.forEach((x) => parse.feed(x));
  const pick = (q) => press('\x0b', '\x13', ...q, '\r'); // Ctrl+K Ctrl+S, filter, Enter
  return { app, d: app.curDoc(), press, pick, say: () => app.note?.text || '', ask: () => app.prompt?.text || '', saved: () => parseJsonc(fs.readFileSync(CONF, 'utf8')) };
}
const [ESC, ENTER, BACK, DEL, ALTM, ALTU, CTRLP, CTRLK] = ['\x1b', '\r', '\x7f', '\x1b[3~', '\x1bm', '\x1bu', '\x10', '\x0b'];
const done = (w) => (assert.equal(w.app.palette?.title, 'CHANGE A KEY'), w.app.palette = null);

test('a new key works at once, is saved, and shows in the lists', () => {
  const w = world();
  w.pick('delete line');
  assert.match(w.ask(), /^Delete line\(s\): press the new key/);
  w.press(ALTM);
  assert.match(w.ask(), /^Alt\+M {3}Enter use it/);
  w.press(ENTER);
  assert.match(w.say(), /Delete line\(s\): Alt\+M/);
  assert.equal(w.app.palette.items[w.app.palette.sel].keys, 'Alt+M');
  done(w);
  w.press(ALTM);
  assert.equal(w.d.lines[0], 'line2');
  assert.equal(w.saved().keybindings['alt+m'], 'editor.deleteLine');
  assert.equal(w.saved().keybindings['ctrl+shift+k'], null);
  assert.match(fs.readFileSync(CONF, 'utf8'), /\/\/ Asciide settings/, 'the comments stay');
  assert.deepEqual(loadConfig().warnings, []);
  const again = buildBindings(loadConfig().cfg.keybindings).map;
  assert.deepEqual(lookup(again, { name: 'm', alt: true }), ['editor.deleteLine']);
});

test('a taken key says what it takes; two keys in a row', () => {
  const w = world();
  w.pick('delete line');
  w.press(CTRLP);
  assert.match(w.ask(), /^Ctrl\+P \(taken from "Open a file by name"\)/);
  w.press(BACK);
  assert.match(w.ask(), /press the new key/);
  w.press(CTRLK);
  assert.match(w.ask(), /^Ctrl\+K starts \d+ two-key shortcuts: press the second key/);
  w.press(ENTER);
  assert.ok(w.app.prompt, 'not usable alone');
  w.press('y');
  assert.match(w.ask(), /^Ctrl\+K Y {3}Enter/);
  w.press(ENTER);
  done(w);
  w.press(CTRLK, 'y');
  assert.equal(w.d.lines[0], 'line2');
});

test('keys that would break typing or the global letters are refused', async () => {
  const w = world();
  w.pick('delete line');
  w.press('x');
  assert.match(w.ask(), /^X is needed for typing/);
  w.press(ENTER);
  assert.ok(w.app.prompt);
  w.press('\x1bg');
  assert.match(w.ask(), /^Alt\+G is for "Git view"/);
  w.press('\x13');
  assert.match(w.ask(), /^Ctrl\+S \(taken from "save"\)/);
  w.press(ESC);
  await new Promise((r) => setTimeout(r, 150)); // a lone Esc could be the start of a longer key
  assert.equal(w.app.prompt, null);
  assert.ok(!fs.existsSync(CONF), 'nothing was written');
});

test('no key, the original back, everything back', () => {
  const w = world('{\n  // mine\n  "tabSize": 2,\n  "keybindings": { "Ctrl+Shift+D": "editor.copyLineDown" /* dup */ }\n}\n');
  w.pick('delete line');
  w.press(DEL);
  done(w);
  assert.match(w.say(), /has no key now/);
  assert.match(fs.readFileSync(CONF, 'utf8'), /"Ctrl\+Shift\+D": "editor.copyLineDown" \/\* dup \*\//);
  w.press(CTRLK, CTRLK);
  assert.equal(w.d.lines[0], 'line1');
  w.pick('delete line');
  w.press(BACK);
  done(w);
  w.press(CTRLK, CTRLK);
  assert.equal(w.d.lines[0], 'line2');
  w.pick('put all keys');
  assert.match(w.ask(), /^Put all keys back/);
  w.press('y');
  done(w);
  assert.deepEqual(w.saved(), { keys: {}, tabSize: 2, keybindings: {} });
  assert.match(fs.readFileSync(CONF, 'utf8'), /\/\/ mine/);
});

test('the Alt letters', () => {
  const w = world();
  w.pick('git view');
  assert.match(w.ask(), /^Git view: press the new letter for Alt\+G/);
  w.press('e');
  assert.match(w.ask(), /^Alt\+E is for "Explorer"/);
  w.press('j');
  assert.match(w.ask(), /^Alt\+J is for "Go to a function or class/);
  w.press('u');
  done(w);
  assert.equal(w.saved().keys.git, 'u');
  assert.equal(w.saved().keys.terminal, 't');
  w.press(ALTU);
  assert.equal(w.app.sideView, 'git');
});

test('a key shared by context keeps its other half', () => {
  const { map } = buildBindings();
  assert.deepEqual(losers(map, 'editor.jumpUp', 'alt+up'), ['editor.moveLineUp']);
  assert.deepEqual(rebind(map, 'editor.moveLineUp', ['alt+m']), [['alt+up', ['focus.up']], ['alt+m', ['editor.moveLineUp']]]);
  assert.deepEqual(rebind(map, 'editor.jumpUp', ['alt+up']), [['ctrl+k up', null], ['ctrl+k pageup', null], ['alt+pageup', null], ['alt+up', ['editor.jumpUp', 'focus.up']]]);
});

test('settings text: written where the key already is, comments and line ends stay', () => {
  for (const eol of ['\n', '\r\n']) {
    const t = TEMPLATE.replace(/\n/g, eol);
    const out = setIn(setIn(t, 'keybindings', 'alt+m', 'editor.format'), 'keybindings', 'alt+n', null);
    assert.deepEqual(parseJsonc(out).keybindings, { 'alt+m': 'editor.format', 'alt+n': null });
    assert.equal(out.includes('\r'), eol === '\r\n');
    assert.equal(/[^\r]\n/.test(out), eol === '\n');
    assert.deepEqual(normalize(parseJsonc(out)).warnings, []);
    assert.ok(t.split(eol).every((l) => out.includes(l)));
  }
  const own = { 'Ctrl+Shift+D': 'editor.format' };
  const out = writeKeys('{ "keybindings": { "Ctrl+Shift+D": "editor.format" } }', [['ctrl+shift+d', null]], own);
  assert.deepEqual(parseJsonc(out).keybindings, { 'Ctrl+Shift+D': null });
  assert.throws(() => setIn('{ "keybindings": 3 }', 'keybindings', 'a', null), /must be/);
});

test('a broken settings file: says so and changes nothing', () => {
  const w = world();
  fs.writeFileSync(CONF, '{ oops');
  w.pick('delete line');
  w.press(ALTM, ENTER);
  assert.match(w.say(), /^not changed/);
  assert.equal(fs.readFileSync(CONF, 'utf8'), '{ oops');
});

test('settings open with unsaved edits: both are kept', () => {
  const w = world('{\n  "tabSize": 2\n}\n');
  w.app.openSettings();
  const d = w.app.curDoc();
  d.setText('{\n  "tabSize": 3\n}\n');
  d.dirty = true;
  w.pick('delete line');
  w.press(ALTM, ENTER);
  assert.equal(parseJsonc(d.lines.join('\n')).tabSize, 3);
  assert.equal(parseJsonc(d.lines.join('\n')).keybindings['alt+m'], 'editor.deleteLine');
  assert.equal(w.saved().tabSize, 2);
  assert.ok(d.dirty);
  w.app.note = null;
  w.app.followDisk();
  assert.equal(w.app.note, null);
});

test('Alt+PgDn / PgUp move 20 lines, Shift selects, Ctrl+G takes +50', () => {
  const w = world('{ "jumpLines": 20 }');
  w.press('\x1b[6;3~');
  assert.equal(w.d.cy, 20);
  assert.equal(w.d.top, 20, 'the text moves along');
  w.press('\x1b[6;4~');
  assert.equal(w.d.cy, 40);
  assert.equal(w.d.anchor.cy, 20);
  w.press('\x1b[5;3~');
  assert.deepEqual([w.d.cy, w.d.anchor], [20, null]);
  w.press('\x07', ...'+100', ENTER);
  assert.equal(w.d.cy, 120);
  w.press('\x07', ...'-50', ENTER);
  assert.equal(w.d.cy, 70);
  w.press('\x07', ...'+999', ENTER);
  assert.equal(w.d.cy, 199);
  w.press('\x07', ...'42', ENTER);
  assert.equal(w.d.cy, 41);
  w.app.cfg.jumpLines = 50;
  w.press('\x1b[6;3~');
  assert.equal(w.d.cy, 91);
});

test('Ctrl+K I without a language server offers to install one, or says how', async () => {
  const w = world();
  w.press(CTRLK, 'i');
  if (w.app.prompt) {
    assert.match(w.app.prompt.text, /Install typescript-language-server\?.*npm install -g typescript-language-server typescript@5/);
    w.press('n');
    assert.equal(w.app.prompt, null);
    // and where npm is not there:
    const was = process.env.PATH;
    process.env.PATH = '';
    w.press(CTRLK, 'i');
    process.env.PATH = was;
  }
  assert.match(w.app.hover.text, /npm install -g typescript-language-server typescript@5/);
  w.press(ESC);
  await new Promise((r) => setTimeout(r, 150)); // a lone Esc could be the start of a longer key
  assert.equal(w.app.hover, null);
});

test('Ctrl+K then a letter does what Alt with it does', () => {
  const w = world();
  w.press(CTRLK, 'w');
  assert.equal(w.app.chord?.what, 'window');
  w.press('1');
  assert.equal(w.app.focus, 'editor');
  w.press(CTRLK, 'T');
  assert.equal(w.app.chord?.what, 'terminal', 'Caps Lock does not matter');
  w.app.chord = null;
  w.press(CTRLK, 'f');
  assert.ok(w.app.searchOpen);
  w.app.searchOpen = false;
  w.press(CTRLK, 'p');
  assert.ok(w.app.palette);
  w.app.palette = null;
  w.press(CTRLK, 'g');
  assert.equal(w.app.sideView, 'git');
  assert.match(w.app.pairHint('ctrl+k'), /as with Alt/);
  assert.equal(w.d.lines[0], 'line1', 'nothing was typed');
});

test('Ctrl+K then a letter follows your own letters and gives way to your own pairs', () => {
  const w = world('{ "keys": { "window": "y" }, "keybindings": { "ctrl+k g": "editor.deleteLine" } }');
  w.press(CTRLK, 'y');
  assert.equal(w.app.chord?.what, 'window');
  w.app.chord = null;
  w.press(CTRLK, 'g');
  assert.equal(w.d.lines[0], 'line2');
});

test('x takes the key away like Del, which a MacBook does not have', () => {
  const other = world();
  other.pick('delete line');
  assert.match(other.ask(), /Del no key/);
  const w = world();
  w.app.mac = true;
  w.pick('delete line');
  assert.match(w.ask(), /press the new key   x no key/);
  w.press('x');
  assert.match(w.say(), /has no key now/);
  assert.equal(w.saved().keybindings['ctrl+shift+k'], null);
});
