// Chord logic, driven in-process with parsed keys and a fake shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOne } from '../src/input.js';
import { App } from '../src/app.js';
import { inner } from '../src/ui.js';
import { normalizeKey } from '../src/keybindings.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Never read the real user's settings in tests.
process.env.ASCIIDE_CONFIG = path.join(os.tmpdir(), `asciide-test-${process.pid}-none.json`);
process.env.ASCIIDE_NO_LSP = '1'; // no real language servers in tests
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
    // copy mode / mouse selection
    cols: 40,
    rows: 10,
    viewTop: 0,
    lineCount: 1,
    lineText(y, from = 0, to = undefined) {
      return y === 0 ? `$ ${label} output`.slice(from, to) : '';
    },
    isWrapped: () => false,
    cursorPos: () => ({ x: 2, y: 0 }),
    scrollLines() {},
  };
}

function makeApp(kbd, cwd = root) {
  const app = new App({ cwd, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.kbd = kbd;
  app.terms[0] = fakeTerm('one');
  app.terms[1] = fakeTerm('two');
  app.termIdx = 0;
  app.focus = 'terminal';
  if (cwd === root) app.openFile(path.join(root, 'package.json'));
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

test('Ctrl+W goes to the shell in a terminal, closes the window in the editor', () => {
  const app = makeApp('legacy');
  press(app, '\x17');
  assert.equal(app.chord, null);
  assert.deepEqual(app.terms[0].sent, ['\x17']);
  assert.equal(app.wins.filter(Boolean).length, 2, 'no window was closed');
  app.focusEditor();
  press(app, '\x17');
  assert.equal(app.wins.filter(Boolean).length, 1, 'Ctrl+W closed the editor window');
});

test('VS Code keys: Ctrl+B sidebar, Ctrl+J panel, Alt+1-9 windows, Ctrl+P open, F1 palette', () => {
  const app = makeApp('legacy');
  const side = app.sidebar;
  press(app, '\x02');
  assert.equal(app.sidebar, !side, 'Ctrl+B toggles the sidebar, even from a shell');
  assert.deepEqual(app.terms[0].sent, [], 'and the shell does not get it');
  press(app, '\x1b1');
  assert.equal(app.focus, 'editor');
  assert.equal(app.winIdx, 0, 'Alt+1 goes to window 1');
  press(app, '\x1b2');
  assert.equal(app.winIdx, 1, 'Alt+2 goes to window 2');
  press(app, '\x1b[5;5~');
  assert.equal(app.winIdx, 0, 'Ctrl+PageUp goes to the previous window');
  press(app, '\n');
  assert.equal(app.focus, 'terminal', 'Ctrl+J focuses the visible terminal');
  press(app, '\n');
  assert.equal(app.panel, false, 'Ctrl+J again hides it');
  press(app, '\n');
  assert.equal(app.panel, true);
  app.focusEditor();
  press(app, '\x10');
  assert.ok(app.textIn || app.palette, 'Ctrl+P opens quick open');
  press(app, '\x1b');
  press(app, '\x1bOP');
  assert.ok(app.palette, 'F1 opens the command palette');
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
    app.makeTerm = () => fakeTerm('more');
    const states = [
      () => {},
      () => press(app, '\x1bw', 's'),
      () => press(app, '\x1bt', 's'),
      () => press(app, '\x1bw', 'o', '\x1bt', 'o'),
      () => press(app, '\x1bw', 's', '\x1bt', 's'),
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

const typeText = (app, s) => [...s].forEach((c) => app.onKey(key(c)));

test('explorer: add a file, rename it, delete it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-ws-'));
  const app = makeApp('legacy', dir);
  press(app, '\x1be', 'a');
  assert.ok(app.textIn, 'name prompt open');
  typeText(app, 'src/hello.js');
  press(app, '\r');
  assert.ok(fs.existsSync(path.join(dir, 'src', 'hello.js')), 'file created with its folder');
  assert.equal(app.curDoc().title, 'hello.js', 'new file opened');
  press(app, '\x1be');
  assert.equal(app.explorer.selected.name, 'hello.js', 'explorer selects it');
  press(app, 'r', '\x15');
  typeText(app, 'main.js');
  press(app, '\r');
  assert.ok(fs.existsSync(path.join(dir, 'src', 'main.js')));
  assert.equal(app.wins.find((d) => d?.file?.endsWith('main.js'))?.title, 'main.js', 'open window follows the rename');
  press(app, 'd');
  assert.match(app.prompt.text, /Delete src\/main\.js/);
  press(app, 'y');
  assert.ok(!fs.existsSync(path.join(dir, 'src', 'main.js')), 'deleted');
  press(app, 'a');
  typeText(app, 'docs/');
  press(app, '\r');
  assert.ok(fs.statSync(path.join(dir, 'src', 'docs')).isDirectory(), 'trailing slash makes a folder');
});

test('quick open finds files by fuzzy name', () => {
  const app = makeApp('legacy');
  press(app, '\x1bo');
  assert.equal(app.palette.title, 'OPEN FILE');
  typeText(app, 'edtr');
  assert.equal(app.palette.items[0].label, 'src/editor.js');
  press(app, '\r');
  assert.equal(app.curDoc().title, 'editor.js');
  assert.equal(app.focus, 'editor');
});

test('find bar, F3 and go to line', () => {
  const app = makeApp('legacy');
  press(app, '\x1bo');
  typeText(app, 'src/app.js');
  press(app, '\r');
  const d = app.curDoc();
  press(app, '\x06');
  typeText(app, 'class App');
  assert.equal(d.selText(), 'class App', 'live search selects the match');
  assert.match(app.textIn.info(), /^1 match$/);
  press(app, '\x1b');
  assert.equal(app.textIn, null);
  assert.equal(d.search, '', 'highlights cleared');
  press(app, '\x07');
  typeText(app, '3:5');
  press(app, '\r');
  assert.deepEqual([d.cy, d.cx], [2, 4]);
  press(app, '\x1bOR');
  assert.equal(d.selText(), 'class App', 'F3 repeats the last search');
});

test('copy goes to the system clipboard with OSC 52, paste inserts it', () => {
  const app = makeApp('legacy');
  let written = '';
  app.output = { write: (s) => (written += s) };
  const d = new (app.curDoc().constructor)({ text: 'alpha beta' });
  app.wins[3] = d;
  app.selectWindow(3);
  press(app, '\x1b[1;2C', '\x1b[1;2C', '\x1b[1;2C', '\x1b[1;2C', '\x1b[1;2C');
  press(app, '\x03');
  assert.equal(app.clip.text, 'alpha');
  assert.ok(written.includes(`\x1b]52;c;${Buffer.from('alpha').toString('base64')}\x07`));
  press(app, '\x1b[F', '\x16');
  assert.equal(d.lines[0], 'alpha betaalpha');
});

const screenText = (app) => {
  app.renderNow();
  const { cols, rows, ch } = app.scr;
  const out = [];
  for (let y = 0; y < rows; y++) out.push(ch.slice(y * cols, (y + 1) * cols).join(''));
  return out.join('\n');
};

test('editor split shows two windows side by side', () => {
  const app = makeApp('legacy');
  press(app, '\x1bw', 's');
  assert.ok(app.panes.editor, 'split on');
  assert.equal(app.focus, 'editor');
  const shown = [app.winIdx, app.panes.editor.other].sort();
  assert.deepEqual(shown, [0, 1], 'both windows visible');
  const text = screenText(app);
  assert.match(text, /"name": "asciide"/, 'package.json drawn');
  assert.match(text, /keyboard reference/, 'help drawn next to it');
  const before = app.winIdx;
  press(app, '\x1bw', 'o');
  assert.notEqual(app.winIdx, before, 'W o moves to the other half');
  assert.equal(app.panes.editor.right, false);
  press(app, '\x1bw', String(before + 1));
  assert.equal(app.winIdx, before, 'picking the window in the other half moves there');
  press(app, '\x1bw', 'x');
  assert.equal(app.panes.editor, null, 'closing the last window of a half joins the split');
  assert.ok(app.curDoc());
});

test('terminal split starts a second shell beside the first', () => {
  const app = makeApp('legacy');
  app.makeTerm = () => fakeTerm('three');
  press(app, '\x1bt', 's');
  assert.deepEqual(app.panes.term, { other: 0, right: true });
  assert.equal(app.termIdx, 2);
  const text = screenText(app);
  assert.ok(text.includes('$ one') && text.includes('$ three'), 'both shells drawn');
  press(app, 'x');
  assert.deepEqual(app.curTerm().sent.at(-1), 'x', 'keys go to the focused half');
  press(app, '\x1bt', '\t');
  assert.equal(app.termIdx, 0, 'T Tab swaps halves');
  app.onTermExit(app.terms[2], 0);
  assert.equal(app.panes.term, null, 'when the other shell exits the panel joins');
  assert.equal(app.termIdx, 0);
});

test('settings: remapped keys, live reload on save', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-cfg-')), 'config.json');
  process.env.ASCIIDE_CONFIG = file;
  try {
    const app = makeApp('legacy');
    press(app, '\x1bp');
    typeText(app, 'open settings');
    press(app, '\r');
    assert.ok(fs.existsSync(file), 'template written');
    const d = app.curDoc();
    assert.equal(d.file, file);
    // swap the terminal key to y and tab size to 2, then save
    d.lines = d.lines.map((l) => l.replace('"terminal": "t"', '"terminal": "y"').replace('"tabSize": 4', '"tabSize": 2'));
    d.dirty = true;
    press(app, '\x13');
    assert.equal(app.note.text, 'settings applied');
    press(app, '\x1by');
    assert.equal(app.chord?.what, 'terminal', 'Alt+Y is the terminal key now');
    press(app, '\x1b');
    press(app, '\x1bt');
    assert.equal(app.chord, null, 'Alt+T no longer is');
    // a broken file keeps the old settings and says where it broke
    fs.writeFileSync(file, '{\n  "tabSize": 3,\n  oops\n}');
    app.reloadSettings();
    assert.match(app.note.text, /line 3/);
    assert.equal(app.prefix.y, 'terminal');
  } finally {
    process.env.ASCIIDE_CONFIG = path.join(os.tmpdir(), `asciide-test-${process.pid}-none.json`);
  }
});

const waitFor = async (pred, ms = 4000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('search in files: live results, Enter opens the match, F4 steps on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-search-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha\n  the needle one\n');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'b.js'), 'x\ny\nconst needle = 2;\n');
  fs.writeFileSync(path.join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 110, 101, 101, 100, 108, 101]));
  const app = makeApp('legacy', dir);
  press(app, '\x1bf');
  assert.ok(app.searchOpen);
  typeText(app, 'needle');
  await waitFor(() => app.search.state === 'done');
  assert.deepEqual(app.search.results.map((r) => `${r.rel}:${r.line}:${r.col}`), ['a.txt:2:6', 'sub/b.js:3:6']);
  assert.match(app.search.summary(), /2 matches in 2 files/);
  press(app, '\r');
  assert.equal(app.searchOpen, false);
  assert.equal(app.focus, 'editor');
  assert.equal(app.curDoc().title, 'a.txt');
  assert.equal(app.curDoc().selText(), 'needle');
  press(app, '\x1bOS'); // F4
  assert.equal(app.curDoc().title, 'b.js');
  assert.deepEqual([app.curDoc().cy, app.curDoc().selText()], [2, 'needle']);
  press(app, '\x1b[1;2S'); // Shift+F4
  assert.equal(app.curDoc().title, 'a.txt');
  // regex mode
  press(app, '\x1bf', '\x15');
  press(app, '\x12');
  typeText(app, 'ne+dle\\s+(one|=)');
  await waitFor(() => app.search.state === 'done');
  assert.equal(app.search.results.length, 2);
  press(app, '\x15');
  typeText(app, '(');
  await waitFor(() => app.search.state === 'error');
  assert.match(app.search.summary(), /bad pattern/);
  press(app, '\x1b');
});

