// Records the tour at the top of the README: plays keys into Asciide in a
// pseudo-terminal and writes each screen, with how long to show it, as JSON.
// tools/gif.py turns that into a GIF. Run it on Linux or in WSL:
//   node tools/demo.mjs frames.json [folder with typescript-language-server]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pty from '@lydell/node-pty';
import xterm from '@xterm/headless';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [out = 'frames.json', servers = ''] = process.argv.slice(2);
const [cols, rows] = [100, 28];

// A home, a name and a project that belong to nobody.
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-demo-'));
const home = path.join(base, 'ada');
const dir = path.join(home, 'orbits');
fs.mkdirSync(dir, { recursive: true });
const put = (f, t) => fs.writeFileSync(path.join(base, f), t);
put('who.mjs', "import os from 'node:os';\nos.hostname = () => 'server';\nos.userInfo = () => ({ username: 'ada' });\n");
put('bashrc', "PS1='\\[\\e[32m\\]ada@server\\[\\e[0m\\]:~/orbits$ '\n");
put('config.json', '{ "updateCheck": false, "pwnls": false, "shell": ["bash", "--rcfile", "' + path.join(base, 'bashrc') + '", "-i"] }');
put('ada/orbits/package.json', '{ "type": "module" }\n');
put('ada/orbits/jsconfig.json', '{ "compilerOptions": { "checkJs": false } }\n');
put('ada/orbits/planets.js', `// Days a planet takes for one trip around the sun.
export function period(radius, speed) {
  return (2 * PI * radius) / speed / 86400;
}

export const planets = [
  { name: 'Venus', radius: 1.082e8, speed: 35.0 },
  { name: 'Earth', radius: 1.496e8, speed: 29.8 },
  { name: 'Mars', radius: 2.279e8, speed: 24.1 },
];
`);
put('ada/orbits/main.js', `import { period, planets } from './planets.js';

for (const p of planets) {
  const days = period(p.radius, p.speed);
  console.log(p.name.padEnd(8), days.toFixed(0), 'days');
}
`);
const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
g('init', '-q', '-b', 'main');
g('add', '-A');
g('-c', 'user.name=Ada', '-c', 'user.email=ada@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Orbits', `--date=${Math.floor(Date.now() / 1000) - 20 * 86400} +0000`);

const env = { HOME: home, USER: 'ada', TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'C.UTF-8', SHELL: '/bin/bash', ASCIIDE_CONFIG: path.join(base, 'config.json') };
env.PATH = [servers && path.join(path.resolve(servers), 'node_modules/.bin'), path.dirname(process.execPath), '/usr/bin', '/bin'].filter(Boolean).join(':');
const term = new xterm.Terminal({ cols, rows, allowProposedApi: true });
const proc = pty.spawn(process.execPath, ['--import', pathToFileURL(path.join(base, 'who.mjs')).href, path.join(root, 'bin/asciide.js'), '--no-server', dir], { name: 'xterm-256color', cols, rows, cwd: dir, env });
proc.onData((d) => term.write(d));
term.onData((d) => proc.write(d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => Array.from({ length: rows }, (_, y) => term.buffer.active.getLine(term.buffer.active.viewportY + y).translateToString(true)).join('\n');
async function until(want) {
  for (const t0 = Date.now(); !text().includes(want); await sleep(50)) {
    if (Date.now() - t0 > 15000) throw new Error(`waited for "${want}":\n${text()}`);
  }
}

const frames = [];
let caption = '';
function frame(ms) {
  const b = term.buffer.active;
  const cell = b.getNullCell();
  const cells = [];
  for (let y = 0; y < rows; y++) {
    const row = [];
    for (let x = 0; x < cols; x++) {
      b.getLine(b.viewportY + y).getCell(x, cell);
      const col = (rgb, pal, v) => (rgb ? ['rgb', v] : pal ? ['p', v] : ['d', 0]);
      const flags = (cell.isBold() ? 'b' : '') + (cell.isInverse() ? 'i' : '') + (cell.isDim() ? 'd' : '');
      row.push([cell.getWidth() ? cell.getChars() || ' ' : '', col(cell.isFgRGB(), cell.isFgPalette(), cell.getFgColor()), col(cell.isBgRGB(), cell.isBgPalette(), cell.getBgColor()), flags]);
    }
    cells.push(row);
  }
  frames.push({ ms, caption, cells, cursor: term._core.coreService.isCursorHidden ? null : { x: b.cursorX, y: b.cursorY } });
}
async function press(keys, wait = 300) {
  proc.write(keys);
  await sleep(wait);
}
async function type(s) {
  for (const c of s) {
    await press(c, 60);
    frame(110);
  }
}
const say = (s) => (caption = s);
const [enter, up, f2, f4, f5] = ['\r', '\x1b[A', '\x1bOQ', '\x1bOS', '\x1b[15~'];

try {
  await until('orbits$');
  // Off the record: F5 is to run main.js.
  await press('\x1bo');
  await press('main.js');
  await press(enter, 1500);
  await press('\x1b[15;5~');
  await press('another');
  await press(enter);
  await press('node main.js' + enter);
  await until('failed with code 1');
  await press('\x1btx', 800);
  await press('\x1bw' + 'w', 4000);

  frame(1800);
  say('F5   run');
  await press(f5);
  await until('failed with code 1');
  await sleep(500);
  frame(2600);
  say('F4   go to the error');
  await press(f4);
  await until('WINDOW 2');
  frame(2200);
  say('fix it');
  await type('Math.');
  await press('\x1b[D\x1b[C', 300); // closes the list of suggestions
  frame(1200);
  say('F5   run again');
  await press(f5);
  await until('688 days');
  await sleep(500);
  frame(2600);
  say('F2   rename, in every file');
  await press('\x1bww');
  await press(up + '\x1b[H' + '\x1b[C'.repeat(18));
  await press(f2);
  await press('\x15', 100);
  frame(900);
  await type('orbitDays');
  frame(500);
  await press(enter);
  await until('RENAME period');
  frame(3000);
  await press(enter);
  await until('renamed period');
  frame(2200);
  say('Alt+G   what changed');
  await press('\x1bg', 600);
  await press(enter, 600);
  frame(2800);
  say('Ctrl+K B   who changed each line');
  await press('\x1b2', 300);
  await press('\x0b', 100);
  await press('b');
  await until('not committed');
  await until('Ada');
  frame(3500);
  fs.writeFileSync(out, JSON.stringify({ cols, rows, frames }));
  console.log(`${frames.length} frames, ${(frames.reduce((s, f) => s + f.ms, 0) / 1000).toFixed(1)} s`);
} finally {
  proc.kill();
  fs.rmSync(base, { recursive: true, force: true });
}
