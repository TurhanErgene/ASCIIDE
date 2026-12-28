// Runs the scenarios of drive.mjs, two at a time, and shows the screens of
// those that fail. Usage: node test/screens.mjs [scenario ...]
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ALL = ['start', 'learn', 'tour', 'restart', 'persist', 'gitops', 'run', 'winkeys', 'debug', 'claude', 'rebind', 'recover', 'replace', 'conflicts', 'keys', 'refs', 'symbols', 'assist', 'definition', 'git', 'copy', 'search', 'split'];
const queue = process.argv.length > 2 ? process.argv.slice(2) : ALL;
let failed = 0;

const run = (name) =>
  new Promise((done) => {
    let out = '';
    const p = spawn(process.execPath, [fileURLToPath(new URL('drive.mjs', import.meta.url)), name, '120', '32']);
    const timer = setTimeout(() => p.kill('SIGKILL'), 120000);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      clearTimeout(timer);
      const ok = code === 0 && !/^FAIL/m.test(out);
      if (!ok) failed++;
      console.log(ok ? `ok    ${name}: ${out.trim().split('\n').pop()}` : `FAIL  ${name} (exit ${code})\n${out}`);
      done();
    });
  });

const worker = async () => {
  while (queue.length) await run(queue.shift());
};
await Promise.all([worker(), worker()]);
process.exit(failed ? 1 : 0);
