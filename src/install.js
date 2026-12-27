import { DEFAULT_SERVERS, HOW_TO, findExecutable } from './lsp.js';
import { Palette } from './palette.js';

// Getting a language server. Where npm can install it, Asciide offers to run
// that in a terminal, so that the user sees what happens; it never does so
// without being asked.

const NAMES = { py: 'Python', js: 'JavaScript and TypeScript', c: 'C and C++', verilog: 'Verilog' };
const byNpm = (id) => /^npm install -g /.test(HOW_TO[id] || '') && !!findExecutable('npm');
const have = (id) => (DEFAULT_SERVERS[id] || []).find(([cmd]) => findExecutable(cmd))?.[0] || null;

// Offer it, if it can be installed here; false when it cannot.
export function offer(app, id) {
  if (!byNpm(id)) return false;
  const what = HOW_TO[id].split(' ')[3];
  app.ask(`${NAMES[id]} needs a language server for that. Install ${what}?   y yes, runs "${HOW_TO[id]}"   n no`, (k) => {
    if (k.name === 'y') run(app, id);
    return ['y', 'n', 'escape'].includes(k.name);
  });
  return true;
}

export function run(app, id, cmd = HOW_TO[id]) {
  app.newTerminal(undefined, null, { id: 'install', name: 'install', cmd, done: (code) => done(app, id, code) });
}

function done(app, id, code) {
  const found = have(id);
  if (code || !found) return app.flash(`! not installed${code ? ` (code ${code})` : ''}: ${process.platform === 'win32' ? '' : 'it may need "sudo"; '}try it in a terminal: ${HOW_TO[id]}`, 15000);
  app.lsps.delete(id);
  for (const d of app.wins) if (d?.lang?.id === id) app.lspFor(d);
  app.flash(`${found} is installed: errors, completions and hints for ${NAMES[id]}`, 8000);
}

export function list(app) {
  const items = Object.keys(HOW_TO).map((id) => {
    const got = have(id);
    return {
      label: NAMES[id],
      keys: got ? `has ${got}` : HOW_TO[id],
      run: () => {
        if (got) app.flash(`${got} is installed already`);
        else if (!offer(app, id)) app.flash(HOW_TO[id], 15000);
      },
    };
  });
  app.palette = new Palette(items, { title: 'LANGUAGE SERVERS', note: ' languages', wide: true, foot: 'Enter installs' });
}
