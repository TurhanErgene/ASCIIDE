import fs from 'node:fs';
import path from 'node:path';
import { configPath } from './config.js';
import { env } from './env.js';

// Folders and files opened lately, newest first, for the start screen.
// They live in recent.json next to the settings and never leave this machine.

const MAX = { folders: 15, files: 15 };

export function recentPath() {
  return env('_CONFIG') ? `${configPath()}.recent` : path.join(path.dirname(configPath()), 'recent.json');
}

export const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

// { folders: [{ path, at }], files: [{ path, folder }] }; `at` is when the
// folder was last worked in (ms).
export function loadRecent(file = recentPath()) {
  try {
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      folders: (Array.isArray(r.folders) ? r.folders : [])
        .map((f) => (typeof f === 'string' ? { path: f, at: 0 } : f))
        .filter((f) => typeof f?.path === 'string')
        .map((f) => ({ path: f.path, at: Number(f.at) || 0 })),
      files: (Array.isArray(r.files) ? r.files : []).filter((f) => typeof f?.path === 'string' && typeof f.folder === 'string'),
    };
  } catch {
    return { folders: [], files: [] };
  }
}

function save(r, file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(r, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file); // several sessions may write at once
  } catch {
    /* only a convenience: never get in the way */
  }
}

// Note that a folder was worked in at a time (now, unless said otherwise).
export function addFolder(folder, { at = Date.now(), file = recentPath() } = {}) {
  const r = loadRecent(file);
  const known = r.folders.find((f) => samePath(f.path, folder));
  if (known && known.at >= at) return;
  r.folders = [{ path: folder, at }, ...r.folders.filter((f) => f !== known)].sort((a, b) => b.at - a.at).slice(0, MAX.folders);
  save(r, file);
}

export function addFile(p, folder, file = recentPath()) {
  const r = loadRecent(file);
  r.files = [{ path: p, folder }, ...r.files.filter((f) => !samePath(f.path, p))].slice(0, MAX.files);
  save(r, file);
}

export function forget(p, file = recentPath()) {
  const r = loadRecent(file);
  r.folders = r.folders.filter((f) => !samePath(f.path, p));
  r.files = r.files.filter((f) => !samePath(f.path, p));
  save(r, file);
}
