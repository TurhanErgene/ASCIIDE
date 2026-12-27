import fs from 'node:fs';
import { promisify } from 'node:util';

// Reading many files for search and the like: several at once, which is a few
// times faster than one by one, and in slices, so that keys get through.

const stat = promisify(fs.stat);
const read = promisify(fs.readFile);
const AHEAD = 16;
const SLICE_MS = 12;
export const MAX_FILE = 8 * 1024 * 1024; // what the editor opens, too

// Threads that read files in a session's process, more than Node's four.
// Shells do not get this setting, see shellEnv().
export const poolEnv = (e = process.env) => (e.UV_THREADPOOL_SIZE ? e : { ...e, UV_THREADPOOL_SIZE: '8', ASCIIDE_POOL: '1' });

// A file as { text, stat }; text is null for a binary or unreadable one, and
// for one that is too large, which has `large` set. known(stat) says whether
// the text is needed at all.
export async function load(file, known = null) {
  try {
    const st = await stat(file);
    if (known?.(st)) return { stat: st, text: null, known: true };
    if (st.size > MAX_FILE) return { stat: st, text: null, large: true };
    const buf = await read(file);
    return { stat: st, text: buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8') };
  } catch {
    return { stat: null, text: null };
  }
}

// each(file, await get(file)) for the files in their order, until alive()
// says no. Resolves to whether it got to the end.
export async function scan(files, { get, each, alive }) {
  const ahead = [];
  let i = 0;
  let t0 = Date.now();
  while (i < files.length || ahead.length) {
    while (ahead.length < AHEAD && i < files.length) ahead.push([files[i], get(files[i++])]);
    const [file, got] = ahead.shift();
    const r = await got;
    if (!alive()) return false;
    each(file, r);
    if (Date.now() - t0 > SLICE_MS) {
      await new Promise((ok) => setImmediate(ok));
      if (!alive()) return false;
      t0 = Date.now();
    }
  }
  return true;
}
