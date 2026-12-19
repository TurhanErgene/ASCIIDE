import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { findExecutable } from './lsp.js';

// Format Document: runs the usual formatter for a file's language over the
// text (stdin to stdout), so the project's own settings for it apply.

const FILE = '{file}';
const PRETTIER = { tools: [['prettier', '--stdin-filepath', FILE]], install: 'npm install -g prettier' };
const PYTHON = { tools: [['ruff', 'format', '--stdin-filename', FILE, '-'], ['black', '-q', '--stdin-filename', FILE, '-']], install: 'pip install ruff' };
const CLANG = { tools: [['clang-format', `--assume-filename=${FILE}`]], install: 'pip install clang-format' };
const SHELL = { tools: [['shfmt', '-filename', FILE]], install: 'see github.com/mvdan/sh' };
const VERILOG = { tools: [['verible-verilog-format', `--stdin_name=${FILE}`, '-']], install: 'see github.com/chipsalliance/verible' };

// File extension -> formatters to try, the first one installed wins.
const BY_EXT = {
  go: { tools: [['gofmt']], install: 'it comes with Go' },
  rs: { tools: [['rustfmt', '--edition', '2021', '--emit', 'stdout']], install: 'rustup component add rustfmt' },
};
const group = (exts, f) => exts.split(' ').forEach((e) => (BY_EXT[e] = f));
group('js mjs cjs jsx ts mts cts tsx json jsonc json5 html htm vue css scss less md markdown yaml yml', PRETTIER);
group('py pyi', PYTHON);
group('c h cc cpp cxx hh hpp hxx', CLANG);
group('sh bash', SHELL);
group('v vh sv svh', VERILOG);

const extOf = (file) => path.extname(file || '').slice(1).toLowerCase();
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

// The folders from the file's own up to the project's top (its git folder, or
// the folder that is open): where a project keeps its own tools. A home
// folder kept in git (dotfiles) is not a project.
export function projectDirs(file, root) {
  const dirs = [];
  for (let d = path.dirname(file); ; d = path.dirname(d)) {
    dirs.push(d);
    if (path.dirname(d) === d || path.relative(d, os.homedir()) === '') break;
    if (fs.existsSync(path.join(d, '.git'))) return dirs;
  }
  const at = dirs.findIndex((d) => path.relative(d, root) === '');
  return dirs.slice(0, at < 0 ? 1 : at + 1);
}

// An npm package's program, to run with our own Node: no .cmd file and no
// shell in between, and it works on a project installed under another system.
function nodeTool(modules, name) {
  try {
    const dir = path.join(modules, name);
    const { bin } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const rel = typeof bin === 'string' ? bin : bin?.[name];
    const p = rel && path.join(dir, rel);
    return p && isFile(p) ? { cmd: process.execPath, pre: [p] } : null;
  } catch {
    return null;
  }
}

// Where a tool is: { cmd, pre (arguments before ours), cwd } or null.
function locate(name, dirs, root) {
  if (path.isAbsolute(name)) return isFile(name) ? { cmd: name, pre: [], cwd: root } : null;
  const win = process.platform === 'win32';
  for (const d of dirs) {
    const t = nodeTool(path.join(d, 'node_modules'), name);
    if (t) return { ...t, cwd: d };
    for (const env of ['.venv', 'venv']) {
      const p = path.join(d, env, win ? 'Scripts' : 'bin', name + (win ? '.exe' : ''));
      if (isFile(p)) return { cmd: p, pre: [], cwd: d };
    }
  }
  const exe = findExecutable(name);
  if (!exe) return null;
  const global = /\.cmd$/i.test(exe) && nodeTool(path.join(path.dirname(exe), 'node_modules'), name);
  return global ? { ...global, cwd: root } : { cmd: exe, pre: [], cwd: root };
}

// The formatter for a file: { name, cmd, args, cwd }, or { missing } with what
// to tell the user. `own` is the "format" setting.
export function formatterFor(file, root, own = {}) {
  const ext = extOf(file);
  if (own === false) return { missing: 'formatting is turned off in the settings ("format": false)' };
  const known = own[ext] ? { tools: [own[ext]] } : BY_EXT[ext];
  if (!known) return { missing: `no formatter known for ${ext ? `.${ext} files` : 'this file'}; set one with "format" in the settings` };
  const dirs = projectDirs(file, root);
  for (const [name, ...args] of known.tools) {
    const at = locate(name, dirs, root);
    if (at) return { name: path.basename(name), cmd: at.cmd, args: [...at.pre, ...args.map((a) => a.replaceAll(FILE, file))], cwd: at.cwd };
  }
  const names = known.tools.map((t) => t[0]).join(' or ');
  return { missing: `${names} is not installed${known.install ? `: ${known.install}` : ''}` };
}

// What went wrong, in one line, from a formatter's error output.
export function errorLine(err, file) {
  const lines = err.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const l = lines.find((x) => /error|cannot|expected|invalid/i.test(x)) || lines[0] || 'it gave no reason';
  return l.replace(/^\[error\]\s*/, '').replaceAll(file, path.basename(file));
}

// Run a formatter over text; resolves to the new text, rejects with a reason.
export function runFormatter(f, text, file, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(f.cmd);
    const q = (s) => (shell ? `"${s}"` : s);
    if (shell && f.args.some((a) => /["%]/.test(a))) return reject(new Error('a .cmd formatter cannot take a file name with " or %'));
    const p = spawn(q(f.cmd), f.args.map(q), { cwd: f.cwd, shell, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    const timer = setTimeout(() => {
      p.kill();
      reject(new Error(`no answer after ${timeout / 1000} seconds`));
    }, timeout);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => {
      if (err.length < 20000) err += d;
    });
    p.stdin.on('error', () => {}); // it may stop reading early
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(e.code || e.message));
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      const res = Buffer.concat(out).toString('utf8');
      if (code !== 0) reject(new Error(errorLine(err, file)));
      else if (!res.trim() && text.trim()) reject(new Error('it returned an empty file'));
      else resolve(res.replace(/\r\n/g, '\n'));
    });
    p.stdin.end(text);
  });
}

// Where the cursor goes in the formatted lines: the same line of text if it is
// still there, else the same place counted in characters other than spaces.
export function mapCursor(from, { cy, cx }, to) {
  const solid = (s) => s.replace(/\s/g, '').length;
  let n = solid(from[cy].slice(0, cx));
  for (let i = 0; i < cy; i++) n += solid(from[i]);
  let y = 0;
  while (y < to.length - 1 && n > solid(to[y])) n -= solid(to[y++]);
  const want = from[cy].trim();
  if (want) {
    for (let d = 0; d < 200; d++) {
      const hit = [y - d, y + d].find((i) => to[i]?.trim() === want);
      if (hit === undefined) continue;
      const ind = (s) => s.length - s.trimStart().length;
      return { cy: hit, cx: Math.max(0, Math.min(to[hit].length, cx - ind(from[cy]) + ind(to[hit]))) };
    }
  }
  let x = 0;
  while (x < to[y].length && n > 0) if (/\S/.test(to[y][x++])) n--;
  return { cy: y, cx: x };
}
