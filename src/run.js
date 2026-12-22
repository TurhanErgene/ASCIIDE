import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configPath } from './config.js';
import { env } from './env.js';
import { projectDirs } from './format.js';
import { findExecutable } from './lsp.js';

// F5: what can be run in a project, how, and which places in its files the
// output talks about.

const WIN = process.platform === 'win32';
const FILE = '{file}';

const read = (p) => {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
};
const first = (names) => names.find((n) => findExecutable(n)) || names[0];

// A word as the shell that runs it (cmd.exe or sh) takes it.
export function quote(s, win = WIN) {
  if ((win ? /^[\w@+:.\\-]+$/ : /^[\w@%+=:,./-]+$/).test(s)) return s;
  return win ? `"${s}"` : `'${s.replaceAll("'", "'\\''")}'`;
}

// The program and arguments that run a command line.
export function shellCommand(cmd) {
  // node-pty hands a string to Windows as it is; /s keeps the inner quotes
  return WIN ? { file: process.env.ComSpec || 'cmd.exe', args: `/d /s /c "${cmd}"` } : { file: '/bin/sh', args: ['-c', cmd] };
}

function python(dirs) {
  for (const d of dirs) {
    for (const v of ['.venv', 'venv']) {
      const p = path.join(d, v, WIN ? 'Scripts\\python.exe' : 'bin/python');
      if (fs.existsSync(p)) return p;
    }
  }
  return first(WIN ? ['python', 'py'] : ['python3', 'python']);
}

// Compile to a file of our own in the temp folder, then run that.
function built(tool, file, ext = WIN ? '.exe' : '') {
  const id = crypto.createHash('sha1').update(file).digest('hex').slice(0, 10);
  const out = quote(path.join(os.tmpdir(), `asciide-${id}${ext}`));
  return tool(out);
}

// File extension -> the command for that one file; {file} is the file.
const group = (exts, f) => Object.fromEntries(exts.split(' ').map((e) => [e, f]));
const BY_EXT = {
  ...group('py pyw', (f, dirs) => `${quote(python(dirs))} ${FILE}`),
  ...group('js mjs cjs', () => `node ${FILE}`),
  ...group('ts mts', () => `${first(['tsx', 'bun', 'node'])} ${FILE}`),
  ...group('sh bash', () => `bash ${FILE}`),
  ...group('bat cmd', () => (WIN ? FILE : null)),
  ps1: () => `${first(WIN ? ['pwsh', 'powershell'] : ['pwsh'])} -NoProfile -ExecutionPolicy Bypass -File ${FILE}`,
  go: () => `go run ${FILE}`,
  rb: () => `ruby ${FILE}`,
  php: () => `php ${FILE}`,
  pl: () => `perl ${FILE}`,
  lua: () => `lua ${FILE}`,
  java: () => `java ${FILE}`,
  c: (f) => built((o) => `${first(['gcc', 'clang', 'cc'])} -g -Wall ${FILE} -o ${o} && ${o}`, f),
  ...group('cc cpp cxx', (f) => built((o) => `${first(['g++', 'clang++', 'c++'])} -g -Wall ${FILE} -o ${o} && ${o}`, f)),
  rs: (f) => built((o) => `rustc -g ${FILE} -o ${o} && ${o}`, f),
  ...group('v sv', (f) => built((o) => `iverilog -g2012 -Wall -o ${o} ${FILE} && vvp ${o}`, f, '.vvp')),
};

// Put the file into a command, relative to the folder it runs in.
export function withFile(cmd, file, dir) {
  if (!cmd.includes(FILE)) return cmd;
  const rel = path.relative(dir, file);
  const p = rel.startsWith('..') || path.isAbsolute(rel) ? file : rel.startsWith('-') || (WIN && /\.(bat|cmd)$/i.test(rel)) ? `.${path.sep}${rel}` : rel;
  return cmd.replaceAll(FILE, () => quote(p));
}

// The targets of a makefile, the ones people run first.
export function makeTargets(text) {
  const names = [];
  for (const l of text.split(/\r?\n/)) {
    const m = /^([A-Za-z][\w-]*(?:[ \t]+[A-Za-z][\w-]*)*)[ \t]*::?(?!=)/.exec(l);
    for (const n of m ? m[1].split(/\s+/) : []) if (!names.includes(n)) names.push(n);
  }
  return sorted(names, ['all', 'run', 'build', 'test']).slice(0, 20);
}

function sorted(names, order) {
  const at = (n) => (order.includes(n) ? order.indexOf(n) : order.length);
  return [...names].sort((a, b) => at(a) - at(b)); // the rest as written
}

function inFolder(dir) {
  const cmds = [];
  const has = (n) => fs.existsSync(path.join(dir, n));
  try {
    const { scripts } = JSON.parse(read(path.join(dir, 'package.json')));
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm';
    for (const s of sorted(Object.keys(scripts || {}), ['start', 'dev', 'build', 'test'])) {
      if (/^[\w:./@-]+$/.test(s) && !s.startsWith('-')) cmds.push(pm === 'npm' && s === 'start' ? 'npm start' : `${pm} run ${s}`);
    }
  } catch {
    /* none, or not readable */
  }
  if (has('Cargo.toml')) cmds.push('cargo run', 'cargo build', 'cargo test');
  if (has('go.mod')) cmds.push('go run .', 'go build ./...', 'go test ./...');
  const mk = ['GNUmakefile', 'Makefile', 'makefile'].map((n) => read(path.join(dir, n))).find((t) => t !== null);
  if (mk !== undefined) cmds.push('make', ...makeTargets(mk).filter((t) => t !== 'all').map((t) => `make ${t}`));
  else if (has('CMakeLists.txt')) cmds.push('cmake -S . -B build && cmake --build build');
  return cmds;
}

