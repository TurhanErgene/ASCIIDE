import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { codeStamp } from './build.js';
import { addFolder } from './recent.js';
import { winMouseInput } from './winconsole.js';
import { hasTruecolor } from './theme.js';
import { macTerminal } from './mackeys.js';
import { poolEnv } from './scan.js';
import { LEAVE_SCREEN, connect, logPath, readMessages, restartPath, send, sessionInfo, sessionList } from './session.js';

// The foreground half of a session: connects this terminal to a background
// session server (starting one if needed) and relays keys and screen.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'asciide.js');

function startServer(name, cwd) {
  const log = fs.openSync(logPath(name), 'a');
  const child = spawn(process.execPath, [BIN, '--server', name, cwd], {
    cwd,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
    env: poolEnv(),
  });
  child.unref();
  fs.closeSync(log);
}

// Start a server for the session and connect to it, or null.
async function startAndConnect(name, cwd) {
  startServer(name, cwd);
  for (let i = 0; i < 200; i++) {
    await sleep(50);
    const s = await connect(name);
    if (s) return s;
  }
  return null;
}

// Wait until nobody answers for the session any more.
async function waitGone(name) {
  for (let i = 0; i < 100; i++) {
    const s = await connect(name, { clean: true });
    if (!s) return true;
    s.destroy();
    await sleep(50);
  }
  return false;
}

// End a session and wait until it is gone. False when there is none.
export async function endNamed(name) {
  const info = await sessionInfo(name);
  const s = await connect(name);
  if (!s) return false;
  await endSession(s);
  if (info) addFolder(info.cwd, { at: info.stamp === undefined ? info.started : Date.now() });
  return waitGone(name);
}

function endSession(sock) {
  return new Promise((resolve) => {
    sock.on('close', resolve);
    sock.resume(); // the goodbye must be read, or the socket never closes
    send(sock, { t: 'kill' });
  });
}

// Read one key from the terminal.
function askKey(text) {
  process.stdout.write(text);
  const { stdin } = process;
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve) => {
    stdin.once('data', (d) => {
      stdin.pause();
      stdin.setRawMode(false);
      process.stdout.write('\n');
      resolve(String(d));
    });
  });
}

// Sessions from before Asciide could restart itself cannot say that they are
// old, so ask here. Returns false to leave, true to go on.
async function offerRestart(name, info) {
  const n = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
  const unsaved = info.dirty ? `, ${info.dirty} with UNSAVED changes` : '';
  const k = await askKey(
    `Session "${name}" was started by an older Asciide and still runs that version.\n` +
      `Restarting it closes ${n(info.shells, 'shell')} and ${n(info.windows, 'file window')}${unsaved}.\n` +
      '  r  restart with the new version    Enter  go on with the old one    q  leave  ',
  );
  if (k === 'q' || k === '\x03' || k === '\x1b') return false;
  if (k.toLowerCase() !== 'r') return true;
  if (info.dirty && (await askKey(`Throw away the unsaved changes in ${n(info.dirty, 'window')}?  y yes  n no, go on with the old version  `)).toLowerCase() !== 'y') return true;
  await endNamed(name);
  return true;
}

