import { env } from './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { macColumns, macNames, onMac } from './mackeys.js';
import { addFolder, forget, samePath } from './recent.js';

const USAGE = `Asciide - an IDE drawn in ASCII, for any terminal

  acd                   pick: this folder, a running session, a folder or
                        file you had open lately, another one, or a new one
  acd .                 open this folder (like "code ."), or go back to
                        the session already running for it
  acd FOLDER | FILE     open a folder, or a file in its folder
  acd -s NAME [folder]  use session NAME instead of the folder's name
  acd ls                list running sessions and their numbers
  acd attach [N]        go back to session number N (or by name)
  acd kill N            end session number N (closes its shells)
  acd learn             practise the keys: a short game with small tasks
  acd keys              check which of Asciide's keys this terminal lets through
  acd update            install the newest release (asks first)
  acd --no-server       run in this terminal only; nothing survives it
  acd --help | --version

A session keeps running when you detach (Alt+D) or when the connection
drops, so shells and unsaved files are still there when you come back.

Inside Asciide everything is keyboard driven:
  Alt+T then 1-9     terminals      Alt+E  explorer    Alt+F  search
  Alt+W then 1-9     windows        Alt+O  open file   Alt+G  git
  Alt+P              commands       Alt+D  detach      Alt+Q  quit
  Ctrl+Shift+<key> works the same where the terminal sends it.

Environment:
  ASCIIDE_SHELL      shell to start in terminals (default: $SHELL, or PowerShell on Windows)
  ASCIIDE_NO_SERVER  set to 1 to always run like --no-server
  NO_COLOR       draw without colour
`;

// The folder to open, and a file to open in it ("acd notes.txt" opens the
// current folder when the file is inside it, else the file's own folder).
function targetArg(args) {
  const arg = args.find((a) => !a.startsWith('-'));
  const here = process.cwd();
  const p = path.resolve(arg || here);
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    process.stderr.write(`acd: no such file or folder: ${p}\n`);
    process.exit(1);
  }
  if (st.isDirectory()) return { cwd: p, open: null };
  const inside = !path.relative(here, p).startsWith('..') && !path.isAbsolute(path.relative(here, p));
  return { cwd: inside ? here : path.dirname(p), open: p };
}

// The session for a folder: the one already running for it, else the
// folder's name, numbered when another folder of that name holds it.
export async function sessionFor(cwd, { cleanName, sessionInfo }) {
  const base = cleanName(path.basename(cwd));
  for (let i = 1; i < 100; i++) {
    const name = i === 1 ? base : cleanName(`${base.slice(0, 36)}-${i}`);
    const info = await sessionInfo(name);
    if (!info || samePath(path.resolve(info.cwd), cwd)) return name;
  }
  return base;
}

// A name for one more session on a folder that has one already.
export async function freshName(cwd, { cleanName, sessionInfo }) {
  const base = cleanName(path.basename(cwd));
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : cleanName(`${base.slice(0, 36)}-${i}`);
    if (!(await sessionInfo(name))) return name;
  }
}

// Open a folder (and a file in it): in its session, or in this terminal only.
async function openFolder({ cwd, open = null, named = null, fresh = false, noServer = false }) {
  addFolder(cwd);
  if (noServer) {
    const { App } = await import('./app.js');
    const app = new App({ cwd });
    app.start();
    if (open) app.openPath(open);
    return;
  }
  const s = await import('./session.js');
  const name = named ? s.cleanName(named) : await (fresh ? freshName : sessionFor)(cwd, s);
  return (await import('./client.js')).attach(name, { cwd, open });
}