// A fake terminal with a text buffer, enough for copy mode.
function bufferTerm(lines, rows = 5) {
  const t = fakeTerm('buf');
  Object.assign(t, {
    rows,
    cols: 40,
    lineCount: lines.length,
    viewTop: Math.max(0, lines.length - rows),
    lineText: (y, from = 0, to) => (lines[y] || '').slice(from, to),
    isWrapped: (y) => lines[y]?.startsWith('~'),
    cursorPos: () => ({ x: 2, y: lines.length - 1 }),
    render: (scr, r, top, mark) => {
      for (let i = 0; i < r.h; i++) {
        const l = lines[top + i] || '';
        for (let x = 0; x < Math.min(r.w, 40); x++) scr.set(r.x + x, r.y + i, l[x] || ' ', (mark && mark(top + i, x)) || '');
      }
    },
  });
  return t;
}

test('copy mode: move, select, search and copy terminal output', () => {
  const lines = ['first line', 'error: disk full', 'second', 'third line here', 'fourth', '$ '];
  const app = makeApp('legacy');
  let written = '';
  app.output = { write: (s) => (written += s), columns: 120, rows: 40 };
  app.terms[0] = bufferTerm(lines);
  press(app, '\x1bt', 'c');
  assert.ok(app.copy, 'T c enters copy mode');
  assert.equal(app.inShell(), false, 'keys no longer go to the shell');
  press(app, 'x');
  assert.deepEqual(app.curTerm().sent, [], 'nothing typed into the shell');
  press(app, '/');
  typeText(app, 'error');
  press(app, '\r');
  assert.deepEqual([app.copy.y, app.copy.x], [1, 0], '/ finds the line above');
  press(app, 'v', 'e', '$');
  press(app, 'y');
  assert.equal(app.copy, null, 'y leaves copy mode');
  assert.equal(app.clip.text, 'error: disk full');
  assert.ok(written.includes(Buffer.from('error: disk full').toString('base64')), 'sent to the real clipboard');
  press(app, '\x1bt', 'c', 'k', 'k', 'V', 'j', 'y');
  assert.equal(app.clip.text, 'third line here\nfourth', 'V copies whole lines');
  press(app, '\x1bt', 'c', 'g');
  assert.equal(app.copy.y, 0, 'g goes to the top');
  assert.match(screenText(app), /COPY 1/);
  press(app, 'q');
  assert.equal(app.copy, null);
});

