import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { configPath, loadConfig } from './config.js';
import { env } from './env.js';

// Versions: which one this is, whether a newer release is out, and
// `acd update`. Only releases published on GitHub count, not every commit.

const REPO = 'https://github.com/TurhanErgene/ASCIIDE';
const LATEST = 'https://api.github.com/repos/TurhanErgene/ASCIIDE/releases/latest';
const ROOT = fs.realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const DAY = 24 * 3600e3;
const RETRY = 3600e3; // after a check that failed

export function versionAt(root = ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

// What this process runs; the files on disk may be newer after an update.
export const VERSION = versionAt() || '0.0.0';

// "v1.2.3" -> "1.2.3"; null for anything else, so it is safe in a command.
export const cleanVersion = (s) => /^v?(\d{1,9}\.\d{1,9}\.\d{1,9})$/.exec(String(s ?? '').trim())?.[1] ?? null;

export function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('.').map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// Release notes are shown in a terminal: no control characters.
export const plain = (s, max = 4000) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').slice(0, max).trim();

export function updatePath() {
  return env('_CONFIG') ? `${configPath()}.update` : path.join(path.dirname(configPath()), 'update.json');
}

// The last answer: { at, ok, version, notes }.
export function loadCheck(file = updatePath()) {
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { at: Number(c.at) || 0, ok: !!c.ok, version: cleanVersion(c.version), notes: plain(c.notes) };
  } catch {
    return { at: 0, ok: false, version: null, notes: '' };
  }
}

function saveCheck(c, file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    /* then it asks again next time */
  }
}

// Ask GitHub for the latest release. Sends nothing about the user.
async function askLatest(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'asciide', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return { version: null, notes: '' }; // no release yet
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const j = await r.json();
  return { version: cleanVersion(j.tag_name), notes: plain(j.body) };
}

// The latest release, asked for at most once a day unless `force`. With
// `force` a failure throws; otherwise it is silent and the old answer stays.
export async function checkLatest({ force = false, file = updatePath(), url = env('_UPDATE_URL') || LATEST, now = Date.now() } = {}) {
  const last = loadCheck(file);
  const age = now - last.at;
  if (!force && age >= 0 && age < (last.ok ? DAY : RETRY)) return last;
  try {
    const c = { at: now, ok: true, ...(await askLatest(url)) };
    saveCheck(c, file);
    return c;
  } catch (e) {
    if (force) throw e;
    saveCheck({ ...last, at: now, ok: false }, file);
    return last;
  }
}

// The daily check for the screens: the newer version, or null. Never throws.
export async function newerVersion(cfg = loadConfig().cfg) {
  if (cfg?.updateCheck === false) return null;
  const { version } = await checkLatest();
  return version && isNewer(version, VERSION) ? version : null;
}

// ----------------------------------------------------------------- acd update

const run = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 1 << 24, ...opts }, (e, stdout, stderr) => resolve({ ok: !e, out: String(stdout).trim(), err: String(stderr).trim() || e?.message || '' }));
  });

// npm is a .cmd file on Windows and needs a shell there; the arguments are
// all our own, so a plain command line is safe. Its output goes to the user.
const npmLive = (args, cwd) =>
  new Promise((resolve) => {
    const p = spawn(`npm ${args.join(' ')}`, { cwd, shell: true, stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0));
  });

// How this copy was installed: 'git' (a clone), 'npm' (npm install -g), or
// null when only the user can know.
export async function installKind(root = ROOT) {
  if (fs.existsSync(path.join(root, '.git'))) return 'git';
  if (path.basename(path.dirname(root)) !== 'node_modules') return null;
  const r = await run('npm root -g', [], { shell: true });
  try {
    return r.ok && path.relative(fs.realpathSync(path.join(r.out, path.basename(root))), root) === '' ? 'npm' : null;
  } catch {
    return null;
  }
}

// The packages a copy needs, without its own version number.
function needs(root) {
  try {
    const { packages } = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    const { version, ...top } = packages[''];
    return JSON.stringify({ ...packages, '': top });
  } catch {
    return null;
  }
}

