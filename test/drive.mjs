// End-to-end driver: runs ASE inside a pseudo-terminal, plays keystrokes and
// prints what the screen looks like. Usage:
//   node test/drive.mjs [scenario] [cols] [rows]
// Scenarios live at the bottom of this file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pty from '@lydell/node-pty';
import xterm from '@xterm/headless';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const [scenarioName = 'tour', colsArg = '110', rowsArg = '32'] = process.argv.slice(2);
const cols = Number(colsArg);
let rows = Number(rowsArg);

const term = new xterm.Terminal({ cols, rows, allowProposedApi: true });
const proc = pty.spawn(process.execPath, [path.join(root, 'bin', 'ase.js'), root], {
  name: 'xterm-256color',
  cols,
  rows,
  cwd: root,
  env: { ...process.env, TERM: 'xterm-256color' },
});
let exited = null;
proc.onData((d) => term.write(d));
proc.onExit((e) => (exited = e));
term.onData((d) => proc.write(d));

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

async function type(s, wait = 300) {
  for (const ch of s) proc.write(ch);
  await sleep(wait);
}

const scenarios = {
  async tour() {
    await sleep(4000);
    snap('start: terminal 1 focused, welcome in the editor');
    expect('terminal 1 tab shown', (t) => /\[1:\w+\]/.test(t));
    expect('welcome art shown', (t) => t.includes('/_/   \\_\\|____/ |_____|'));

    await type('echo hello-from-ase\r', 2000);
    expect('shell ran a command', (t) => /^\|hello-from-ase/m.test(t) || t.includes('\nhello-from-ase') || /\|hello-from-ase/.test(t));

    await send(keys.ctrlT, 300);
    snap('Ctrl+T pressed in a shell: listening for a digit');
    expect('status bar shows T chord', (t) => t.includes(' T > '));
    await send('2', 3500);
    snap('T then 2: second terminal opened');
    expect('terminal 2 tab active', (t) => t.includes('[2:'));

    await send(keys.altT, 200);
    await send('1', 800);
    expect('Alt+T 1 returns to terminal 1', (t) => t.includes('[1:') && t.includes('TERMINAL 1'));

    await send(keys.altE, 400);
    expect('Alt+E focuses explorer', (t) => t.includes(' EXPLORER '));
    await send(keys.end, 200);
    await send(keys.enter, 800);
    snap('opened the last file in the explorer as window 1');
    expect('window 1 open', (t) => /\[1:[^\]]+\]/.test(t) && t.includes('WINDOW 1'));

    await send(keys.altP, 300);
    await type('keyboard', 300);
    snap('command palette filtered to "keyboard"');
    await send(keys.enter, 600);
    expect('help opened as window 2', (t) => t.includes('[2:keys]'));

    await send(keys.altW, 200);
    await send('1', 500);
    expect('Alt+W 1 switches to window 1', (t) => t.includes('WINDOW 1'));

    // Ctrl+W in a shell must still delete a word when no digit follows.
    await send(keys.altT, 200);
    await send('1', 600);
    await type('echo keep dropme', 400);
    await send(keys.ctrlW, 200);
    await type('word\r', 2000);
    snap('Ctrl+W passthrough: "echo keep dropme" ^W "word"');
    expect('Ctrl+W reached the shell as delete-word', (t) => /echo keep word\s/.test(t) && !t.includes('dropmeword'));

    await send(keys.altQ, 300);
    snap('Alt+Q asks to quit');
    await send('y', 1500);
    expect('ASE exited cleanly', () => exited && exited.exitCode === 0);
  },

  async keys() {
    await sleep(4000);
    await type('echo abcXY', 300);
    await send('\x7f', 100);
    await send('\x7f', 100);
    await type('\r', 1500);
    expect('Backspace edits the shell line', (t) => /echo abc\s/.test(t) && !t.includes('abcXY'));
    await send('\x1b[A', 400); // history recall through the arrow key
    expect('Up arrow recalls history', (t) => (t.match(/echo abc/g) || []).length >= 2);
    await send('\x03', 600);
    expect('Ctrl+C reaches the shell, ASE keeps running', () => !exited);
    proc.resize(80, 24);
    term.resize(80, 24);
    rows = 24;
    await sleep(1200);
    snap('after resizing to 80x24');
    expect('layout follows a resize', (t) => t.split('\n')[23].includes('TERMINAL 1'));
    proc.resize(50, 16);
    term.resize(50, 16);
    rows = 16;
    await sleep(1200);
    snap('after resizing to 50x16 (sidebar hides)');
    await send(keys.altE, 400);
    snap('narrow: explorer takes the whole width');
    expect('narrow explorer visible', (t) => t.includes('EXPLORER'));
    await send(keys.altQ, 300);
    await send('y', 1500);
    expect('ASE exited cleanly', () => exited && exited.exitCode === 0);
  },

  async kitty() {
    // Simulates a terminal speaking the kitty keyboard protocol. Note: on
    // Windows, ConPTY drops CSI-u input, so this only passes on Linux/macOS.
    await sleep(4000);
    await send(keys.csT, 300);
    expect('Ctrl+Shift+T (CSI u) starts the T chord', (t) => t.includes(' T > '));
    await send('3', 3500);
    expect('T 3 opens terminal 3', (t) => t.includes('[3:'));
    await send(keys.csW, 300);
    expect('Ctrl+Shift+W (CSI u) starts the W chord', (t) => t.includes(' W > '));
    await send(keys.esc, 300);
    snap('after kitty-style chords');
    await send(keys.altQ, 300);
    await send(keys.altQ, 1500);
    expect('Alt+Q twice quits', () => exited && exited.exitCode === 0);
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
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