import { execFileSync } from 'node:child_process';
import { parseStatus } from '../src/git.js';

test('git status parsing: branch, staged, changed, renames, untracked', () => {
  const raw = ['## main...origin/main [ahead 2, behind 1]', 'M  staged.js', ' M changed.js', 'MM both.js', 'R  new.js', 'old.js', '?? fresh.txt', ''].join('\0');
  const s = parseStatus(raw);
  assert.deepEqual([s.branch, s.upstream, s.ahead, s.behind], ['main', 'origin/main', 2, 1]);
  assert.deepEqual(s.staged.map((e) => e.code + e.path), ['Mstaged.js', 'Mboth.js', 'Rnew.js']);
  assert.equal(s.staged[2].orig, 'old.js');
  assert.deepEqual(s.changes.map((e) => e.code + e.path), ['Mchanged.js', 'Mboth.js', '?fresh.txt']);
  assert.equal(parseStatus('## No commits yet on main\0').branch, 'main');
});

test('git view: diff, stage, commit from the keyboard', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-git-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Asciide Test');
  g('config', 'user.email', 'test@example.invalid');
  g('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  g('add', '.');
  g('commit', '-q', '-m', 'first');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'new file\n');

  const app = makeApp('legacy', dir);
  press(app, '\x1bg');
  assert.equal(app.focus, 'explorer');
  assert.equal(app.sideView, 'git');
  assert.deepEqual(app.git.files().map((e) => e.code + e.path), ['Ma.txt', '?b.txt']);
  assert.match(screenText(app), /CHANGES \(2\)/);

  press(app, '\r');
  const diff = app.wins.find((d) => d?.isDiff);
  assert.ok(diff, 'diff window opened');
  assert.ok(diff.lines.includes('+two'), 'diff shows the added line');
  assert.equal(app.focus, 'explorer', 'focus stays in the list');

  press(app, ' ');
  assert.deepEqual(app.git.st.staged.map((e) => e.path), ['a.txt'], 'Space stages');
  press(app, 'c');
  assert.ok(app.textIn, 'commit asks for a message');
  typeText(app, 'second change');
  press(app, '\r');
  await waitFor(() => !app.git.busy && app.git.st.staged.length === 0);
  assert.match(g('log', '--oneline', '-1'), /second change/);
  assert.match(app.note.text, /committed: second change/);

  press(app, 'S');
  assert.deepEqual(app.git.st.staged.map((e) => e.path), ['b.txt'], 'S stages everything');
  press(app, 'U');
  assert.equal(app.git.st.staged.length, 0, 'U unstages everything');
  press(app, 'c');
  assert.match(app.note.text, /nothing staged/);
  press(app, '\x1bg');
  assert.notEqual(app.focus, 'explorer', 'G again goes back');
});

