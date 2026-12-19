import fs from 'node:fs';
import net from 'node:net';
import { App } from './app.js';
import { sockPath, readMessages, send, connect } from './session.js';

// The background half of a session. It owns the shells and open windows and
// keeps them alive while no terminal is attached; one client at a time
// shows the screen and sends keys.

export async function runServer(name, cwd) {
  const started = Date.now();
  process.env.ASCIIDE_SESSION = name; // shells started here know which session they are in
  const app = new App({ cwd, input: null, output: null });
  let client = null;
  let server = null;

  const drop = (reason) => {
    const c = client;
    if (!c) return;
    client = null;
    app.detachTTY(); // the client's terminal gets its screen back first
    send(c, { t: 'bye', reason });
    c.end();
  };

  const cleanup = () => {
    server?.close();
    if (process.platform !== 'win32') {
      try {
        fs.unlinkSync(sockPath(name));
      } catch {
        /* already gone */
      }
    }
  };

  app.session = { name, detach: () => drop('detached') };
  app.onExit = (code) => {
    if (client) {
      send(client, { t: 'bye', reason: code ? 'crashed' : 'quit' });
      client.end();
    }
    cleanup();
    setTimeout(() => process.exit(code), 200);
  };
  process.on('uncaughtException', (e) => app.crash(e));
  process.on('SIGHUP', () => {}); // a closing terminal must not end the session
  process.on('SIGTERM', () => app.exit(0));

  const onConnection = (c) => {
    c.on('error', () => {});
    readMessages(c, (m) => {
      if (m.t === 'attach') {
        if (client) drop('stolen');
        client = c;
        app.attachTTY({ write: (s) => send(c, { t: 'out', d: s }), columns: m.cols, rows: m.rows, truecolor: m.truecolor });
        if (m.open) app.safe(() => app.openPath(m.open));
      } else if (m.t === 'in' && c === client) app.feed(m.d);
      else if (m.t === 'size' && c === client) {
        app.output.columns = m.cols;
        app.output.rows = m.rows;
        app.safe(() => app.resize(m.cols, m.rows));
      } else if (m.t === 'info') {
        send(c, {
          t: 'info',
          name,
          cwd,
          pid: process.pid,
          started,
          attached: !!client,
          shells: app.terms.filter(Boolean).length,
          windows: app.wins.filter(Boolean).length,
          dirty: app.wins.filter((d) => d?.dirty).length,
        });
      } else if (m.t === 'kill') {
        send(c, { t: 'bye', reason: 'killed' });
        c.end();
        app.exit(0);
      }
    });
    c.on('close', () => {
      if (c === client) {
        // The connection dropped (SSH went away): keep running.
        client = null;
        app.detachTTY();
      }
    });
  };

  const listen = () =>
    new Promise((resolve, reject) => {
      server = net.createServer(onConnection);
      server.once('error', reject);
      server.listen(sockPath(name), () => resolve());
    });

  try {
    await listen();
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    // Someone is listening already, or a crashed server left its socket.
    const alive = await connect(name, { clean: true });
    if (alive) {
      alive.destroy();
      process.exit(0);
    }
    await listen();
  }
  app.boot(80, 24);
}
