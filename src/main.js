import fs from 'node:fs';
import path from 'node:path';

const USAGE = `ASE - Advanced SSH Environment

  ase [folder]        open a workspace (default: current folder)
  ase --help          this text
  ase --version       print the version

Inside ASE everything is keyboard driven:
  Ctrl+Shift+T then 1-9   terminals        Ctrl+Shift+E   explorer
  Ctrl+Shift+W then 1-9   windows          Ctrl+Shift+P   commands
  Alt+<key> works the same way            Ctrl+Shift+Q   quit

Environment:
  ASE_SHELL   shell to start in terminals (default: $SHELL, or PowerShell on Windows)
  NO_COLOR    draw without colour
`;

export async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE);
    return;
  }
  const { App, VERSION } = await import('./app.js');
  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(`ase ${VERSION}\n`);
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write('ase: needs an interactive terminal (over SSH use: ssh -t host ase)\n');
    process.exit(1);
  }
  const dir = argv.find((a) => !a.startsWith('-'));
  const cwd = path.resolve(dir || process.cwd());
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    process.stderr.write(`ase: not a folder: ${cwd}\n`);
    process.exit(1);
  }
  process.title = 'ase';
  new App({ cwd }).start();
}