test('Ctrl+L repaints every cell', () => {
  const app = makeApp('legacy');
  app.focusEditor();
  const writes = [];
  app.attached = true;
  app.output = { write: (s) => writes.push(s), columns: 120, rows: 40 };
  press(app, '\x0c');
  const all = writes.join('');
  assert.ok(all.includes('\x1b[2J'), 'clears the screen');
  assert.ok(all.includes('ASCIIDE'), 'and draws everything again');
});

test('word completion: suggests words from open files, Tab accepts, Esc closes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-comp-'));
  fs.writeFileSync(path.join(dir, 'a.py'), 'def calculate_total(items):\n    return sum(items)\n\n');
  const app = makeApp('legacy', dir);
  app.openFile(path.join(dir, 'a.py'));
  const d = app.curDoc();
  d.cy = 3; d.cx = 0;
  typeText(app, 'cal');
  assert.ok(app.comp, 'list opens after a few letters');
  assert.equal(app.comp.selected.label, 'calculate_total');
  screenText(app); // draws without errors
  press(app, '\t');
  assert.equal(d.lines[3], 'calculate_total');
  assert.equal(app.comp, null);
  typeText(app, '(it');
  assert.equal(app.comp?.selected?.label, 'items');
  press(app, '\x1b');
  assert.equal(app.comp, null, 'Esc closes the list');
  assert.equal(d.lines[3], 'calculate_total(it)', 'and keeps the text');
  typeText(app, 'e');
  press(app, '\r');
  assert.equal(d.lines[3], 'calculate_total(items)', 'Enter accepts too');
  typeText(app, ')\rre');
  assert.equal(app.comp?.items.some((i) => i.label === 'return'), true, 'Python keywords are offered');
});

test('split terminals: Ctrl+PgDn and Alt+Right reach the other half; Alt+Arrows move between areas', () => {
  const app = makeApp('legacy');
  app.makeTerm = () => fakeTerm('three');
  app.toggleTermSplit();
  const first = app.termIdx;
  const half = app.panes.term.other;
  press(app, '\x1b[6;5~');
  assert.equal(app.termIdx, half, 'Ctrl+PgDn goes to the other half');
  const right = app.panes.term.right;
  press(app, right ? '\x1b[1;3D' : '\x1b[1;3C');
  assert.equal(app.termIdx, first, 'Alt+Arrow toward the other half moves there');
  press(app, '\x1b[1;3A');
  assert.equal(app.focus, 'editor', 'Alt+Up goes to the editor');
  press(app, '\n');
  assert.equal(app.focus, 'terminal', 'Ctrl+J back to the terminal');
  app.focusEditor();
  press(app, '\x1b[1;3D');
  assert.equal(app.focus, 'explorer', 'Alt+Left from the editor reaches the sidebar');
  press(app, '\x1b[1;3C');
  assert.equal(app.focus, 'editor', 'Alt+Right back');
});

test('VS Code editing keys: move, copy, delete lines, comment, select next match', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-edit-'));
  fs.writeFileSync(path.join(dir, 'a.py'), 'one\ntwo\nthree\none\n');
  const app = makeApp('legacy', dir);
  app.openFile(path.join(dir, 'a.py'));
  const d = app.curDoc();
  press(app, '\x1b[1;3B'); // Alt+Down
  assert.deepEqual(d.lines.slice(0, 2), ['two', 'one'], 'Alt+Down moves the line down');
  assert.equal(d.cy, 1);
  press(app, '\x1b[1;3A'); // Alt+Up
  assert.deepEqual(d.lines.slice(0, 2), ['one', 'two']);
  press(app, '\x1b[1;4B'); // Alt+Shift+Down
  assert.deepEqual(d.lines.slice(0, 3), ['one', 'one', 'two'], 'Alt+Shift+Down copies it');
  assert.equal(d.cy, 1);
  press(app, '\x0b'); // a classic terminal sends this for Ctrl+K and Ctrl+Shift+K
  assert.equal(d.lines.length, 6, 'one Ctrl+K deletes nothing');
  press(app, '\x0b');
  assert.deepEqual(d.lines.slice(0, 2), ['one', 'two'], 'Ctrl+K Ctrl+K deletes the line');
  press(app, '\x1f'); // Ctrl+/
  assert.equal(d.lines[1], '# two', 'Ctrl+/ comments');
  press(app, '\x1f');
  assert.equal(d.lines[1], 'two', 'and uncomments');
  d.cy = 0; d.cx = 1;
  press(app, '\x04'); // Ctrl+D
  assert.equal(d.selText(), 'one', 'Ctrl+D selects the word');
  press(app, '\x04');
  assert.equal(d.cy, 3, 'then its next match');
  assert.equal(d.selText(), 'one');
});

