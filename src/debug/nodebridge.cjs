// The thread between Asciide and the inspector of the program it is in. It
// listens on this computer only, for the one that knows the secret word, and
// passes on lines of JSON: { id, method, params } in, { id, result, error }
// and { method, params } out. { start: true } lets the program begin.
'use strict';
const { Session } = require('inspector');
const { parentPort, workerData } = require('worker_threads');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');

const { dir, pid, ready } = workerData;
const start = () => {
  Atomics.store(ready, 0, 1);
  Atomics.notify(ready, 0);
};
let leave = start;
parentPort.on('message', () => leave());
const word = crypto.randomBytes(16).toString('hex');

const server = net.createServer((sock) => {
  let session = null;
  let buf = '';
  const send = (m) => sock.destroyed || sock.write(`${JSON.stringify(m)}\n`);
  const take = (line) => {
    if (!session) {
      if (line !== word) return sock.destroy();
      server.close();
      session = new Session();
      session.connectToMainThread();
      leave = () => {
        session.disconnect(); // a paused program goes on
        start();
        leave = start;
      };
      session.on('inspectorNotification', send);
      return;
    }
    const m = JSON.parse(line);
    if (m.start) return start();
    session.post(m.method, m.params, (error, result) => send({ id: m.id, result, error: error && error.message }));
  };
  sock.setEncoding('utf8');
  sock.on('data', (d) => {
    const lines = (buf + d).split('\n');
    buf = lines.pop();
    lines.forEach(take);
  });
  sock.on('error', () => {});
  sock.on('close', () => session && leave());
});
server.listen(0, '127.0.0.1', () => {
  const file = path.join(dir, `${pid}.node`);
  try {
    fs.writeFileSync(`${file}.new`, `${server.address().port} ${word}`, { mode: 0o600 });
    fs.renameSync(`${file}.new`, file);
  } catch {
    start();
  }
});
