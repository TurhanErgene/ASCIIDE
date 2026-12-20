import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Which Asciide code is on disk. A session runs the code it was started
// with, so when this changes after an update the session is an old one.

const SRC = path.dirname(fileURLToPath(import.meta.url));

// The program's files; package.json too, for the version and its packages.
const files = (dir) => [...fs.readdirSync(dir).filter((n) => n.endsWith('.js')).sort().map((n) => path.join(dir, n)), path.join(dir, '..', 'package.json')].filter((f) => fs.existsSync(f));

// A short hash of the program's files, or null when they cannot be read
// (say, halfway through an update).
export function codeStamp(dir = SRC) {
  try {
    const h = crypto.createHash('sha1');
    for (const f of files(dir)) h.update(path.basename(f)).update('\0').update(fs.readFileSync(f));
    return h.digest('hex').slice(0, 12);
  } catch {
    return null;
  }
}

// Returns a check for "the code on disk is newer than ours". It reads the
// files again only when their dates or sizes changed.
export function watchCode(dir = SRC) {
  const look = () => {
    try {
      return files(dir).map((f) => {
        const st = fs.statSync(f);
        return `${f}:${st.mtimeMs}:${st.size}`;
      }).join('|');
    } catch {
      return null;
    }
  };
  const stamp = codeStamp(dir);
  let seen = look();
  let old = false;
  return {
    stamp,
    isOld() {
      const now = look();
      if (now !== null && now !== seen) {
        const s = codeStamp(dir);
        if (s === null) return old; // try again next time
        seen = now;
        old = s !== stamp;
      }
      return old;
    },
  };
}