// A legacy and a kitty terminal's bytes for the same keys.
const LEGACY = { k: '\x0b', c: '\x03', u: '\x15', esc: '\x1b' };
const KITTY = { k: '\x1b[107;5u', c: '\x1b[99;5u', u: '\x1b[117;5u', esc: '\x1b[27u' };

function pyApp(kbd, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-pair-'));
  fs.writeFileSync(path.join(dir, 'a.py'), text);
  const app = makeApp(kbd, dir);
  app.openFile(path.join(dir, 'a.py'));
  return { app, d: app.curDoc() };
}
const statusLine = (app) => {
  const seen = [];
  const { text } = app.scr;
  app.scr.text = (x, y, s, ...rest) => {
    if (y === app.scr.rows - 1) seen.push(s);
    return text.call(app.scr, x, y, s, ...rest);
  };
  app.renderNow();
  app.scr.text = text;
  return seen.join('');
};

for (const [kbd, K] of [['legacy', LEGACY], ['kitty', KITTY]]) {
  test(`${kbd}: Ctrl+K Ctrl+C comments, Ctrl+K Ctrl+U uncomments`, () => {
    const { app, d } = pyApp(kbd, 'one\n  two\n\n    three\nfour\n');
    const before = d.lines.slice();
    d.cx = 2;
    press(app, K.k);
    assert.deepEqual(d.lines, before, 'Ctrl+K alone changes nothing');
    assert.match(statusLine(app), /Ctrl\+K > .*C comment.*U uncomment.*Ctrl\+K delete/, 'the status bar shows it waiting');
    press(app, K.c);
    assert.equal(d.lines[0], '# one');
    assert.equal(d.cx, 4, 'the cursor stays on its text');
    assert.doesNotMatch(statusLine(app), /Ctrl\+K >/);
    press(app, K.k, K.c);
    assert.equal(d.lines[0], '# # one', 'always adds, unlike Ctrl+/');
    press(app, K.k, K.u, K.k, K.u);
    assert.equal(d.lines[0], 'one');
    assert.equal(d.cx, 2);
    const undo = d.undoStack.length;
    press(app, K.k, K.u);
    assert.deepEqual(d.lines, before, 'nothing to uncomment');
    assert.equal(d.undoStack.length, undo);

    // several lines, with the plain letter as the second key
    d.anchor = { cy: 1, cx: 1 };
    d.cy = 4; d.cx = 0; // the last line is not really selected
    press(app, K.k, 'c');
    assert.deepEqual(d.lines, ['one', '  # two', '', '  #   three', 'four', '']);
    assert.ok(d.selRange(), 'the lines stay selected');
    press(app, K.k, 'U'); // Caps Lock
    assert.deepEqual(d.lines, before);
    d.lines[1] = '  # two';
    press(app, K.k, K.u);
    assert.deepEqual(d.lines, before, 'lines without a comment are left alone');
  });

  test(`${kbd}: Esc, an unknown key, a paste or a click cancels Ctrl+K`, () => {
    const { app, d } = pyApp(kbd, 'one\ntwo\n');
    const before = d.lines.slice();
    for (const second of [K.esc, 'z', '\r', '\x1b[A', '\x1b[200~c\x1b[201~', '\x1b[<0;60;3M']) {
      press(app, K.k);
      assert.equal(app.pair, 'ctrl+k');
      press(app, second);
      assert.equal(app.pair, null);
      assert.deepEqual(d.lines, before, JSON.stringify(second));
    }
    app.focusEditor();
    press(app, 'c');
    assert.ok(d.lines.some((l) => l.includes('c')), 'typing works again');
  });

  test(`${kbd}: in a shell Ctrl+K goes to the shell`, () => {
    const { app, d } = pyApp(kbd, 'one\n');
    app.applyConfig({ cfg: { ...app.cfg, keybindings: { 'ctrl+k ctrl+b': 'view.toggleSidebar' } } });
    app.selectTerminal(0);
    press(app, K.k, K.c);
    assert.equal(app.pair, null);
    assert.deepEqual(app.terms[0].sent, ['\x0b', '\x03']);
    assert.equal(d.lines[0], 'one');
  });
}

test('kitty: Ctrl+Shift+K still deletes the line at once', () => {
  const { app, d } = pyApp('kitty', 'one\ntwo\n');
  press(app, '\x1b[107;6u');
  assert.deepEqual(d.lines, ['two', '']);
});