// Why a clone cannot be updated, or null.
async function gitBlocked(root) {
  const st = await run('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root });
  if (!st.ok) return `git: ${st.err}`;
  if (st.out) return `you have changed files in ${root}:\n${st.out.split('\n').slice(0, 10).join('\n')}\nCommit or undo them (git status shows them), then try again.`;
  return null;
}

// Move a clone forward to a release. Throws with a reason, and then leaves
// the copy on the version it had.
export async function updateClone(root, version, { repo = REPO, npm = npmLive } = {}) {
  const git = (...args) => run('git', args, { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const blocked = await gitBlocked(root);
  if (blocked) throw new Error(blocked);
  const was = await git('rev-parse', 'HEAD');
  if (!was.ok) throw new Error(`git: ${was.err}`);
  const before = needs(root);
  const tag = `refs/tags/v${version}`;
  const got = await git('fetch', '--quiet', '--no-tags', repo, `${tag}:${tag}`);
  if (!got.ok) throw new Error(`could not download it: ${got.err}`);
  const moved = await git('merge', '--quiet', '--ff-only', tag);
  if (!moved.ok) throw new Error(`this copy has commits of its own, so it cannot just move to ${version}. In ${root}, merge it yourself: git merge v${version}\n${moved.err}`);
  const after = needs(root);
  if (after === before && after !== null && fs.existsSync(path.join(root, 'node_modules'))) return;
  // --no-save: package-lock.json stays as released, or the next update would
  // find a changed file.
  if (await npm(['install', '--no-save', '--omit=dev', '--no-audit', '--no-fund'], root)) return;
  const back = await git('reset', '--quiet', '--keep', was.out);
  throw new Error(
    `npm install failed, see above. ${back.ok ? 'Went back to the version you had.' : `Going back failed too: ${back.err}`}\n` +
      'On Windows running sessions can hold files open: end them (acd ls, acd kill N) and try again.',
  );
}

async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const gone = new Promise((r) => rl.once('close', () => r('')));
    return /^y(es)?$/i.test((await Promise.race([rl.question(question), gone])).trim());
  } finally {
    rl.close();
  }
}

// `acd update [--yes]`. Returns the exit code.
export async function runUpdate({ yes = false, root = ROOT, say = (s) => process.stdout.write(`${s}\n`) } = {}) {
  const have = versionAt(root);
  let latest;
  try {
    latest = await checkLatest({ force: true });
  } catch (e) {
    say(`acd: could not ask GitHub for the latest version: ${e.cause?.code || e.message}`);
    return 1;
  }
  if (!latest.version || !isNewer(latest.version, have)) {
    say(`Asciide ${have} is the newest version.`);
    return 0;
  }
  const { version, notes } = latest;
  say(`Asciide ${version} is out, you have ${have}.\n${notes ? `\n${notes}\n` : ''}\n${REPO}/releases/tag/v${version}\n`);
  const kind = await installKind(root);
  if (!kind) {
    say(`This copy is neither a git clone nor installed with npm install -g, so it cannot\nupdate itself: ${root}\nUpdate it the way you installed it.`);
    return 1;
  }
  const blocked = kind === 'git' ? await gitBlocked(root) : null;
  if (blocked) {
    say(`Not updated: ${blocked}`);
    return 1;
  }
  if (!yes) {
    if (!process.stdin.isTTY) {
      say('Run "acd update --yes" to install it.');
      return 1;
    }
    if (!(await ask('Install it now? [y/N] '))) {
      say('Not updated.');
      return 0;
    }
  }
  try {
    if (kind === 'git') await updateClone(root, version);
    else if (!(await npmLive(['install', '-g', `asciide@${version}`], process.cwd()))) {
      throw new Error('npm install failed, see above. If it says a file is busy, end your sessions first (acd ls, acd kill N).');
    }
  } catch (e) {
    say(`Not updated: ${e.message}`);
    return 1;
  }
  say(`Updated to ${versionAt(root)}. Running sessions keep the old version until you restart them: F1 > Restart.`);
  return 0;
}
