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

// { folders: [path], files: [{ path, folder }] }
export function loadRecent(file = recentPath()) {
  try {
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      folders: (Array.isArray(r.folders) ? r.folders : []).filter((p) => typeof p === 'string'),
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

export function addFolder(folder, file = recentPath()) {
  const r = loadRecent(file);
  r.folders = [folder, ...r.folders.filter((p) => !samePath(p, folder))].slice(0, MAX.folders);
  save(r, file);
}

export function addFile(p, folder, file = recentPath()) {
  const r = loadRecent(file);
  r.files = [{ path: p, folder }, ...r.files.filter((f) => !samePath(f.path, p))].slice(0, MAX.files);
  save(r, file);
}

export function forget(p, file = recentPath()) {
  const r = loadRecent(file);
  r.folders = r.folders.filter((x) => !samePath(x, p));
  r.files = r.files.filter((f) => !samePath(f.path, p));
  save(r, file);
}