test('two-key bindings in the settings', () => {
  const { app, d } = pyApp('legacy', 'one\ntwo\n');
  const set = (keybindings) => app.applyConfig({ cfg: { ...app.cfg, keybindings } });
  set({ 'Ctrl + K  Ctrl+D': 'editor.copyLineDown', 'ctrl+k ctrl+c': null, 'ctrl+d x': 'editor.deleteLine' });
  press(app, '\x0b', '\x04');
  assert.deepEqual(d.lines, ['one', 'one', 'two', '']);
  press(app, '\x0b', '\x03');
  assert.equal(d.lines[1], 'one', 'null frees a pair');
  press(app, '\x04', 'x');
  assert.deepEqual(d.lines, ['one', 'two', ''], 'a pair wins over the single key it starts with');
  app.showKeys();
  assert.ok(app.curDoc().lines.some((l) => /Ctrl\+K Ctrl\+U\s+Uncomment line/.test(l)));
  assert.ok(app.curDoc().lines.some((l) => /Ctrl\+K Ctrl\+D\s+Copy line/.test(l)));
  app.closeWindow();
  set({ 'ctrl+k': 'editor.copyLineDown' });
  app.selectWindow(app.wins.indexOf(d));
  press(app, '\x0b');
  assert.equal(app.pair, null, 'binding Ctrl+K itself drops the default pairs');
  assert.deepEqual(d.lines, ['one', 'two', 'two', '']);
  assert.match(set({ 'ctrl+k ctrl+c x': 'editor.deleteLine' }), /cannot read the key/);
  assert.equal(normalizeKey('Ctrl++ ctrl+C'), 'ctrl++ ctrl+c');
  assert.equal(normalizeKey('shift + ctrl + k'), 'ctrl+shift+k');
});

test('key bindings can be changed in the settings, and listed', () => {
  const app = makeApp('legacy');
  app.applyConfig({ cfg: { ...app.cfg, keybindings: { 'Ctrl+Shift+D': 'editor.copyLineDown', 'alt+up': null, 'ctrl+e': 'nope.cmd' } } });
  assert.deepEqual(app.bindings.get('ctrl+shift+d'), ['editor.copyLineDown']);
  assert.equal(app.bindings.has('alt+up'), false, 'null frees a key');
  app.showKeys();
  const keys = app.curDoc();
  assert.equal(keys.title, 'keys');
  assert.ok(keys.lines.some((l) => /Ctrl\+Shift\+D\s+Copy line/.test(l)));
  assert.ok(keys.lines.some((l) => /Alt\+T then 1-9\s+terminal/.test(l)));
  const msg = app.applyConfig({ cfg: { ...app.cfg, keybindings: { 'ctrl+e': 'nope.cmd' } } });
  assert.match(msg, /unknown command "nope.cmd"/);
});

test('mouse: click focuses panes, drag in a split terminal copies only that terminal', () => {
  const app = makeApp('legacy');
  app.makeTerm = () => fakeTerm('three');
  app.toggleTermSplit();
  const L = app.layout();
  const ir = inner(L.panel);
  const out = [];
  app.output.write = (s) => out.push(s);
  const sgr = (b, x, y, up) => `\x1b[<${b};${x + 1};${y + 1}${up ? 'm' : 'M'}`;
  // click the sidebar, then drag across the left half of the terminal panel
  press(app, sgr(0, 2, L.side.y + 2) + sgr(0, 2, L.side.y + 2, true));
  assert.equal(app.focus, 'explorer');
  const leftIdx = app.panes.term.right ? app.panes.term.other : app.termIdx;
  press(app, sgr(0, ir.x, ir.y));
  assert.equal(app.focus, 'terminal');
  assert.equal(app.termIdx, leftIdx, 'clicking the left half focuses it');
  press(app, sgr(32, ir.x + 4, ir.y));
  assert.ok(app.copy?.anchor, 'dragging selects');
  press(app, sgr(0, ir.x + 4, ir.y, true));
  assert.equal(app.copy.byMouse, true, 'the selection stays marked');
  press(app, 'x');
  assert.equal(app.copy, null, 'the next key lets go of it');
  assert.equal(app.curTerm().sent.at(-1), 'x', 'and reaches the shell');
  const osc = out.find((s) => s.startsWith('\x1b]52;c;'));
  assert.ok(osc, 'release copies to the clipboard');
  const text = Buffer.from(osc.slice(7, -1), 'base64').toString();
  assert.equal(text, app.curTerm().lineText(app.curTerm().viewTop).slice(0, 5).trimEnd());
});

test('mouse: click places the editor cursor, drag selects', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-mouse-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello world\nsecond line\n');
  const app = makeApp('legacy', dir);
  app.openFile(path.join(dir, 'a.txt'));
  app.renderNow();
  const r = inner(app.layout().editor);
  const gw = 1 + 4;
  const sgr = (b, x, y, up) => `\x1b[<${b};${x + 1};${y + 1}${up ? 'm' : 'M'}`;
  press(app, sgr(0, r.x + gw + 7, r.y + 1));
  const d = app.curDoc();
  assert.deepEqual([d.cy, d.cx], [1, 7]);
  press(app, sgr(32, r.x + gw + 11, r.y + 1) + sgr(0, r.x + gw + 11, r.y + 1, true));
  assert.equal(d.selText(), 'line');
});

function mouseApp(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-mouse-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), text);
  const app = makeApp('legacy', dir);
  app.openFile(path.join(dir, 'a.txt'));
  app.renderNow();
  const r = inner(app.layout().editor);
  const d = app.curDoc();
  const x0 = r.x + String(d.lines.length).length + 4;
  const ev = (b, col, row, up) => press(app, `\x1b[<${b};${x0 + col + 1};${r.y + row + 1}${up ? 'm' : 'M'}`);
  return { app, d, r, ev };
}

test('mouse: every mouse event redraws the screen', () => {
  const { app, ev } = mouseApp('hello world\n');
  let draws = 0;
  app.requestRender = () => draws++;
  ev(0, 2, 0);
  ev(32, 5, 0);
  ev(0, 5, 0, true);
  ev(65, 5, 0);
  assert.equal(draws, 4);
});