export async function attach(name, { cwd = null, open = null } = {}) {
  const info = await sessionInfo(name);
  if (info) cwd = info.cwd; // where a restart starts it again
  if (info && info.stamp === undefined && !(await offerRestart(name, info))) process.exit(0);
  let sock = await connect(name, { clean: true });
  let created = false;
  if (!sock) {
    if (!cwd) {
      const all = (await sessionList()).map((s) => `${s.id} ${s.name}`).join(', ');
      process.stderr.write(`acd: no session named "${name}". Running sessions: ${all || 'none'}\n`);
      process.exit(1);
    }
    sock = await startAndConnect(name, cwd);
    created = true;
    if (!sock) {
      // Show why, not only where it is written.
      let why = '';
      try {
        why = fs.readFileSync(logPath(name), 'utf8').trim().split('\n').slice(-6).join('\n');
      } catch {
        /* no log */
      }
      process.stderr.write(`acd: the session server did not start; see ${logPath(name)}\n${why ? `${why}\n` : ''}`);
      process.exit(1);
    }
  }

  const stdin = process.stdin;
  const stdout = process.stdout;
  if (cwd) addFolder(cwd);
  let reason = null;
  let id = null; // the session's number, told when we leave it
  let cursorSet = false; // a theme changed the cursor colour
  stdin.setRawMode(true);
  if (loadConfig().cfg?.mouse !== false) winMouseInput();
  stdin.setEncoding('utf8');
  stdin.on('data', (d) => send(sock, { t: 'in', d }));
  stdin.resume();
  stdout.on('resize', () => send(sock, { t: 'size', cols: stdout.columns, rows: stdout.rows }));
  // Our terminal closing (SSH dropped) must not end the session: just leave.
  for (const sig of ['SIGHUP', 'SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));

  const hello = (isNew, file) => send(sock, { t: 'attach', cols: stdout.columns || 80, rows: stdout.rows || 24, truecolor: hasTruecolor(), mac: macTerminal(), created: isNew, open: file });
  const follow = () => {
    readMessages(sock, (m) => {
      if (m.t === 'out') {
        if (m.d.includes('\x1b]12;')) cursorSet = true;
        stdout.write(m.d);
      }
      else if (m.t === 'bye') ({ reason, id } = { id, ...m });
    });
    sock.on('close', async () => {
      if (reason === 'restart') {
        reason = null;
        stdout.write(`restarting session "${name}"...\n`);
        const next = (await waitGone(name)) ? await startAndConnect(name, cwd) : null;
        if (!next) {
          stdout.write(`[the session did not start again; see ${logPath(name)}. Your open files are kept in ${restartPath(name)}, and come back with the next "acd"]\n`);
          process.exit(1);
        }
        sock = next;
        follow();
        return hello(true, null);
      }
      if (!reason || reason === 'crashed') stdout.write((cursorSet ? '\x1b]112\x07' : '') + LEAVE_SCREEN);
      try {
        stdin.setRawMode(false);
      } catch {
        /* not a TTY any more */
      }
      const msg = {
        detached: `[detached from session "${name}" - run "acd" again (or "acd attach ${id || name}") to come back]`,
        stolen: `[session "${name}" was attached from another terminal]`,
        quit: null,
        killed: `[session "${name}" was ended]`,
        crashed: `[session "${name}" crashed - see ${logPath(name)}]`,
      };
      const text = reason ? msg[reason] : `[lost the connection to session "${name}"]`;
      if (text) stdout.write(text + '\n');
      process.exit(reason === 'crashed' || !reason ? 1 : 0);
    });
  };
  follow();
  hello(created, open);
}

export async function list() {
  const rows = [];
  const stamp = codeStamp();
  for (const i of await sessionList()) {
    const mins = Math.round((Date.now() - i.started) / 60000);
    const age = mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}m`;
    const bits = [`${i.shells} shell${i.shells === 1 ? '' : 's'}`, `${i.windows} window${i.windows === 1 ? '' : 's'}`];
    if (i.dirty) bits.push(`${i.dirty} unsaved`);
    if (i.stamp !== stamp) bits.push('old version');
    rows.push([`${i.id}  ${i.name}`, i.attached ? 'attached' : 'detached', age, bits.join(', '), i.cwd]);
  }
  if (!rows.length) return void process.stdout.write('no Asciide sessions running\n');
  const w = [0, 1, 2, 3].map((c) => Math.max(...rows.map((r) => r[c].length)));
  for (const r of rows) process.stdout.write(r.map((v, c) => (c < 4 ? v.padEnd(w[c]) : v)).join('   ') + '\n');
}

export async function kill(name) {
  const info = await sessionInfo(name);
  if (info?.dirty && process.stdin.isTTY) {
    const k = await askKey(`"${name}" has unsaved changes in ${info.dirty} window${info.dirty === 1 ? '' : 's'}. End it anyway?  y yes  n no  `);
    if (k.toLowerCase() !== 'y') return;
  }
  if (!(await endNamed(name))) {
    process.stderr.write(`acd: no session named "${name}" (see acd ls)\n`);
    process.exit(1);
  }
  process.stdout.write(`ended session "${name}"\n`);
}
