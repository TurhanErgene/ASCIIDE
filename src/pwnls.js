import { execFile } from 'node:child_process';
import path from 'node:path';
import { findExecutable } from './lsp.js';

// Secrets, found by pwnls (https://github.com/TurhanErgene/pwnls) when it is
// installed: marks in the file tree, a scan on request, and a look at what is
// staged before a commit. pwnls never prints a secret, only its kind and line.

export const PWNLS_URL = 'https://github.com/TurhanErgene/pwnls';
const PLAIN = ['--no-icons', '--no-color'];
const DEPTH = 40;

export const ABOUT = `Scan for secrets
================

Asciide can find API keys, .env files and private keys in this folder, even
renamed ones, and warn you before one ends up in a commit. The search is done
by pwnls, a separate free tool by the maker of Asciide. It is not installed
here, or not on the PATH.

Install it (needs Python 3.8 or newer):

  pipx install git+${PWNLS_URL}

Then run F1 > "Git: Scan for secrets" again.

Other ways to install it: ${PWNLS_URL}
Is it somewhere else? Say how to run it in the settings:

  "pwnls": ["python", "/path/to/pwnls.py"]

"pwnls": false turns all of this off.
`;

// How to run pwnls: [command, ...args], or null when it is missing or off.
export function pwnlsCommand(own) {
  if (own === false) return null;
  if (Array.isArray(own) && own.length) return [findExecutable(own[0]) || own[0], ...own.slice(1)];
  const exe = findExecutable('pwnls');
  return exe ? [exe] : null;
}

function run([cmd, ...pre], args, cwd, timeout) {
  return new Promise((resolve) => {
    const done = (e, out = '', err = '') => resolve({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(out), err: String(err).trim() || (e?.killed ? `no answer after ${timeout / 1000} seconds` : e?.message || '') });
    try {
      execFile(cmd, [...pre, ...args], { cwd, timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 1 << 26 }, done);
    } catch (e) {
      done(e);
    }
  });
}

// "SECRET: npm token on line 3, already in git!" -> { kind, line, state }
function parseTags(s) {
  const m = /(?:^|, )SECRET(?:: ([^,]*?)(?: on line (\d+))?)?(?=,|$)/.exec(s);
  if (!m) return null;
  const state = s.includes('already in git!') ? 'committed' : /git would commit it!|not in \.gitignore!/.test(s) ? 'exposed' : 'safe';
  return { kind: m[1] || 'secret file', line: Number(m[2]) || 0, state };
}

// The secrets in what `pwnls -t` prints: [{ path, kind, line, state }].
export function parseTree(out, root) {
  const dirs = [root];
  const found = [];
  for (const l of out.split(/\r?\n/)) {
    const m = /^((?:│ {3}| {4})*)[├└]── (.*)$/.exec(l);
    if (!m) continue;
    const depth = m[1].length / 4;
    const cut = m[2].lastIndexOf('  ← ');
    const name = (cut < 0 ? m[2] : m[2].slice(0, cut)).replace(/ → .*$/, '');
    const p = path.join(dirs[depth] ?? root, name);
    if (name.endsWith('/')) dirs[depth + 1] = p;
    const hit = cut < 0 ? null : parseTags(m[2].slice(cut + 4));
    if (hit) found.push({ path: p.replace(/[\\/]$/, ''), ...hit });
  }
  return found;
}

// Every secret below root. Throws with a reason when it could not look.
export async function scan(cmd, root, timeout = 120000) {
  const r = await run(cmd, ['-t', '-L', String(DEPTH), '-a', ...PLAIN, root], root, timeout);
  if (!/^[✓⚠]/m.test(r.out)) throw new Error(r.err.split(/\r?\n/).pop() || `pwnls stopped with code ${r.code}`);
  const skipped = /^\s*not checked: (.*)$/m.exec(r.out)?.[1] || '';
  return { found: parseTree(r.out, root), skipped };
}

// The secrets in what is staged: [{ path, kind, line }], paths from the
// repository's top. Throws when it could not look.
export async function scanStaged(cmd, root, timeout = 30000) {
  const r = await run(cmd, ['--staged', ...PLAIN, root], root, timeout);
  if (r.code === 0) return [];
  const found = [];
  for (const l of r.out.split(/\r?\n/)) {
    const m = /^ {3}🔑 (.+) {2}([^,]+?)(?:, line (\d+))?$/u.exec(l);
    if (m) found.push({ path: m[1], kind: m[2], line: Number(m[3]) || 0 });
  }
  if (!found.length) throw new Error(r.err.split(/\r?\n/).pop() || `pwnls stopped with code ${r.code}`);
  return found;
}

const key = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

// Secrets that git has or would commit, for the file tree: the files, and the
// folders they are in.
export class SecretMarks {
  constructor(found, root) {
    this.files = new Set();
    this.dirs = new Set();
    for (const f of found) {
      if (f.state === 'safe') continue;
      this.files.add(key(f.path));
      for (let d = path.dirname(f.path); d.length > root.length; d = path.dirname(d)) this.dirs.add(key(d));
    }
  }

  has(n) {
    return n.dir ? !n.expanded && this.dirs.has(key(n.path)) : this.files.has(key(n.path));
  }
}
