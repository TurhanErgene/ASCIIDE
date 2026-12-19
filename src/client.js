import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { winMouseInput } from './winconsole.js';
import { hasTruecolor } from './theme.js';
import { LEAVE_SCREEN, connect, logPath, readMessages, send, sessionInfo, sessionNames } from './session.js';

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
    env: process.env,
  });
  child.unref();
  fs.closeSync(log);
}

export async function attach(name, { cwd = null, open = null } = {}) {
  let sock = await connect(name, { clean: true });
  let created = false;
  if (!sock) {
    if (!cwd) {
      process.stderr.write(`acd: no session named "${name}". Running sessions: ${sessionNames().join(', ') || 'none'}\n`);
      process.exit(1);
    }
    startServer(name, cwd);
    created = true;
    for (let i = 0; i < 200 && !sock; i++) {
      await sleep(50);
      sock = await connect(name);
    }
    if (!sock) {
      process.stderr.write(`acd: the session server did not start; see ${logPath(name)}\n`);
      process.exit(1);
    }
  }

  const stdin = process.stdin;
  const stdout = process.stdout;
  let reason = null;
  let cursorSet = false; // a theme changed the cursor colour
  stdin.setRawMode(true);
  if (loadConfig().cfg?.mouse !== false) winMouseInput();
  stdin.setEncoding('utf8');
  stdin.on('data', (d) => send(sock, { t: 'in', d }));
  stdin.resume();
  stdout.on('resize', () => send(sock, { t: 'size', cols: stdout.columns, rows: stdout.rows }));
  // Our terminal closing (SSH dropped) must not end the session: just leave.
  for (const sig of ['SIGHUP', 'SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));

  readMessages(sock, (m) => {
    if (m.t === 'out') {
      if (m.d.includes('\x1b]12;')) cursorSet = true;
      stdout.write(m.d);
    }
    else if (m.t === 'bye') reason = m.reason;
  });
  sock.on('close', () => {
    if (!reason || reason === 'crashed') stdout.write((cursorSet ? '\x1b]112\x07' : '') + LEAVE_SCREEN);
    try {
      stdin.setRawMode(false);
    } catch {
      /* not a TTY any more */
    }
    const msg = {
      detached: `[detached from session "${name}" - run "acd" again (or "acd attach ${name}") to come back]`,
      stolen: `[session "${name}" was attached from another terminal]`,
      quit: null,
      killed: `[session "${name}" was ended]`,
      crashed: `[session "${name}" crashed - see ${logPath(name)}]`,
    };
    const text = reason ? msg[reason] : `[lost the connection to session "${name}"]`;
    if (text) stdout.write(text + '\n');
    process.exit(reason === 'crashed' || !reason ? 1 : 0);
  });
  send(sock, { t: 'attach', cols: stdout.columns || 80, rows: stdout.rows || 24, truecolor: hasTruecolor(), created, open });
}

export async function list() {
  const names = sessionNames();
  if (!names.length) return void process.stdout.write('no Asciide sessions running\n');
  const rows = [];
  for (const n of names) {
    const i = await sessionInfo(n);
    if (!i) continue;
    const mins = Math.round((Date.now() - i.started) / 60000);
    const age = mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}m`;
    const bits = [`${i.shells} shell${i.shells === 1 ? '' : 's'}`, `${i.windows} window${i.windows === 1 ? '' : 's'}`];
    if (i.dirty) bits.push(`${i.dirty} unsaved`);
    rows.push([n, i.attached ? 'attached' : 'detached', age, bits.join(', '), i.cwd]);
  }
  if (!rows.length) return void process.stdout.write('no Asciide sessions running\n');
  const w = [0, 1, 2, 3].map((c) => Math.max(...rows.map((r) => r[c].length)));
  for (const r of rows) process.stdout.write(r.map((v, c) => (c < 4 ? v.padEnd(w[c]) : v)).join('   ') + '\n');
}

export async function kill(name) {
  const s = await connect(name);
  if (!s) {
    process.stderr.write(`acd: no session named "${name}"\n`);
    process.exit(1);
  }
  send(s, { t: 'kill' });
  await new Promise((r) => s.on('close', r));
  process.stdout.write(`ended session "${name}"\n`);
}
