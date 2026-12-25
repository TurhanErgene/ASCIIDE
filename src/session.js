import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// Session plumbing shared by the background server and the client that
// connects a terminal to it. Messages are newline-delimited JSON:
//   client -> server  attach {cols, rows, truecolor, mac} | in {d} | size {cols, rows} | info | kill
//   server -> client  out {d} | bye {reason} | info {...}
// bye with the reason 'restart' asks the client to start a new server and
// attach to it.

// alt screen, no autowrap, hide cursor, bracketed paste, kitty keyboard
// protocol (disambiguate), then ask whether kitty mode stuck + device attrs.
export const ENTER_SCREEN = '\x1b[?1049h\x1b[?7l\x1b[?25l\x1b[?2004h\x1b[>1u\x1b[?u\x1b[c';
export const MOUSE_ON = '\x1b[?1002h\x1b[?1006h';
export const MOUSE_OFF = '\x1b[?1002l\x1b[?1006l';
export const LEAVE_SCREEN = '\x1b[?1002l\x1b[?1006l\x1b[<u\x1b[?2004l\x1b[?7h\x1b[0m\x1b[?25h\x1b[?1049l';

const WIN = process.platform === 'win32';

function userName() {
  try {
    return os.userInfo().username.replace(/[^\w.-]/g, '_') || 'user';
  } catch {
    return 'user';
  }
}

// A session name safe for file and pipe names. A Mac takes no socket path over
// 103 bytes, and its folder for temporary files is some 50 of them.
const NAME_MAX = process.platform === 'darwin' ? 30 : 40;
export function cleanName(s) {
  const n = String(s || '').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, NAME_MAX);
  return n || 'main';
}

// Private folder for the Unix sockets (only this user may enter it).
export function sessionDir() {
  const dir = WIN
    ? path.join(os.tmpdir(), `asciide-${userName()}`)
    : process.env.XDG_RUNTIME_DIR
      ? path.join(process.env.XDG_RUNTIME_DIR, 'asciide')
      : path.join(os.tmpdir(), `asciide-${process.getuid()}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!WIN) {
    const st = fs.statSync(dir);
    if (st.uid !== process.getuid() || (st.mode & 0o077) !== 0) {
      throw new Error(`${dir} must belong to you and be private (chmod 700)`);
    }
  }
  return dir;
}

const PIPE_PREFIX = () => `asciide-${userName()}-`;

export function sockPath(name) {
  return WIN ? `\\\\.\\pipe\\${PIPE_PREFIX()}${name}` : path.join(sessionDir(), `${name}.sock`);
}

export function logPath(name) {
  return path.join(sessionDir(), `${name}.log`);
}

// Where a restarting session leaves its open files for its next server.
export function restartPath(name) {
  return path.join(sessionDir(), `${name}.restart.json`);
}

export function sessionNames() {
  try {
    if (WIN) {
      const pre = PIPE_PREFIX();
      return fs.readdirSync('\\\\.\\pipe\\').filter((n) => n.startsWith(pre)).map((n) => n.slice(pre.length));
    }
    return fs.readdirSync(sessionDir()).filter((n) => n.endsWith('.sock')).map((n) => n.slice(0, -5));
  } catch {
    return [];
  }
}

export function send(sock, msg) {
  if (sock && !sock.destroyed && sock.writable) sock.write(JSON.stringify(msg) + '\n');
}

// Call onMsg for every JSON line that arrives on sock.
export function readMessages(sock, onMsg) {
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      onMsg(msg);
    }
  });
}

// Resolves to a connected socket, or null when nothing is listening.
// A dead Unix socket file left by a crashed server is removed when clean=true.
export function connect(name, { clean = false } = {}) {
  const p = sockPath(name);
  return new Promise((resolve) => {
    const s = net.connect(p);
    s.once('connect', () => {
      s.removeAllListeners('error');
      s.on('error', () => {});
      resolve(s);
    });
    s.once('error', (e) => {
      if (clean && !WIN && e.code === 'ECONNREFUSED') {
        try {
          fs.unlinkSync(p);
        } catch {
          /* already gone */
        }
      }
      resolve(null);
    });
  });
}

// Every running session, by number. A session keeps its number for life; ones
// too old to have their own get the lowest free ones, oldest first.
export async function sessionList(except = null) {
  const names = sessionNames().filter((n) => n !== except);
  const list = (await Promise.all(names.map((n) => sessionInfo(n)))).filter(Boolean);
  return numbered(list);
}

export function numbered(list) {
  const used = new Set();
  const rest = [];
  const byAge = [...list].sort((a, b) => a.started - b.started);
  for (const s of byAge) {
    if (s.id && !used.has(s.id)) used.add(s.id);
    else rest.push(s);
  }
  for (const s of rest) used.add((s.id = freeNumber(used)));
  return byAge.sort((a, b) => a.id - b.id);
}

export function freeNumber(used) {
  let i = 1;
  while (used.has(i)) i++;
  return i;
}

// The name of the session the user means: its number (see "acd ls") or name.
export async function findSession(ref) {
  const n = /^\d+$/.test(ref) && (await sessionList()).find((s) => s.id === Number(ref));
  return n ? n.name : cleanName(ref);
}

// Ask a running session about itself.
export async function sessionInfo(name, timeout = 1500) {
  const s = await connect(name);
  if (!s) return null;
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      s.destroy();
      resolve(null);
    }, timeout);
    readMessages(s, (m) => {
      if (m.t !== 'info') return;
      clearTimeout(t);
      s.destroy();
      resolve(m);
    });
    send(s, { t: 'info' });
  });
}