// `acd` on its own: ask what to open.
async function startScreen(noServer) {
  const { sessionList } = await import('./session.js');
  const { attach, endNamed } = await import('./client.js');
  const { runStart } = await import('./start.js');
  const { codeStamp } = await import('./build.js');
  const cwd = process.cwd();
  let note = '';
  for (;;) {
    const load = async () => {
      const list = noServer ? [] : await sessionList();
      // Started by an Asciide that kept no list of folders.
      for (const s of list) if (s.stamp === undefined) addFolder(s.cwd, { at: s.started });
      return list;
    };
    const go = await runStart({ cwd, load, end: endNamed, stamp: codeStamp(), note });
    if (!go) return process.exit(0);
    note = '';
    if (go.learn) {
      // In a process of its own, so that this one can go on afterwards.
      const { spawn } = await import('node:child_process');
      await new Promise((done) => spawn(process.execPath, [process.argv[1], 'learn'], { stdio: 'inherit' }).on('exit', done).on('error', (e) => ((note = `could not start it: ${e.message}`), done())));
      continue;
    }
    if (go.session) return attach(go.session);
    const gone = [go.folder, go.file].find((p) => p && !fs.existsSync(p));
    if (!gone) return openFolder({ cwd: go.folder, open: go.file, fresh: go.fresh, noServer });
    forget(gone);
    note = `not there any more: ${gone}`;
  }
}

// Running Asciide inside one of its own shells would show Asciide inside Asciide, with
// the outer one catching every Alt key.
function notInsideItself() {
  if (env('') !== '1') return;
  const s = env('_SESSION');
  process.stderr.write(
    `acd: this shell is already inside Asciide${s ? ` (session "${s}")` : ''}.\n` +
      (onMac() ? macNames : String)('  Open files here with Alt+O or the explorer (Alt+E), or detach (Alt+D) and run acd from a normal terminal.\n'),
  );
  process.exit(1);
}

function needTTY() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write('acd: needs an interactive terminal (over SSH use: ssh -t host acd)\n');
    process.exit(1);
  }
}

export async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return void process.stdout.write(onMac() ? macColumns(USAGE) : USAGE);
  if (argv.includes('--version') || argv.includes('-v')) {
    const { VERSION, isNewer, loadCheck } = await import('./update.js');
    process.stdout.write(`acd ${VERSION}\n`);
    const { version } = loadCheck();
    if (process.stdout.isTTY && version && isNewer(version, VERSION)) process.stdout.write(`${version} is out: run acd update\n`);
    return;
  }
  if (argv[0] === '--server') {
    process.title = `asciide-server ${argv[1]}`;
    const { runServer } = await import('./server.js');
    return runServer(argv[1], argv[2]);
  }
  if (argv[0] === 'update') {
    const { runUpdate } = await import('./update.js');
    process.exitCode = await runUpdate({ yes: argv.includes('--yes') || argv.includes('-y') });
    return;
  }
  const { findSession, sessionNames } = await import('./session.js');
  const client = () => import('./client.js');
  const cmd = argv[0];
  if (cmd === 'ls' || cmd === 'list') return (await client()).list();
  if (cmd === 'keys') {
    needTTY();
    return (await import('./keytest.js')).runKeyTest();
  }
  if (cmd === 'kill') {
    if (!argv[1]) return void process.stderr.write('acd: which session? usage: acd kill N, with a number from acd ls\n');
    return (await client()).kill(await findSession(argv[1]));
  }
  if (cmd === 'attach' || cmd === 'a') {
    needTTY();
    notInsideItself();
    let name = argv[1];
    if (!name) {
      const names = sessionNames();
      if (names.length !== 1) {
        if (names.length) return startScreen(false);
        process.stderr.write('acd: no sessions running\n');
        process.exit(1);
      }
      name = names[0];
    }
    return (await client()).attach(await findSession(name));
  }

  needTTY();
  notInsideItself();
  if (cmd === 'learn') {
    process.title = 'acd learn';
    process.exit(await (await import('./learn.js')).runLearn());
  }
  if (!argv.length || (argv.length === 1 && argv[0] === '--no-server')) {
    process.title = 'acd';
    return startScreen(argv.length > 0 || env('_NO_SERVER') === '1');
  }
  const sIdx = argv.findIndex((a) => a === '-s' || a === '--session');
  const named = sIdx >= 0 ? argv[sIdx + 1] : null;
  const rest = argv.filter((a, i) => i !== sIdx && i !== sIdx + 1 || sIdx < 0);
  const { cwd, open } = targetArg(rest);
  const noServer = rest.includes('--no-server') || env('_NO_SERVER') === '1';
  process.title = 'acd';
  return openFolder({ cwd, open, named, noServer });
}
