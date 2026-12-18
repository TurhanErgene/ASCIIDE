// Smoke test of the test box: connects over real SSH (like a user would),
// drives Asciide with keystrokes and checks the screen. Run after up.ps1:
//   node test-env/check.mjs            (SHOT_DIR=folder to save screen dumps)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pty from '@lydell/node-pty';
import xterm from '@xterm/headless';

const here = path.dirname(fileURLToPath(import.meta.url));
const key = path.join(here, '.keys', 'id_ase');
const known = path.join(here, '.keys', 'known_hosts');
const cols = 110;
const rows = 32;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let term;
let proc;
let exited = null;

function connect(remote = 'acd ~/demo') {
  term = new xterm.Terminal({ cols, rows, allowProposedApi: true });
  exited = null;
  const args = ['-tt', '-p', '2222', '-i', key, '-o', 'IdentitiesOnly=yes', '-o', `UserKnownHostsFile=${known}`,
    '-o', 'StrictHostKeyChecking=accept-new', '-o', 'LogLevel=ERROR', 'tester@127.0.0.1', remote];
  const p = pty.spawn(process.platform === 'win32' ? 'ssh.exe' : 'ssh', args, { name: 'xterm-256color', cols, rows, env: { ...process.env, TERM: 'xterm-256color' } });
  const t = term;
  p.onData((d) => t.write(d));
  p.onExit((e) => {
    if (proc === p) exited = e;
  });
  t.onData((d) => p.write(d));
  proc = p;
}

const screen = () => {
  const b = term.buffer.active;
  const out = [];
  for (let y = 0; y < rows; y++) out.push(b.getLine(b.viewportY + y).translateToString(true));
  return out.join('\n');
};

function dump(name) {
  if (!process.env.SHOT_DIR) return;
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
      row.push([cell.getWidth() === 0 ? '' : cell.getChars() || ' ', fg, bg, (cell.isBold() ? 'b' : '') + (cell.isInverse() ? 'i' : '') + (cell.isDim() ? 'd' : '')]);
    }
    cells.push(row);
  }
  const cursor = term._core?.coreService?.isCursorHidden ? null : { x: b.cursorX, y: b.cursorY };
  fs.writeFileSync(path.join(process.env.SHOT_DIR, `${name}.json`), JSON.stringify({ cols, cells, cursor }));
}

const results = [];
const expect = (label, pred) => {
  const ok = !!pred(screen());
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) console.log(screen());
};
const send = async (s, wait = 300) => {
  proc.write(s);
  await sleep(wait);
};
const type = async (s, wait = 300) => {
  for (const c of s) proc.write(c);
  await sleep(wait);
};

// Start clean: no session left from an earlier run.
connect('acd kill demo; true');
await sleep(2500);

connect();
await sleep(4000);
expect('Asciide opens over SSH with the demo project', (t) => t.includes('[demo]') && t.includes('src/'));
expect('the first terminal is a Linux bash shell', (t) => /\[1:bash\]/.test(t));
await type('echo hello-from-linux; uname -s\r', 1500);
expect('commands run in the remote shell', (t) => t.includes('hello-from-linux') && t.includes('Linux'));
dump('box-1-start');

await send('\x1bg', 1200);
expect('git panel shows staged and changed files', (t) => /STAGED \(1\)/.test(t) && /CHANGES \(3\)/.test(t));
await send('\x1bj', 100);
await send('j', 200);
await send('\r', 1200);
expect('Enter shows a diff', (t) => /\[\d:diff /.test(t));
dump('box-2-git');

await send('\x1bf', 300);
await type('TODO', 2000);
expect('search finds TODOs across files', (t) => /matches in \d+ files/.test(t) && t.includes('src/orders.js'));
dump('box-3-search');
await send('\r', 800);

await send('\x1bo', 400);
await type('report.py', 800);
await send('\r', 1000);
await send('\x1b[1;5F', 200); // Ctrl+End
await send('\r', 200);
await type('json.du', 6000); // pyright starts on first use
expect('Python completion from pyright: json.du -> dump, dumps (fn)', (t) => /dump\s+fn/.test(t) && /dumps\s+fn/.test(t));
dump('box-4-complete');
await send('\t', 400);
expect('Tab inserts the completion', (t) => /json\.dump\s/.test(t));
await send('\r', 200);
await type('not_defined_x', 5000);
expect('pyright errors show in the gutter and status bar', (t) => /\bE \s*not_defined_x/.test(t) && /error: .*not_defined_x/.test(t));
dump('box-5-error');
await send('\x13', 500); // save, so quitting does not ask

await send('\x1bd', 1500);
expect('Alt+D detaches and ends the SSH command', () => exited && exited.exitCode === 0);

connect();
await sleep(3000);
expect('reconnecting brings the session back', (t) => t.includes('hello-from-linux'));

proc.kill(); // the connection dies without a goodbye
await sleep(1500);
connect('acd ls');
await sleep(2500);
expect('acd ls shows the session still running', (t) => /demo\s+detached/.test(t));

connect();
await sleep(3000);
expect('and it reattaches after a dropped connection', (t) => t.includes('hello-from-linux'));
await send('\x1bq', 400);
await send('y', 2000);
expect('Alt+Q then y quits for real', () => exited && exited.exitCode === 0);

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
