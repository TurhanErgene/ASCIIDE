// End-to-end driver: runs Asciide inside a pseudo-terminal, plays keystrokes and
// prints what the screen looks like. Usage:
//   node test/drive.mjs [scenario] [cols] [rows]
// Scenarios live at the bottom of this file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import pty from '@lydell/node-pty';
import xterm from '@xterm/headless';
import { findExecutable } from '../src/lsp.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const [scenarioName = 'tour', colsArg = '110', rowsArg = '32'] = process.argv.slice(2);
const cols = Number(colsArg);
let rows = Number(rowsArg);

let term;
let proc;
let exited = null;
let cursorColor = null; // set by a theme (OSC 12)

// Start Asciide in a fresh pseudo-terminal (a new "window" for the user).
function launch(args, cwd = root) {
  term = new xterm.Terminal({ cols, rows, allowProposedApi: true });
  exited = null;
  const p = pty.spawn(process.execPath, [path.join(root, 'bin', 'asciide.js'), ...args], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd,
    env: { ...process.env, TERM: 'xterm-256color', TERM_PROGRAM: 'drive' },
    // The console built into Windows drops the code that resets the cursor
    // colour; the newer one, as in Windows Terminal, passes it on.
    useConptyDll: ['themes', 'winkeys'].includes(scenarioName),
  });
  const t = term;
  t.parser.registerOscHandler(12, (c) => ((cursorColor = c), true));
  t.parser.registerOscHandler(112, () => ((cursorColor = null), true));
  p.onData((d) => t.write(d));
  p.onExit((e) => {
    if (proc === p) exited = e;
  });
  t.onData((d) => p.write(d));
  proc = p;
}
const SESSION = `e2e-${process.pid}`;
// Settings and recent files of its own: the run must not touch the user's.
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-e2e-')), 'config.json');
process.env.ASCIIDE_UPDATE_URL ??= 'http://127.0.0.1:9/'; // nobody there: no real update checks
if (!['persist', 'restart', 'start', 'definition', 'refs', 'gitops', 'run', 'claude', 'rebind', 'recover', 'replace', 'conflicts', 'learn', 'debug', 'winkeys'].includes(scenarioName)) launch(['--no-server', process.env.ASCIIDE_DIR || root]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keys = {
  altT: '\x1bt', altW: '\x1bw', altE: '\x1be', altP: '\x1bp', altQ: '\x1bq',
  ctrlT: '\x14', ctrlW: '\x17', ctrlE: '\x05', ctrlS: '\x13',
  // what a kitty-protocol terminal sends for Ctrl+Shift+T / W
  csT: '\x1b[116;6u', csW: '\x1b[119;6u',
  up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D', enter: '\r', esc: '\x1b', end: '\x1b[F',
};

function screen() {
  const b = term.buffer.active;
  const lines = [];
  for (let y = 0; y < rows; y++) lines.push(b.getLine(b.viewportY + y).translateToString(true));
  return lines;
}

function snap(label) {
  console.log(`\n===== ${label} ${'='.repeat(Math.max(0, cols - label.length - 7))}`);
  for (const l of screen()) console.log(l);
}

// Write the screen with colours to JSON, for tools/shot.py to turn into a PNG.
function dump(file) {
  const b = term.buffer.active;
  const cell = b.getNullCell();
  const col = (rgb, pal) => (rgb ? ['rgb', null] : pal ? ['p', null] : ['d', 0]);
  const cells = [];
  for (let y = 0; y < rows; y++) {
    const line = b.getLine(b.viewportY + y);
    const row = [];
    for (let x = 0; x < cols; x++) {
      line.getCell(x, cell);
      const fg = col(cell.isFgRGB(), cell.isFgPalette());
      if (fg[0] !== 'd') fg[1] = cell.getFgColor();
      const bg = col(cell.isBgRGB(), cell.isBgPalette());
      if (bg[0] !== 'd') bg[1] = cell.getBgColor();
      const flags = (cell.isBold() ? 'b' : '') + (cell.isInverse() ? 'i' : '') + (cell.isDim() ? 'd' : '');
      row.push([cell.getWidth() === 0 ? '' : cell.getChars() || ' ', fg, bg, flags]);
    }
    cells.push(row);
  }
  const cursor = term._core?.coreService?.isCursorHidden ? null : { x: b.cursorX, y: b.cursorY };
  fs.writeFileSync(file, JSON.stringify({ cols, cells, cursor, cursorColor }));
}

const results = [];
function expect(label, pred) {
  const text = screen().join('\n');
  const ok = !!pred(text);
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
}

async function send(s, wait = 300) {
  proc.write(s);
  await sleep(wait);
}

// For steps that take as long as they take: look until it is there.
async function until(label, pred, ms = 12000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms && !pred(screen().join('\n')); ) await sleep(50);
  expect(label, pred);
  if (!results.at(-1).ok) snap(`after "${label}" failed`);
}

async function type(s, wait = 300) {
  for (const ch of s) proc.write(ch);
  await sleep(wait);
}

const scenarios = {
  async tour() {
    await sleep(4000);
    snap('start: terminal 1 focused, welcome in the editor');
    await until('terminal 1 tab shown', (t) => /\[1:\w+\]/.test(t));
    await until('welcome art shown', (t) => t.includes('\\____||___||___||____/ |_____|'));

    await type('echo hello-from-acd\r', 2000);
    await until('shell ran a command', (t) => /^\|hello-from-acd/m.test(t) || t.includes('\nhello-from-acd') || /\|hello-from-acd/.test(t));

    await send(keys.ctrlT, 300);
    snap('Ctrl+T pressed in a shell: listening for a digit');
    await until('status bar shows T chord', (t) => t.includes(' T > '));
    await send('2', 3500);
    snap('T then 2: second terminal opened');
    await until('terminal 2 tab active', (t) => t.includes('[2:'));

    await send(keys.altT, 200);
    await send('1', 800);
    await until('Alt+T 1 returns to terminal 1', (t) => t.includes('[1:') && t.includes('TERMINAL 1'));

    await send(keys.altE, 400);
    await until('Alt+E focuses explorer', (t) => t.includes(' EXPLORER '));
    await send(keys.end, 200);
    await send(keys.enter, 800);
    snap('opened the last file in the explorer as window 1');
    await until('window 1 open', (t) => /\[1:[^\]]+\]/.test(t) && t.includes('WINDOW 1'));

    await send(keys.altP, 300);
    await type('keyboard', 300);
    snap('command palette filtered to "keyboard"');
    await send(keys.enter, 600);
    await until('help opened as window 2', (t) => t.includes('[2:keys]'));

    await send(keys.altW, 200);
    await send('1', 500);
    await until('Alt+W 1 switches to window 1', (t) => t.includes('WINDOW 1'));

    // Ctrl+W in a shell must still delete a word when no digit follows.
    await send(keys.altT, 200);
    await send('1', 600);
    await type('echo keep dropme', 400);
    await send(keys.ctrlW, 200);
    await type('word\r', 2000);
    snap('Ctrl+W passthrough: "echo keep dropme" ^W "word"');
    await until('Ctrl+W reached the shell as delete-word', (t) => /echo keep word\s/.test(t) && !t.includes('dropmeword'));

    // Two-key bindings, in a file that is never saved.
    await send('\x1bo', 300);
    await type('editor.js', 300);
    await send(keys.enter, 800);
    await send('\x0b', 300);
    snap('Ctrl+K pressed in the editor: waiting for the second key');
    await until('status bar shows the pending Ctrl+K', (t) => t.includes(' Ctrl+K > '));
    await send('\x03', 400);
    await until('Ctrl+K Ctrl+C comments the line', (t) => t.includes('// import fs from'));
    await send('\x0b', 200);
    await send('\x15', 400);
    await until('Ctrl+K Ctrl+U uncomments it', (t) => t.includes('import fs from') && !t.includes('// import fs from'));

    await send(keys.altQ, 300);
    snap('Alt+Q asks to quit');
    await send('y', 1500);
    await until('Asciide exited cleanly', () => exited && exited.exitCode === 0);
  },

  async keys() {
    await sleep(4000);
    await type('echo abcXY', 300);
    await send('\x7f', 100);
    await send('\x7f', 100);
    await type('\r', 1500);
    await until('Backspace edits the shell line', (t) => /echo abc\s/.test(t) && !t.includes('abcXY'));
    await send('\x1b[A', 400); // history recall through the arrow key
    await until('Up arrow recalls history', (t) => (t.match(/echo abc/g) || []).length >= 2);
    await send('\x03', 600);
    await until('Ctrl+C reaches the shell, Asciide keeps running', () => !exited);
    proc.resize(80, 24);
    term.resize(80, 24);
    rows = 24;
    await sleep(1200);
    snap('after resizing to 80x24');
    await until('layout follows a resize', (t) => t.split('\n')[23].includes('TERMINAL 1'));
    proc.resize(50, 16);
    term.resize(50, 16);
    rows = 16;
    await sleep(1200);
    snap('after resizing to 50x16 (sidebar hides)');
    await send(keys.altE, 400);
    snap('narrow: explorer takes the whole width');
    await until('narrow explorer visible', (t) => t.includes('EXPLORER'));
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('Asciide exited cleanly', () => exited && exited.exitCode === 0);
  },

  async kitty() {
    // Simulates a terminal speaking the kitty keyboard protocol. Note: on
    // Windows, ConPTY drops CSI-u input, so this only passes on Linux/macOS.
    await sleep(4000);
    await send(keys.csT, 300);
    await until('Ctrl+Shift+T (CSI u) starts the T chord', (t) => t.includes(' T > '));
    await send('3', 3500);
    await until('T 3 opens terminal 3', (t) => t.includes('[3:'));
    await send(keys.csW, 300);
    await until('Ctrl+Shift+W (CSI u) starts the W chord', (t) => t.includes(' W > '));
    await send(keys.esc, 300);
    snap('after kitty-style chords');
    await send(keys.altQ, 300);
    await send(keys.altQ, 1500);
    await until('Alt+Q twice quits', () => exited && exited.exitCode === 0);
  },

  async verilog() {
    // Opens $ASCIIDE_FILE (a .v file) and dumps the screen to $SHOT_DIR/verilog.json.
    await sleep(4000);
    await send('\x1bo', 500);
    await type(path.basename(process.env.ASCIIDE_FILE), 800);
    await send(keys.enter, 1500);
    await send('\x02', 600); // Ctrl+B: hide the sidebar
    dump(path.join(process.env.SHOT_DIR || '.', 'verilog.json'));
    await until('a .v file opens', (t) => t.includes('module blink'));
    await send(keys.altQ, 300);
    await send(keys.altQ, 1500);
  },

  async shots() {
    // Screens for the README / progress updates. Writes JSON dumps to $SHOT_DIR.
    const dir = process.env.SHOT_DIR || '.';
    const shot = (name) => dump(path.join(dir, `${name}.json`));
    await sleep(4000);
    await type('git log --oneline -3\r', 2500);
    shot('1-start');
    await send('\x1bo', 400);
    await type('hilight', 500);
    shot('2-quick-open');
    await send(keys.enter, 800);
    await send('\x06', 200);
    await type('tokenize', 600);
    shot('3-find-highlight');
    await send(keys.esc, 200);
    await send(keys.altE, 300);
    await send('a', 200);
    await type('src/new-feature.js', 300);
    shot('4-explorer-new-file');
    await send(keys.esc, 200);
    await send(keys.altQ, 200);
    await send('y', 1000);
  },

  async persist() {
    // A session outlives its terminal: detach, close the window, come back.
    launch(['-s', SESSION, root]);
    await sleep(5000);
    await until('session name in the title bar', (t) => t.includes(`:${SESSION}]`));
    await type('echo survives-detach\r', 2000);
    await send('\x1bd', 1500);
    await until('Alt+D detaches and the client exits', () => exited && exited.exitCode === 0);
    await until('the terminal is given back with a hint', (t) => t.includes(`detached from session "${SESSION}"`));

    launch(['-s', SESSION, root]);
    await sleep(2500);
    snap('re-attached');
    await until('re-attach shows the same shell output', (t) => t.includes('survives-detach'));
    await type('echo second-visit\r', 2000);
    await until('the shell still takes input', (t) => t.includes('second-visit'));

    const first = proc;
    proc.kill(); // the connection drops without a goodbye (like SSH dying)
    await sleep(1000);
    launch(['attach', SESSION]);
    await sleep(2500);
    await until('a dropped connection keeps the session', (t) => t.includes('second-visit'));
    void first;

    await send(keys.altQ, 400);
    await until('quit offers detach instead', (t) => t.includes('d detach'));
    await send('y', 2000);
    await until('quitting ends the client cleanly', () => exited && exited.exitCode === 0);
    launch(['attach', SESSION]);
    await until('and the session is gone', (t) => t.includes(`no session named "${SESSION}"`));
  },

  async restart() {
    // An update while a session runs: it says so and restarts into the new code.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-restart-'));
    fs.writeFileSync(path.join(dir, 'a.txt'), 'first line\n');
    launch(['-s', SESSION, path.join(dir, 'a.txt')]);
    await sleep(5000);
    await type('unsaved-', 500);
    await until('no notice while up to date', (t) => !t.includes('OLD VERSION'));
    const probe = path.join(root, 'src', 'zz-e2e-probe.js');
    fs.writeFileSync(probe, '// left by test/drive.mjs restart; safe to delete\n');
    try {
      await sleep(3000);
      snap('after an update');
      await until('the title bar says the session is old', (t) => t.includes('OLD VERSION'));
      await send('\x1bOP', 400);
      await type('restart', 400);
      await send(keys.enter, 400);
      await until('it asks first', (t) => t.includes('Restart Asciide?'));
      await send('y', 6000);
      snap('restarted');
      await until('the notice is gone', (t) => !t.includes('OLD VERSION') && t.includes(`:${SESSION}]`));
      await until('unsaved text is back', (t) => t.includes('unsaved-first line') && t.includes('a.txt*'));
      await send(keys.altT, 200);
      await send('1', 300);
      await type('echo new-shell\r', 2000);
      await until('the new shell takes input', (t) => t.includes('new-shell'));
    } finally {
      fs.unlinkSync(probe);
      await send(keys.altQ, 300);
      await send('y', 1500);
    }
    await until('quitting still works', () => exited && exited.exitCode === 0);
  },

  async conflicts() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-conflicts-'));
    const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
    const commit = (first, last, msg) => {
      fs.writeFileSync(path.join(dir, 'menu.txt'), `${first}\nrice\nbread\nsalad\nbeans\nfish\n${last}\n`);
      g('add', '-A');
      g('commit', '-q', '-m', msg);
    };
    g('init', '-q', '-b', 'main');
    for (const c of [['user.name', 't'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false']]) g('config', ...c);
    commit('soup', 'tea', 'first');
    g('checkout', '-q', '-b', 'side');
    commit('tomato soup', 'mint tea', 'theirs');
    g('checkout', '-q', 'main');
    commit('lentil soup', 'black tea', 'mine');
    try {
      g('merge', 'side');
    } catch {
      /* the conflict */
    }
    launch(['--no-server', dir], dir);
    await until('started', (t) => t.includes('ASCIIDE') && /\[1:/.test(t));
    await send('\x1bg', 800);
    await until('conflicts have their own list', (t) => t.includes('CONFLICTS (1)') && t.includes('Enter solve'));
    await send(keys.enter, 100);
    await until('it asks about the first one', (t) => t.includes('Conflict 1 of 2: keep   m mine (HEAD)   t theirs (side)'));
    snap('a conflict');
    await send('m', 400);
    await send('b', 400);
    await until('both are solved', (t) => t.includes('No conflicts left in menu.txt') && !t.includes('<<<<<<<'));
    await send('y', 800);
    await until('it says how to go on', (t) => t.includes('none left: c commits the merge'));
    await send('c', 400);
    await send(keys.enter, 1500);
    await until('the merge is committed', () => g('log', '-1', '--format=%P').split(' ').length === 2 && g('show', 'HEAD:menu.txt').replace(/\r/g, '') === 'lentil soup\nrice\nbread\nsalad\nbeans\nfish\nblack tea\nmint tea');
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('quitting works', () => exited && exited.exitCode === 0);
  },

  async replace() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-replace-'));
    const read = (n) => fs.readFileSync(path.join(dir, n), 'utf8');
    fs.writeFileSync(path.join(dir, 'a.js'), 'const colour = 1;\nuse(colour, colour);\n');
    fs.writeFileSync(path.join(dir, 'b.js'), 'print(colour);\n// the colour stays\n');
    launch(['--no-server', path.join(dir, 'a.js')]);
    await until('the file is open', (t) => t.includes('const colour'));
    await send('\x12', 300);
    await type('colour\r', 300);
    await type('color\r', 400);
    snap('asking about a match');
    await until('it asks about the first match', (t) => t.includes('Replace with "color"?  1 of 3'));
    await send('n', 200);
    await send('a', 400);
    await until('the rest is replaced', (t) => t.includes('const colour') && t.includes('use(color, color)') && t.includes('replaced 2, left 1'));
    await send('\x1a', 300);
    await send(keys.ctrlS, 500);
    await send('\x1bf', 300);
    await send('\x15', 100);
    await type('colour', 200);
    await until('the search lists the lines', (t) => t.includes('matches in 2 files'));
    await send('\t', 200);
    await type('color\r', 400);
    await send('\x1b[F', 200); // End does nothing in the list
    for (let i = 0; i < 3; i++) await send(keys.down, 100);
    await send(' ', 400);
    snap('replace in files');
    await until('it shows the line left out', (t) => t.includes('REPLACE IN FILES') && /\[ \] b\.js:2/.test(t) && t.includes('4 matches in 2 files'));
    await send(keys.enter, 300);
    await until('it asks once more', (t) => t.includes('Replace 4 matches in 2 files with "color"?'));
    await send('y', 800);
    await until('both files have it', () => read('a.js') === 'const color = 1;\nuse(color, color);\n' && read('b.js') === 'print(color);\n// the colour stays\n');
    await send('\x1bOP', 300);
    await type('undo the last\r', 800);
    await until('and it can be undone', () => read('a.js').includes('const colour') && read('b.js').includes('print(colour)'));
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('quitting works', () => exited && exited.exitCode === 0);
  },

  async recover() {
    // Asciide is killed without a chance to do anything (as in a power cut).
    const { sessionInfo } = await import('../src/session.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-recover-'));
    const file = path.join(dir, 'a.txt');
    fs.writeFileSync(file, 'first line\n');
    launch(['-s', SESSION, file]);
    await until('the file is open', (t) => t.includes('first line'));
    await type('unsaved-', 2500);
    process.kill((await sessionInfo(SESSION)).pid, 'SIGKILL');
    for (let i = 0; i < 100 && !exited; i++) await sleep(50);
    await until('the session is gone', () => exited);
    launch([], dir);
    await until('the start screen says so', (t) => t.includes('1 unsaved file to bring back'));
    await send(keys.esc, 1000);
    launch(['-s', SESSION, dir]);
    await until('the text is back, still unsaved', (t) => t.includes('unsaved-first line') && t.includes('a.txt*') && t.includes('brought back unsaved text'));
    snap('brought back');
    await until('the file is as it was', () => fs.readFileSync(file, 'utf8') === 'first line\n');
    await send(keys.ctrlS, 1500);
    await until('Ctrl+S saves it', () => fs.readFileSync(file, 'utf8') === 'unsaved-first line\n');
    const left = `${process.env.ASCIIDE_CONFIG}.unsaved`;
    for (let i = 0; i < 60 && fs.readdirSync(left).length; i++) await sleep(50);
    await until('and no copy stays behind', () => !fs.readdirSync(left).length);
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('quitting works', () => exited && exited.exitCode === 0);
  },

  async learn() {
    // The practice game, from the start screen and back to it.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-learn-'));
    const mine = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('asciide-practice-'));
    const before = mine();
    launch(['--no-server'], dir);
    await sleep(2000);
    await type('practise', 300);
    await send(keys.enter, 4000);
    snap('the game starts');
    await until('the game asks how to play', (t) => t.includes('PRACTISE THE KEYS') && t.includes('from memory'));
    const folder = mine().filter((f) => !before.includes(f));
    await until('it has a folder of its own', () => folder.length === 1);
    await send('1', 500);
    snap('the first task');
    await until('a task names its key', (t) => /TASK 1 OF \d+/.test(t) && /Press (Alt|Option)\+E/.test(t));
    await send(keys.altE, 400);
    await until('doing it is noticed', (t) => t.includes('Yes!'));
    await send(keys.enter, 400);
    await until('the next task', (t) => t.includes('TASK 2 OF'));
    await send(keys.altE, 1600);
    await until('goes on by itself', (t) => t.includes('TASK 3 OF'));
    await send('\x0e', 300);
    await until('Ctrl+N skips', (t) => t.includes('Skipped'));
    await send(keys.enter, 300);
    await send(keys.altQ, 2500);
    snap('back at the start screen');
    await until('leaving goes back to the start screen', (t) => t.includes('THIS FOLDER') && t.includes('Practise the keys'));
    await until('the folder is gone', () => !mine().includes(folder[0]));
    await type('practise', 300);
    await send(keys.enter, 4000);
    await until('it can be played again', (t) => t.includes('PRACTISE THE KEYS'));
    await send(keys.esc, 500);
    await until('and left again', (t) => t.includes('THIS FOLDER'));
    await send(keys.esc, 500);
    await until('Esc leaves the start screen', () => exited && exited.exitCode === 0);
  },

  async start() {
    // `acd` on its own: a list to pick from.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-start-'));
    for (const d of ['first', 'second']) fs.mkdirSync(path.join(dir, d));
    fs.writeFileSync(path.join(dir, 'second', 'notes.txt'), 'hello notes\n');
    launch([path.join(dir, 'second', 'notes.txt')]);
    await sleep(5000);
    await send('\x1bd', 1200);
    launch([], path.join(dir, 'first'));
    await sleep(2000);
    snap('start screen');
    if (process.env.SHOT_DIR) dump(path.join(process.env.SHOT_DIR, 'start.json'));
    await until('offers this folder first', (t) => />[\s\d]+Open first/.test(t));
    await until('lists the running session', (t) => /RUNNING SESSIONS[^]*second/.test(t));
    await until('lists the recent file', (t) => /RECENT FILES[^]*notes\.txt/.test(t));
    await type('second', 300);
    await send(keys.enter, 2500);
    await until('Enter goes back to the session', (t) => t.includes('hello notes') && t.includes(':second]'));
    await send('\x1bd', 1200);
    await until('leaving names the number', (t) => /acd attach \d/.test(t));
    launch([], path.join(dir, 'first'));
    await sleep(2000);
    await type('second', 300);
    await send('\x1b[3~', 300);
    await until('Del asks before ending a session', (t) => t.includes('End second? Closes 1 shell'));
    await send('y', 2500);
    await send(keys.esc, 300);
    snap('after ending a session');
    await until('the ended session is now a recent folder', (t) => /RECENT FOLDERS[^]*second/.test(t) && /second.*now/.test(t));
    await send(keys.enter, 5000);
    await until('Enter opens this folder', (t) => t.includes(':first]') && t.includes('EXPLORER'));
    await type('echo typed-ok\r', 2000);
    await until('keys reach it', (t) => t.includes('typed-ok'));
    await send('\x1bd', 1200);
    launch([], path.join(dir, 'first'));
    await sleep(2000);
    snap('this folder has a session');
    await until('offers to go back or a new session', (t) => t.includes('Go back to first') && t.includes('New session'));
    await send(keys.down, 200);
    await send(keys.enter, 5000);
    await until('a second session for the folder', (t) => t.includes(':first-2]'));
    await send(keys.altQ, 300);
    await send('y', 2000);
    launch([], path.join(dir, 'first'));
    await sleep(2000);
    await send(keys.enter, 2000);
    await send(keys.altQ, 300);
    await send('y', 2000);
    launch([], path.join(dir, 'first'));
    await sleep(2000);
    await send(keys.esc, 2000);
    snap('after Esc');
    await until('Esc leaves', () => exited && exited.exitCode === 0);
    launch([], path.join(dir, 'first'));
    await sleep(2000);
    await type('new fi', 300);
    await send(keys.enter, 300);
    await type('made.txt', 300);
    snap('a new file');
    await until('asks for the path of a new file', (t) => /NEW FILE > .*made\.txt/.test(t) && t.includes('create it'));
    await send(keys.enter, 5000);
    await until('the new file is created and open', (t) => /\[1:made\.txt/.test(t) && fs.existsSync(path.join(dir, 'first', 'made.txt')));
    await send(keys.altQ, 300);
    await send('y', 2000);
  },

  async split() {
    await sleep(4000);
    await send('\x1bo', 300);
    await type('editor.js', 300);
    await send(keys.enter, 500);
    await send('\x1bo', 300);
    await type('highlight.js', 300);
    await send(keys.enter, 500);
    await send(keys.altW, 200);
    await send('s', 500);
    await send(keys.altT, 200);
    await send('s', 3500);
    await type('echo right-half\r', 1500);
    snap('editor and terminal both split');
    await until('two editor halves', (t) => t.includes('import fs from') && t.includes("import path from 'node:path';"));
    await until('two shells side by side', (t) => /\[1:\w+\]/.test(t) && /\[2:\w+\]/.test(t) && t.includes('right-half'));
    if (process.env.SHOT_DIR) dump(path.join(process.env.SHOT_DIR, '5-split.json'));
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('Asciide exited cleanly', () => exited && exited.exitCode === 0);
  },

  async search() {
    await sleep(4000);
    await send('\x1bf', 300);
    await type('splitRects', 2500);
    snap('search in files');
    await until('results list file:line', (t) => /src\/app\.js:\d+/.test(t) && /matches in \d+ file/.test(t));
    if (process.env.SHOT_DIR) dump(path.join(process.env.SHOT_DIR, '6-search.json'));
    await send(keys.enter, 800);
    await until('Enter opens the file at the match', (t) => t.includes('[1:app.js]') && t.includes('splitRects'));
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('Asciide exited cleanly', () => exited && exited.exitCode === 0);
  },

  async copy() {
    await sleep(4000);
    await type('echo copy-me-please; echo other-line\r', 2000);
    await send(keys.altT, 200);
    await send('c', 400);
    await until('T c shows copy mode', (t) => t.includes('COPY MODE') && t.includes(' COPY 1 '));
    await send('/', 200);
    await type('copy-me', 200);
    await send(keys.enter, 300);
    await send('v', 100);
    await send('$', 300);
    snap('copy mode with a selection');
    if (process.env.SHOT_DIR) dump(path.join(process.env.SHOT_DIR, '7-copy.json'));
    await send('y', 400);
    await until('y copies the selection', (t) => t.includes('copied 14 characters'));
    if (process.platform === 'darwin') expect('into the Mac clipboard too', () => execFileSync('pbpaste', { encoding: 'utf8' }) === 'copy-me-please');
    await until('and leaves copy mode', (t) => !t.includes('COPY MODE'));
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('Asciide exited cleanly', () => exited && exited.exitCode === 0);
  },

  async git() {
    // Looks only: never stages or commits in the repository it runs in.
    await sleep(4000);
    await send('\x1bg', 1200);
    await until('git view in the sidebar', (t) => t.includes('[GIT]') && /CHANGES \(\d+\)|nothing to commit/.test(t));
    await send(keys.down, 200);
    await send(keys.enter, 1200);
    snap('git view with a diff');
    if (process.env.SHOT_DIR) dump(path.join(process.env.SHOT_DIR, '8-git.json'));
    await until('diff window opened', (t) => /\[\d:diff /.test(t) || t.includes('nothing to commit'));
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('Asciide exited cleanly', () => exited && exited.exitCode === 0);
  },

  async themes() {
    // Steps through the theme picker. Writes theme-<name>.json to $SHOT_DIR,
    // and picker.json, popups.json for the views a light theme can get wrong.
    const { THEMES, THEME_NAMES } = await import('../src/themes.js');
    const shot = (name) => process.env.SHOT_DIR && dump(path.join(process.env.SHOT_DIR, `${name}.json`));
    const saved = () => fs.readFileSync(process.env.ASCIIDE_CONFIG, 'utf8');
    const mono = 'NO_COLOR' in process.env;
    const blankIsPainted = () => {
      const b = term.buffer.active;
      let n = 0;
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (b.getLine(b.viewportY + y).getCell(x).isBgDefault()) n++;
      return n === 0;
    };
    await sleep(4000);
    if (process.env.THEME_SHELL) await type(`${process.env.THEME_SHELL}\r`, 2500);
    await send('\x1bo', 400);
    await type(process.env.THEME_FILE || 'server.js', 600);
    await send(keys.enter, 800);
    for (const name of THEME_NAMES) {
      await send(keys.altP, 300);
      await type('colour theme', 300);
      await send(keys.enter, 400);
      if (name === 'default') expect('the picker lists the themes', (t) => THEME_NAMES.every((n) => t.includes(THEMES[n].about)));
      if (name === 'dusk') {
        await send(keys.down, 400);
        shot('picker');
        await send(keys.esc, 400);
        await until('Esc saves nothing', () => saved().includes('"theme": "ember"'));
        await send(keys.altP, 300);
        await type('colour theme', 300);
        await send(keys.enter, 400);
      }
      await type(name, 300);
      await send(keys.enter, 900);
      await until(`${name} is saved, comments kept`, (t) => t.includes(`theme ${name}`) && saved().includes(`"theme": "${name}"`) && saved().includes('// Colour theme.'));
      if (name !== 'default' && !mono) expect(`${name} paints every cell`, blankIsPainted);
      await sleep(4500); // until the message is gone
      shot(`theme-${name}`);
    }
    await send(keys.altP, 300);
    await type('colour theme', 300);
    await send(keys.enter, 300);
    await type('paper', 200);
    await send(keys.enter, 300);
    await send('\x1bf', 300);
    await type('order', 1500);
    if (!mono) expect('search popup is painted too', blankIsPainted);
    shot('popups');
    await send(keys.esc, 300);
    await send(keys.altQ, 300);
    await send('y', 1500);
    await until('Asciide exited cleanly', () => exited && exited.exitCode === 0);
    await until('the cursor gets its own colour back', () => cursorColor === null);
  },

  // F12 / Shift+F12 / Ctrl+K I with pyright (when installed), then F12 in a
  // file no server knows, which falls back to the open files.
  async definition() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-def-'));
    fs.writeFileSync(path.join(dir, 'a.py'), 'from b import greet\n\ngreet("you")\n');
    fs.writeFileSync(path.join(dir, 'b.py'), 'import os\n\n\ndef greet(name):\n    """Say hi to someone."""\n    print("hi", name)\n');
    fs.writeFileSync(path.join(dir, 'c.lua'), 'print(add(1, 2))\n\nlocal function add(a, b)\n  return a + b\nend\n');
    const f12 = '\x1b[24~', shiftF12 = '\x1b[24;2~';
    launch(['--no-server', path.join(dir, 'a.py')], dir);
    await sleep(4000);
    await send(keys.down + keys.down, 300);
    await send(f12, 8000);
    snap('after F12 on greet');
    const server = !!findExecutable('pyright-langserver') || !!findExecutable('basedpyright-langserver') || !!findExecutable('pylsp');
    if (server) expect('F12 opens b.py at the definition', (t) => t.includes('b.py') && /def greet\(name\)/.test(t));
    await send(shiftF12, 1000);
    await until('Shift+F12 comes back to a.py', (t) => /\[\d:a\.py/.test(t) || t.includes('a.py ['));
    await send('\x0b', 200);
    await send('i', 4000);
    snap('after Ctrl+K I');
    if (server) expect('Ctrl+K I shows the docstring', (t) => t.includes('Say hi to someone'));
    else expect('Ctrl+K I says how to get a server', (t) => t.includes('npm install -g pyright'));
    await send(keys.esc, 300);
    await send('\x10', 600); // Ctrl+P: open c.lua
    await type('c.lua', 400);
    await send(keys.enter, 1500);
    await send(keys.right + keys.right + keys.right + keys.right + keys.right + keys.right + keys.right, 200);
    await send(f12, 1500);
    snap('F12 without a language server');
    const row = screen().findIndex((l) => l.includes('local function add'));
    const at = term.buffer.active;
    await until('falls back to the open files', () => at.cursorY === row && screen()[row].indexOf('add(a') === at.cursorX);
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true });
  },

  // Every use of a function and a rename; with pyright where it is installed.
  async refs() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-refs-'));
    fs.writeFileSync(path.join(dir, 'a.py'), 'from b import greet\n\ngreet("you")\n# greet everyone\n');
    fs.writeFileSync(path.join(dir, 'b.py'), 'def greet(name):\n    print("hi", name)\n\n\ngreet("me")\n');
    launch(['--no-server', path.join(dir, 'b.py')], dir);
    await until('started', (t) => /1:b\.py/.test(t));
    await sleep(3000);
    await send(keys.right.repeat(5), 300);
    await send('\x0b', 200);
    await send('r', 300);
    await until('lists the uses in both files', (t) => t.includes('USES OF greet') && t.includes('a.py:3  greet("you")') && t.includes('b.py:5'), 40000);
    const server = !screen().join('\n').includes('as text');
    snap(`uses ${server ? 'from pyright' : 'as text'}`);
    if (server) expect('the comment is not a use', (t) => !t.includes('# greet everyone'));
    await send(keys.esc, 400);
    await send('\x1bOQ', 400);
    await send('\x15', 100);
    await type('welcome', 200);
    await send(keys.enter, 500);
    await until('shows the changes first', (t) => t.includes('RENAME greet') && t.includes('b.py:5  welcome("me")'), 40000);
    snap('rename');
    await until('nothing is written yet', () => !fs.readFileSync(path.join(dir, 'b.py'), 'utf8').includes('welcome'));
    await send(keys.enter, 500);
    await until('says what it did', (t) => t.includes(`renamed greet to welcome in ${server ? '2 files' : '1 file'}`));
    await until('the open file is saved', () => fs.readFileSync(path.join(dir, 'b.py'), 'utf8').startsWith('def welcome(name)'));
    if (server) expect('and the closed one, but not its comment', () => fs.readFileSync(path.join(dir, 'a.py'), 'utf8') === 'from b import welcome\n\nwelcome("you")\n# greet everyone\n');
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  // Alt+J: the names in the open file (from pyright where it is installed),
  // Tab for the whole project.
  async symbols() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-symbols-'));
    fs.writeFileSync(path.join(dir, 'pets.py'), `class Dog:\n    def bark(self):\n        loud = 1\n        return loud\n\n${'x = 1\n'.repeat(60)}def feed(pet):\n    pass\n`);
    fs.writeFileSync(path.join(dir, 'shop.js'), 'const a = 1;\nfunction feedAll(pets) {\n}\n');
    launch(['--no-server', path.join(dir, 'pets.py')], dir);
    await until('started', (t) => /1:pets\.py/.test(t));
    await sleep(3000);
    await send('\x1bj', 1500);
    snap('names in the file');
    await until('lists the names in the file', (t) => t.includes('GO TO IN pets.py') && /class\s+Dog/.test(t) && /meth\s+bark/.test(t) && /fn\s+feed/.test(t) && !/\bloud\s+Dog/.test(t));
    await type('feed', 300);
    await send(keys.enter, 600);
    const row = screen().findIndex((l) => l.includes('def feed(pet)'));
    await until('Enter goes to the function', () => row > 0 && term.buffer.active.cursorY === row);
    await send('\x0b', 200);
    await send('j', 400);
    await type('feed', 200);
    await send('\t', 600);
    await until('Tab lists the whole project', (t) => t.includes('GO TO IN THE PROJECT') && t.includes('shop.js:2') && t.includes('pets.py:66') && t.includes('2 names'));
    snap('names in the project');
    await type('a', 300);
    await send(keys.enter, 800);
    await until('opens the other file', (t) => /2:shop\.js/.test(t) && t.includes('function feedAll'));
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  // Errors, quick fixes and parameter hints; the first two need pyright.
  async assist() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-assist-'));
    fs.writeFileSync(path.join(dir, 'main.py'), 'def area(width, height=2):\n    return width * height\n\np = Path("x")\nq = helper(1)\n\n');
    fs.writeFileSync(path.join(dir, 'tools.py'), 'def helper(n):\n    return n\n');
    launch(['--no-server', path.join(dir, 'main.py')], dir);
    await until('started', (t) => /1:main\.py/.test(t));
    await sleep(5000);
    await send('\x0b', 200);
    await send('x', 600);
    const server = screen().join('\n').includes('ERRORS AND WARNINGS');
    snap('Ctrl+K X');
    if (server) {
      await until('lists the errors', (t) => t.includes('"Path" is not defined') && t.includes('main.py:4') && t.includes('"helper" is not defined') && t.includes('2 errors, 0 warnings'));
      await send(keys.esc, 400);
      await send('\x1b[19~', 400); // F8
      await until('F8 goes to the first one', (t) => t.includes('Ln 4') || t.includes('error 1 of 2'));
      await send('\x0b', 200);
      await send('.', 500);
      await until('offers the import from the library', (t) => t.includes('QUICK FIX') && t.includes('from pathlib import Path'));
      snap('quick fix');
      await send(keys.enter, 800);
      await until('adds it', (t) => /1 \| from pathlib import Path/.test(t));
      await sleep(2500);
      await send('\x1b[19~', 400);
      await send('\x0b', 200);
      await send('.', 500);
      await until('offers the import from the project', (t) => t.includes('from tools import helper'));
      await send(keys.enter, 3000);
      await send('\x1b[19~', 400);
      await until('no errors are left', (t) => t.includes('no errors or warnings'));
    } else expect('says how to get a server', (t) => t.includes('npm install -g pyright'));
    await send(keys.esc, 400);
    await send('\x1b[1;5F', 300); // Ctrl+End
    await type('area(', 200);
    await until('shows what the call takes', (t) => /area\(width.*height/.test(t.split('\n').find((l) => l.includes('area(width') && !l.includes('def ')) || ''));
    snap('parameters');
    await type('1)', 600);
    await until('and closes with the bracket', (t) => t.split('\n').filter((l) => l.includes('area(width')).length === 1);
    await send(keys.altQ, 300);
    await send('y', 1000);
    await send('d', 500);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  // The git view against a server in a folder: branch, commit, push, stash.
  async gitops() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-gitview-'));
    const mine = path.join(dir, 'mine');
    const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
    g(dir, 'init', '-q', '--bare', '-b', 'main', 'server.git');
    g(dir, 'clone', '-q', 'server.git', 'mine');
    for (const c of [['user.name', 't'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false']]) g(mine, 'config', ...c);
    g(mine, 'checkout', '-q', '-B', 'main');
    fs.writeFileSync(path.join(mine, 'a.txt'), 'one\n');
    g(mine, 'add', '-A');
    g(mine, 'commit', '-q', '-m', 'first');
    g(mine, 'push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(mine, 'a.txt'), 'one\ntwo\n');
    launch(['--no-server', mine], mine);
    await until('started', (t) => t.includes('ASCIIDE') && /\[1:/.test(t));
    await send('\x1bg', 600);
    await until('the panel shows its keys', (t) => t.includes('p pull P push f fetch') && t.includes('z/Z stash'));
    await send('b', 500);
    snap('the branch list');
    await until('lists the branch', (t) => t.includes('BRANCHES') && t.includes('* main') && t.includes('New branch'));
    await type('new', 200);
    await send(keys.enter, 300);
    await type('topic', 200);
    await send(keys.enter, 1500);
    await until('on the new branch, in the title too', (t) => /git:topic/.test(t));
    await send('S', 500);
    await send('c', 300);
    await type('second', 200);
    await send(keys.enter);
    await until('committed', (t) => t.includes('committed: second'));
    await send('P', 500);
    await until('asks before publishing', (t) => t.includes('Publish the branch topic to origin?'));
    await send('y');
    await until('published', (t) => t.includes('published topic to origin'));
    await until('the server has it', () => g(path.join(dir, 'server.git'), 'log', '-1', '--format=%s', 'topic') === 'second');
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },

  // F5: a program that reads a line and then fails, and the jump to its error.
  async run() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide run '));
    fs.writeFileSync(path.join(dir, 'app.js'), "process.stdin.once('data', (d) => {\n  if (String(d).trim() === 'bob') oops();\n});\nconsole.log('your name?');\n");
    launch(['--no-server', dir], dir);
    await until('started', (t) => t.includes('ASCIIDE') && /\[1:/.test(t));
    await send('\x1bo', 400);
    await type('app.js', 200);
    await send(keys.enter, 500);
    await send('\x1b[15~', 2000);
    snap('F5');
    await until('runs in its own terminal', (t) => /\[\d:app\.js\]/.test(t) && t.includes('your name?'));
    await type('bob', 100);
    await send(keys.enter, 2500);
    snap('after the error');
    await until('says it failed, and where F4 goes', (t) => t.includes('failed with code 1') && t.includes('F4 goes to app.js:2'));
    await send('\x1bOS', 500);
    snap('F4');
    await until('F4 is on the line', (t) => t.includes('app.js:2   1 of') && /WINDOW \d/.test(t));
    await send('\x1b[15~', 1500);
    await until('F5 runs it again in the same terminal', (t) => /app\.js\]/.test(t) && !t.includes('3:') && !t.includes('app.js !'));
    await send('\x1b[15;2~', 3000);
    await until('Shift+F5 stops it', (t) => t.includes('stopped after'));
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  // A snippet, folding, and a program that stops at a breakpoint.
  // Editing keys as key presses, the way Windows Terminal hands them over; on
  // other systems as what a terminal with exact keys sends.
  async winkeys() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-winkeys-'));
    const file = path.join(dir, 'a.py');
    fs.writeFileSync(file, Array.from({ length: 60 }, (_, i) => `row ${i + 1}`).join('\n'));
    process.env.ASCIIDE_NO_LSP = '1'; // its marks would change what the rows look like
    const win = process.platform === 'win32';
    const press = (vk, sc, uc, mods, other) => send(win ? [1, 0].map((down) => `\x1b[${vk};${sc};${uc};${down};${mods};1_`).join('') : other, 250);
    launch(['--no-server', dir], dir);
    await until('started', (t) => t.includes('ASCIIDE') && /\[1:/.test(t));
    await sleep(2500); // the console switches to exact keys a moment later
    await send('\x1bo', 400);
    await type('a.py', 200);
    await send(keys.enter, 500);
    await until('the file is open', (t) => /1 \| row 1\b/.test(t));
    if (process.platform === 'darwin') await send('\x1b[6;3~', 250); // there Ctrl+K Down moves the line
    else {
      await press(75, 37, 11, 8, '\x0b'); // Ctrl+K
      await until('Ctrl+K says what Up and Down do', (t) => /Up\S* go 20 lines up/i.test(t));
      await press(40, 80, 0, 256, keys.down);
    }
    await until('20 lines down', (t) => /\b21:1\b|Ln 21\b|line 21\b/i.test(t));
    await press(35, 79, 0, 256, keys.end);
    await press(8, 14, 127, 8, '\x1b[127;5u'); // Ctrl+Backspace
    await until('Ctrl+Backspace deletes the word', (t) => /21 \| row\s*(\||$)/m.test(t));
    await press(38, 72, 0, 256 + 8 + 16, '\x1b[1;6A'); // Ctrl+Shift+Up
    await press(46, 83, 0, 256, '\x1b[3~');
    await until('Ctrl+Shift+Up selects 5 lines', (t) => /16 \| row\s*(\||$)/m.test(t) && /17 \| row 22\b/.test(t));
    await press(13, 28, 10, 8, '\x1b[13;5u'); // Ctrl+Enter
    await type('for', 400);
    snap('for');
    await until('the list offers the snippet', (t) => /for {2}for item in items:.*snip/.test(t));
    await send('\t', 400);
    await until('Tab writes it', (t) => /17 \| for item in items:/.test(t));
  },

  async debug() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide debug '));
    fs.writeFileSync(path.join(dir, 'app.js'), 'function twice(n) {\n  const m = n * 2;\n  return m;\n}\n\nconsole.log(twice(21));\n');
    launch(['--no-server', dir], dir);
    await until('started', (t) => t.includes('ASCIIDE') && /\[1:/.test(t));
    await send('\x1bo', 400);
    await type('app.js', 200);
    await send(keys.enter, 500);
    await send('\x0b', 200);
    await send('l', 400);
    snap('folded');
    await until('one row for the function', (t) => /1 \+ function twice\(n\) \{ {2}\.\.\. 2 lines/.test(t) && !t.includes('const m'));
    await send('\x0b', 200);
    await send('l', 400);
    await send('\x1b[B', 100);
    await send('\x1b[20~', 300);
    await until('F9 marks the line', (t) => /\* ?2 \| {3}const m/.test(t));
    await send('\x1b[15~', 500);
    await until('it stops there and shows the value', (t) => /> ?2 \| {3}const m = n \* 2;.*n = 21/.test(t) && /paused {2}F5 go on/.test(t));
    snap('paused');
    await send('\x1b[21~', 500);
    await until('F10 goes to the next line', (t) => /> ?3 \| {3}return m; {2}.*m = 42/.test(t));
    await send('\x0b', 200);
    await send('v', 600);
    snap('values');
    await until('the values', (t) => t.includes('n = 21') && t.includes('called from'));
    await send(keys.esc, 400);
    await send('\x1b[15~', 1500);
    await until('F5 lets it finish', (t) => t.includes('finished after') && /^\W*42\b/m.test(t));
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  // Handing lines to Claude Code: a stand-in that asks a question first, then
  // shows an input box like the real one.
  async claude() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-claude '));
    const fake = path.join(dir, 'fake.mjs');
    fs.writeFileSync(path.join(dir, 'a b.txt'), 'one\ntwo\nthree\n');
    fs.writeFileSync(fake, `import fs from 'node:fs';
const rule = '\u2500'.repeat(40);
let asked = false, got = '';
const box = () => process.stdout.write('\\x1b[2J\\x1b[H' + rule + '\\r\\n\\u276f ' + got + '\\r\\n' + rule + '\\r\\n');
process.stdin.setRawMode(true);
process.stdout.write('\\x1b[?2004h' + rule + '\\r\\n trust this folder?\\r\\n\\r\\n \\u276f 1. Yes\\r\\n');
process.stdin.on('data', (d) => {
  d = String(d);
  if (!asked) { asked = d === '\\r'; if (asked) box(); else process.stdout.write('EARLY'); return; }
  if (d === '\\r') { fs.writeFileSync('a b.txt', 'one\\nCHANGED\\nthree\\n'); got = 'done'; }
  else got += d.replace(/\\x1b\\[20[01]~/g, '');
  box();
});
`);
    fs.writeFileSync(process.env.ASCIIDE_CONFIG, JSON.stringify({ claude: [process.execPath, fake] }));
    launch(['--no-server', path.join(dir, 'a b.txt')], dir);
    await until('started', (t) => /1:a b\.txt/.test(t));
    await send(keys.down, 200);
    await send('\x1b[1;2B', 200); // Shift+Down
    await send('\x0b', 200);
    await send('a', 300);
    await until('opens in its own terminal', (t) => /\[\d:claude\]/.test(t) && t.includes('trust this folder?'));
    await until('waits while it asks something', (t) => t.includes('answer Claude Code first'));
    await until('and typed nothing into the question', (t) => !t.includes('EARLY'));
    await send(keys.enter, 500);
    await until('then the lines are in the prompt', (t) => t.includes('\u276f @"a b.txt#L2"'));
    await type('why?', 300);
    snap('a question');
    await until('what is typed goes on after them', (t) => t.includes('@"a b.txt#L2" why?'));
    await send(keys.enter, 500);
    await until('the window shows what it changed on disk', (t) => t.includes('2 | CHANGED'));
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  // Changing a key, and the bigger steps through a file.
  async rebind() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-rebind-'));
    fs.writeFileSync(path.join(dir, 'a.js'), Array.from({ length: 300 }, (_, i) => `const n${i + 1} = 0;`).join('\n'));
    fs.rmSync(process.env.ASCIIDE_CONFIG, { force: true });
    launch(['--no-server', path.join(dir, 'a.js')], dir);
    await until('started', (t) => /1:a\.js/.test(t));
    await send('\x1b[6;3~', 300);
    await until('Alt+PgDn moves 20 lines', (t) => /\b21 \| const n21\b/.test(t) && !/ 1 \| const n1 /.test(t));
    await send('\x07', 200);
    await type('+100');
    await send(keys.enter, 300);
    await until('Ctrl+G +100', (t) => t.includes('121 | const n121'));
    await send('\x0b', 200);
    await send('\x13', 300);
    await until('Ctrl+K Ctrl+S lists the keys', (t) => t.includes('CHANGE A KEY'));
    snap('the list');
    await type('delete line');
    await send(keys.enter, 300);
    await send('\x1bm', 300);
    snap('a new key');
    await send(keys.enter, 300);
    await until('the list shows the new key', (t) => /Delete line\(s\) +(?:Alt|Option)\+M/.test(t));
    await send('\x1b', 300);
    await send('\x1bm', 300);
    await until('and it works', (t) => !t.includes('const n121 ') && t.includes('121 | const n122'));
    await send('\x0b', 200);
    await send('i', 400);
    snap('no language server');
    await send('\x1b', 200);
    await send(keys.altQ, 300);
    await send('y', 1000);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  async look() {
    await sleep(4000);
    snap('first screen');
    await send(keys.altQ, 300);
    await send('y', 1000);
  },
};

const fn = scenarios[scenarioName];
if (!fn) {
  console.error(`unknown scenario ${scenarioName}; try: ${Object.keys(scenarios).join(', ')}`);
  process.exit(2);
}
try {
  await fn();
} finally {
  if (!exited) proc.kill();
  if (scenarioName === 'themes') fs.rmSync(path.dirname(process.env.ASCIIDE_CONFIG), { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