// Everything F5 can run: [{ name, cmd, dir, file }]. `own` is the "run"
// setting: file extension -> command.
export function findTasks(cwd, file, own = {}) {
  const tasks = [];
  const dirs = file ? projectDirs(file, cwd) : [cwd];
  if (!dirs.some((d) => path.relative(d, cwd) === '')) dirs.push(cwd);
  if (file) {
    const ext = path.extname(file).slice(1).toLowerCase();
    const cmd = own[ext] || BY_EXT[ext]?.(file, dirs);
    if (cmd) tasks.push({ name: path.basename(file), cmd: withFile(cmd, file, cwd), dir: cwd, file: true });
  }
  for (const dir of dirs) for (const cmd of inFolder(dir)) tasks.push({ name: cmd, cmd, dir });
  return tasks;
}

// ------------------------------------------------------- what was chosen

// The choice per folder, next to the settings: { folder: { file: true } or
// { cmd, dir, own } }.
const chosenPath = () => (env('_CONFIG') ? `${configPath()}.run` : path.join(path.dirname(configPath()), 'run.json'));
const folderKey = (p) => (WIN ? p.toLowerCase() : p);

function choices() {
  try {
    const r = JSON.parse(read(chosenPath()));
    return r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  } catch {
    return {};
  }
}

export function chosen(cwd) {
  const c = choices()[folderKey(cwd)];
  return c && (c.file === true || (typeof c.cmd === 'string' && typeof c.dir === 'string')) ? c : null;
}

export function choose(cwd, choice) {
  const { [folderKey(cwd)]: _, ...rest } = choices();
  const all = Object.fromEntries([[folderKey(cwd), choice], ...Object.entries(rest)].slice(0, 100));
  try {
    const p = chosenPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(`${p}.${process.pid}`, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(`${p}.${process.pid}`, p);
  } catch {
    /* asks again next time */
  }
}

// ----------------------------------------------------- places in the output

const PY = /File "([^"]+)", line (\d+)/;
const PLACE = /((?:file:\/\/)?(?:[A-Za-z]:(?=[\\/]))?[^\s:"'`()[\]<>|,=]*(?:\.[A-Za-z]\w*|[Mm]akefile))(?:\((\d+)(?:,(\d+))?\)|:(\d+)(?::(\d+))?)/g;
const MAX = 500;

// Finds a file the output names, if it is one of the project's.
function finder(dir, root) {
  const tops = [];
  for (const d of [root, dir]) {
    tops.push([d, d]);
    try {
      tops.push([fs.realpathSync.native(d), d]); // programs may print the real path
    } catch {
      /* gone */
    }
  }
  const known = new Map();
  const look = (name) => {
    let p = name;
    try {
      if (p.startsWith('file://')) p = fileURLToPath(p);
    } catch {
      return null;
    }
    p = path.resolve(dir, p);
    for (const [top, ours] of tops) {
      const rel = path.relative(top, p);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      if (/(^|[\\/])(node_modules|site-packages|\.venv|venv)[\\/]/.test(rel)) return null;
      try {
        return fs.statSync(p).isFile() ? path.join(ours, rel) : null;
      } catch {
        return null;
      }
    }
    return null;
  };
  return (name) => {
    if (!known.has(name)) known.set(name, look(name));
    return known.get(name);
  };
}

// The places in the project's files that the output names, in the order worth
// visiting: [{ file, line, col, len }].
export function findPlaces(lines, dir, root = dir) {
  const find = finder(dir, root);
  const out = [];
  const seen = new Map();
  const add = (file, line, col = 1) => {
    const id = `${file}:${line}`;
    if (!file || line < 1) return;
    const had = seen.get(id);
    if (had) had.col ||= Math.max(0, col - 1); // Node names the line first, then line and column
    if (had || out.length >= MAX) return;
    const p = { file, line, col: Math.max(0, col - 1), len: 0 };
    seen.set(id, p);
    out.push(p);
  };
  let trace = []; // a Python traceback: the last call is where it went wrong
  const flush = () => {
    for (const [f, n] of trace.reverse()) add(f, n, 1);
    trace = [];
  };
  for (const raw of lines) {
    const l = raw.replace(/(\.\w+): line (\d+):/, '$1:$2:'); // bash
    const py = PY.exec(l);
    if (py) {
      trace.push([find(py[1]), Number(py[2])]);
      continue;
    }
    if (trace.length && !/^\s/.test(l)) flush();
    if (/\bnote:/.test(l)) continue; // compilers explain the error above it
    for (const m of l.matchAll(PLACE)) {
      let file = find(m[1]);
      // a path with spaces: take in the words before it
      const start = l.slice(0, m.index);
      for (let i = start.length, n = 0; !file && i > 0 && n < 8; n++) {
        i = Math.max(0, start.slice(0, i).trimEnd().search(/[^\s"'(]+$/));
        file = find(start.slice(i) + m[1]);
      }
      add(file, Number(m[2] || m[4]), Number(m[3] || m[5] || 1));
    }
  }
  flush();
  return out;
}
