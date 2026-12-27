import fs from 'node:fs';
import path from 'node:path';

// The same file, however its path is written (Windows ignores case).
export const fileKey = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
export const sameFile = (a, b) => !!a && !!b && (a === b || fileKey(a) === fileKey(b));

// Folders never worth listing in quick-open.
const BASE_SKIP = ['.git', '.hg', '.svn', 'node_modules', '__pycache__', '.venv', 'venv', '.next', '.cache', '.idea', '.tox', '.mypy_cache', '.DS_Store'];
let SKIP = new Set(BASE_SKIP);

// Extra names to leave out (the "exclude" setting).
export function setSkipped(names = []) {
  SKIP = new Set([...BASE_SKIP, ...names]);
  cache = null;
}

let cache = null;

// All files under root, breadth-first, stopping at a count or time budget.
export function listFiles(root, { limit = 50000, budgetMs = 1500 } = {}) {
  if (cache && cache.root === root && Date.now() - cache.at < 5000 && (!cache.result.partial || cache.limit >= limit)) return cache.result;
  const files = [];
  const t0 = Date.now();
  const queue = [root];
  let partial = false;
  while (queue.length) {
    if (files.length >= limit || Date.now() - t0 > budgetMs) {
      partial = true;
      break;
    }
    const dir = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (SKIP.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) queue.push(p);
      else files.push(p);
    }
  }
  const result = { files, partial };
  cache = { root, at: Date.now(), limit, result };
  return result;
}

export function forgetFiles() {
  cache = null;
}

// Current git branch (or short commit) for the repo containing `start`.
export function gitBranch(start) {
  let dir = start;
  for (;;) {
    const dotgit = path.join(dir, '.git');
    try {
      let gitdir = dotgit;
      if (fs.statSync(dotgit).isFile()) {
        const m = fs.readFileSync(dotgit, 'utf8').match(/gitdir:\s*(.+)/);
        if (m) gitdir = path.resolve(dir, m[1].trim());
      }
      const head = fs.readFileSync(path.join(gitdir, 'HEAD'), 'utf8').trim();
      const ref = head.match(/^ref: refs\/heads\/(.+)$/);
      return ref ? ref[1] : head.slice(0, 7);
    } catch {
      /* not here, go up */
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}