test('mouse: double click selects a word, triple click a line', () => {
  const { d, ev } = mouseApp('hello big_word, x\nsecond\n');
  const click = () => (ev(0, 8, 0), ev(0, 8, 0, true));
  click();
  assert.equal(d.selText(), '');
  click();
  assert.equal(d.selText(), 'big_word');
  click();
  assert.equal(d.selText(), 'hello big_word, x\n');
  click();
  assert.equal(d.selText(), '');
});

test('mouse: a drag held below the pane keeps scrolling until let go', async () => {
  const { app, d, r, ev } = mouseApp(Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n'));
  app.requestRender = () => app.renderNow();
  app.attached = true;
  ev(0, 0, 2);
  ev(32, 3, r.h);
  const at = d.cy;
  for (let i = 0; i < 100 && d.cy < at + 2; i++) await new Promise((res) => setTimeout(res, 50));
  assert.ok(d.cy >= at + 2, `moved on from ${at} to ${d.cy}`);
  ev(0, 3, r.h, true);
  const end = d.cy;
  await new Promise((res) => setTimeout(res, 150));
  assert.equal(d.cy, end);
  assert.equal(d.anchor.cy, 2);
  clearInterval(app.watchTimer);
});

test('mouse: Ctrl+C on marked terminal text copies it instead of stopping the program', () => {
  const app = makeApp('legacy');
  const r = inner(app.layout().panel);
  const ev = (b, x, up) => press(app, `\x1b[<${b};${r.x + x + 1};${r.y + 1}${up ? 'm' : 'M'}`);
  const mark = () => (ev(0, 0), ev(32, 4), ev(0, 4, true));
  const t = app.curTerm();
  mark();
  press(app, '\x03');
  assert.deepEqual([t.sent, app.copy, app.clip.text], [[], null, '$ one']);
  mark();
  press(app, '\x1b');
  assert.deepEqual([t.sent, app.copy], [[], null]);
  press(app, '\x03');
  assert.deepEqual(t.sent, ['\x03']);
});

test('Ctrl+Shift+Down / Up select five lines at a time', () => {
  const { app, d } = mouseApp(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'));
  press(app, '\x1b[1;6B', '\x1b[1;6B');
  assert.deepEqual([d.anchor.cy, d.cy], [0, 10]);
  press(app, '\x1b[1;6A');
  assert.deepEqual([d.anchor.cy, d.cy], [0, 5]);
});

test('a restart brings back files, unsaved text, shells and layout', () => {
  const { app, d } = mouseApp('one\r\ntwo\r\nthree');
  d.gotoLine(2, 3);
  d.insertText('X');
  const snap = JSON.parse(JSON.stringify(app.snapshot()));
  const next = new App({ cwd: app.cwd, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  next.requestRender = () => {};
  next.makeTerm = () => fakeTerm('new');
  next.newTerminal(0);
  next.restoreSnapshot(snap);
  const e = next.wins[app.winIdx];
  assert.deepEqual([e.file, e.lines, e.eol, e.dirty, e.cy, e.cx], [d.file, ['one', 'twXo', 'three'], '\r\n', true, 1, 3]);
  assert.deepEqual(next.terms.map(Boolean), app.terms.map(Boolean));
  assert.deepEqual([next.focus, next.curDoc()], ['editor', e]);
  assert.equal(next.wins.filter(Boolean).length, 1, 'the read-only help window is not kept');
});

test('an old session says so, and knows when the code is the same again', async () => {
  const { watchCode } = await import('../src/build.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-code-'));
  const f = path.join(dir, 'x.js');
  fs.writeFileSync(f, 'a');
  const w = watchCode(dir);
  assert.equal(w.isOld(), false);
  fs.writeFileSync(f, 'bb');
  assert.equal(w.isOld(), true);
  fs.writeFileSync(f, 'a');
  fs.utimesSync(f, 1, 1);
  assert.equal(w.isOld(), false);
  const app = makeApp('legacy');
  app.session = { name: 's', detach() {}, isOld: () => true };
  app.checkCode();
  assert.match(app.note.text, /still runs the old version/);
});

test('the explorer picks up files added or moved outside Asciide', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-watch-'));
  fs.mkdirSync(path.join(dir, 'xor'));
  fs.writeFileSync(path.join(dir, 'xor.v'), 'module x; endmodule\n');
  const app = makeApp('legacy', dir);
  app.attached = true;
  app.sidebar = true;
  app.explorer.toggle(app.explorer.rows.find((r) => r.name === 'xor'), true);
  fs.renameSync(path.join(dir, 'xor.v'), path.join(dir, 'xor', 'xor.v'));
  app.autoRefresh();
  const names = app.explorer.rows.map((r) => path.relative(dir, r.path).replace(/\\/g, '/'));
  assert.ok(names.includes('xor/xor.v'), names.join(','));
  assert.ok(!names.includes('xor.v'));
  clearInterval(app.watchTimer);
});

test('closing terminal 2 makes terminal 3 the new terminal 2', () => {
  const app = makeApp('legacy');
  app.terms[2] = fakeTerm('three');
  const three = app.terms[2];
  app.termIdx = 1;
  app.closeTerminal();
  assert.equal(app.terms[1], three, 'three moved into slot 2');
  assert.equal(app.terms[2], null);
  assert.ok(app.curTerm(), 'a terminal is still focused');
  app.termIdx = 1;
  app.onTermExit(app.terms[0], 0);
  assert.equal(app.terms[0], three, 'a shell that exits closes its gap too');
  assert.equal(app.curTerm(), three, 'focus follows it to its new number');
});

test('Ctrl+T then t / 1-9 works in kitty mode (Windows Terminal) too', () => {
  for (const ctrlT of ['\x14', '\x1b[116;5u']) {
    const app = makeApp('kitty');
    app.focus = 'explorer';
    press(app, ctrlT);
    press(app, '2');
    assert.equal(app.focus, 'terminal');
    assert.equal(app.termIdx, 1);
    app.focus = 'explorer';
    press(app, ctrlT);
    press(app, 't');
    assert.equal(app.focus, 'terminal', 'Ctrl+T then t focuses the terminal');
    // in a shell, Ctrl+T then a plain letter hands both keys to the shell
    const t = app.curTerm();
    t.sent = [];
    press(app, ctrlT);
    press(app, 'a');
    assert.ok(t.sent.join('').includes('a'), JSON.stringify(t.sent));
    assert.ok(t.sent.length >= 2, 'the shell got Ctrl+T too');
  }
});

test('Ctrl+T in a shell: our letters work and are shown, other keys go to the shell', () => {
  const app = makeApp('legacy');
  app.makeTerm = () => fakeTerm('new'); // no real shell
  const t = app.curTerm();
  press(app, '\x14');
  assert.match(app.chordHint(app.chord), /close[^]*split/);
  press(app, 's');
  assert.ok(app.panes.term, 'split');
  assert.deepEqual(app.curTerm().sent, []);
  app.selectTerminal(0);
  press(app, '\x14', 'x');
  assert.ok(!app.terms.includes(t), 'closed');
  const u = app.curTerm();
  press(app, '\x14', '\r');
  assert.deepEqual(u.sent, ['\x14', '\r']);
  u.sent.length = 0;
  press(app, '\x14', '\x14', 'z');
  assert.deepEqual(u.sent, ['\x14', '\x14', 'z']);
});

test('git marks in the file tree: letters on files, * on folders, gone after a commit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-marks-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  const put = (f, s) => {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), s);
  };
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Asciide Test');
  g('config', 'user.email', 'test@example.invalid');
  g('config', 'commit.gpgsign', 'false');
  for (const f of ['same.txt', 'src/deep/a b.js', 'gone/x.txt', 'gone/y.txt']) put(f, 'one\n');
  g('add', '.');
  g('commit', '-q', '-m', 'first');
  put('src/deep/a b.js', 'two\n');
  put('added.txt', 'x\n');
  g('add', 'added.txt');
  put('added.txt', 'x\ny\n');
  put('fresh/new.txt', 'x\n');
  fs.rmSync(path.join(dir, 'gone/x.txt'));

  const app = makeApp('legacy', dir);
  const m = app.explorer.marks;
  await m.poll(true);
  const at = (f) => m.get(path.join(dir, f));
  assert.equal(at('src/deep/a b.js'), 'M');
  assert.equal(at('src/deep'), '*');
  assert.equal(at('src'), '*');
  assert.equal(at('gone'), '*', 'a deleted file marks its folder');
  assert.equal(at('gone/y.txt'), '');
  assert.equal(at('added.txt'), 'A', 'new and staged, then edited: still new');
  assert.equal(at('fresh'), '?');
  assert.equal(at('fresh/new.txt'), '?', 'files in a new folder are new');
  assert.equal(at('same.txt'), '');
  assert.match(screenText(app), /v? ?src\/ +\*/);
  assert.match(screenText(app), /added\.txt +A/);

  // opened one level down: paths still line up
  const sub = makeApp('legacy', path.join(dir, 'src'));
  await sub.explorer.marks.poll(true);
  assert.equal(sub.explorer.marks.get(path.join(dir, 'src', 'deep')), '*');

  g('add', '-A');
  g('commit', '-q', '-m', 'second');
  await m.poll(true);
  assert.equal(m.map.size, 0, 'clean after the commit');
  clearInterval(app.watchTimer);
  clearInterval(sub.watchTimer);
});

test('closing a terminal asks when something runs in it', () => {
  const app = makeApp('legacy');
  const t = app.curTerm();
  t.running = 'Claude Code';
  press(app, '\x1bt', 'x');
  assert.match(app.prompt.text, /Claude Code is running in terminal 1/);
  press(app, 'n');
  assert.ok(app.terms.includes(t) && !app.prompt);
  press(app, '\x1bt', 'x', 'y');
  assert.ok(!app.terms.includes(t) && !app.prompt);
  press(app, '\x1bt', 'x');
  assert.ok(!app.prompt && !app.terms.some(Boolean), 'a shell at its prompt just closes');
});

test('Claude Code waiting in another terminal: marked until the user goes there', () => {
  const app = makeApp('legacy');
  app.attached = true;
  app.claudeWaits(app.terms[0]);
  assert.ok(!app.terms[0].waiting, 'the user is looking at it');
  app.claudeWaits(app.terms[1]);
  assert.match(app.note.text, /terminal 2 is done or has a question/);
  assert.equal(app.termLabel(app.terms[1]), 'two (!)');
  app.selectTerminal(1);
  app.renderNow();
  assert.equal(app.termLabel(app.terms[1]), 'two');
});
