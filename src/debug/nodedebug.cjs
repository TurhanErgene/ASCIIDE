// Loaded into Node by Asciide's debugger (NODE_OPTIONS=--require ...). For a
// program of the project it starts a thread that connects Asciide with Node's
// own inspector (nodebridge.cjs), and waits until the breakpoints are set. npm
// and other tools go on as always.
'use strict';
const dir = process.env.ASCIIDE_DEBUG;
const root = process.env.ASCIIDE_DEBUG_ROOT;
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread } = require('worker_threads');

const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

function mine() {
  if (!dir || !root || !process.argv[1] || !isMainThread) return false;
  if (process.execArgv.some((a) => /tsx|ts-node/.test(a))) return false; // it runs other lines than the file has
  const rel = path.relative(real(root), real(process.argv[1]));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel) && !/(^|[\\/])node_modules[\\/]/.test(rel) && fs.existsSync(dir);
}

if (mine()) {
  const ready = new Int32Array(new SharedArrayBuffer(4));
  const bridge = new Worker(path.join(__dirname, 'nodebridge.cjs'), { workerData: { dir, pid: process.pid, ready }, env: {}, execArgv: [] });
  bridge.on('error', () => {});
  bridge.unref();
  // Let go before the end, or Node waits for it and says so in the output.
  process.once('exit', () => {
    Atomics.store(ready, 0, 0);
    bridge.postMessage('end');
    const late = Date.now() + 500;
    while (!Atomics.load(ready, 0) && Date.now() < late) Atomics.wait(ready, 0, 0, 5);
  });
  // Short waits: the inspector does its work between them.
  const end = Date.now() + 20000;
  while (!Atomics.load(ready, 0) && Date.now() < end) Atomics.wait(ready, 0, 0, 5);
}
