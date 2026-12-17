import fs from 'node:fs';
import path from 'node:path';

const USAGE = `ASE - Advanced SSH Environment

  ase [folder]          open a workspace, or go back to the one already
                        running for that folder (default: current folder)
  ase -s NAME [folder]  use session NAME instead of the folder's name
  ase ls                list running sessions
  ase attach [NAME]     go back to a session
  ase kill NAME         end a session (closes its shells)
  ase keys              check which of ASE's keys this terminal lets through
  ase --no-server       run in this terminal only; nothing survives it
  ase --help | --version

A session keeps running when you detach (Alt+D) or when the connection
drops, so shells and unsaved files are still there when you come back.

Inside ASE everything is keyboard driven:
  Alt+T then 1-9   terminals      Alt+E  explorer    Alt+F  search
  Alt+W then 1-9   windows        Alt+O  open file   Alt+G  git
  Alt+P            commands       Alt+D  detach      Alt+Q  quit
  Ctrl+Shift+<key> works the same where the terminal sends it.

Environment:
  ASE_SHELL      shell to start in terminals (default: $SHELL, or PowerShell on Windows)
  ASE_NO_SERVER  set to 1 to always run like --no-server
  NO_COLOR       draw without colour
`;

function folderArg(args) {
  const dir = args.find((a) => !a.startsWith('-'));
  const cwd = path.resolve(dir || process.cwd());
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    process.stderr.write(`ase: not a folder: ${cwd}\n`);
    process.exit(1);
  }
  return cwd;
}

function needTTY() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write('ase: needs an interactive terminal (over SSH use: ssh -t host ase)\n');
    process.exit(1);
  }
}

export async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return void process.stdout.write(USAGE);
  if (argv.includes('--version') || argv.includes('-v')) {
    const { VERSION } = await import('./app.js');
    return void process.stdout.write(`ase ${VERSION}\n`);
  }
  if (argv[0] === '--server') {
    process.title = `ase-server ${argv[1]}`;
    const { runServer } = await import('./server.js');
    return runServer(argv[1], argv[2]);
  }
  const { cleanName, sessionNames } = await import('./session.js');
  const client = () => import('./client.js');
  const cmd = argv[0];
  if (cmd === 'ls' || cmd === 'list') return (await client()).list();
  if (cmd === 'keys') {
    needTTY();
    return (await import('./keytest.js')).runKeyTest();
  }
  if (cmd === 'kill') {
    if (!argv[1]) return void process.stderr.write('ase: which session? usage: ase kill NAME (see ase ls)\n');
    return (await client()).kill(cleanName(argv[1]));
  }
  if (cmd === 'attach' || cmd === 'a') {
    needTTY();
    let name = argv[1];
    if (!name) {
      const names = sessionNames();
      if (names.length !== 1) {
        process.stderr.write(names.length ? `ase: several sessions run, pick one: ${names.join(', ')}\n` : 'ase: no sessions running\n');
        process.exit(1);
      }
      name = names[0];
    }
    return (await client()).attach(cleanName(name));
  }

  needTTY();
  const sIdx = argv.findIndex((a) => a === '-s' || a === '--session');
  const named = sIdx >= 0 ? argv[sIdx + 1] : null;
  const rest = argv.filter((a, i) => i !== sIdx && i !== sIdx + 1 || sIdx < 0);
  const cwd = folderArg(rest);
  const noServer = rest.includes('--no-server') || process.env.ASE_NO_SERVER === '1';
  if (noServer) {
    process.title = 'ase';
    const { App } = await import('./app.js');
    return new App({ cwd }).start();
  }
  process.title = 'ase';
  return (await client()).attach(cleanName(named || path.basename(cwd)), { cwd });
}
