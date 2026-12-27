import path from 'node:path';
import * as debug from './debug.js';
import { Palette } from './palette.js';
import { choose, chosen, findPlaces, findTasks, quote, withFile } from './run.js';

// F5 in the app: picks what to run, runs it in a terminal of its own, and
// steps through the places its output names.

const GRACE = 1500; // for a program to clean up after Ctrl+C

const runTerm = (app) => app.terms.find((t) => t?.run) || null;
const openFile = (app) => {
  const d = app.curDoc();
  return d?.file && !d.readOnly ? d.file : null;
};

export function start(app) {
  if (debug.paused(app)) return debug.go(app, 'go');
  const c = chosen(app.cwd);
  const file = openFile(app);
  if (c?.own) return file || !c.cmd.includes('{file}') ? launch(app, own(app, c.cmd)) : again(app) || pick(app);
  const tasks = findTasks(app.cwd, file, app.cfg?.run);
  const same = (t) => (c.file ? t.file : !t.file && t.cmd === c.cmd && path.relative(path.resolve(app.cwd, c.dir), t.dir) === '');
  const task = c ? tasks.find(same) : tasks.length === 1 ? tasks[0] : null;
  if (task) return launch(app, task);
  // the choice is "the open file", and this one cannot be run (a README)
  if (c?.file && again(app)) return;
  return pick(app, tasks);
}

function again(app) {
  const last = app.lastRun;
  if (last) launch(app, last);
  return !!last;
}

const own = (app, cmd) => {
  const file = openFile(app);
  const line = file ? withFile(cmd, file, app.cwd) : cmd;
  return { name: line, cmd: line, dir: app.cwd };
};

export function pick(app, tasks = findTasks(app.cwd, openFile(app), app.cfg?.run)) {
  const c = chosen(app.cwd);
  const items = tasks.map((t) => {
    const at = path.relative(app.cwd, t.dir);
    return {
      label: t.file ? `the open file (${t.name})` : t.name,
      keys: t.file ? t.cmd : at && `in ${at}`,
      run: () => {
        choose(app.cwd, t.file ? { file: true } : { cmd: t.cmd, dir: at });
        launch(app, t);
      },
    };
  });
  items.push({ label: 'Another command ...', keys: '', run: () => askCommand(app, c?.own ? c.cmd : '') });
  if (items.length === 1) return askCommand(app, c?.own ? c.cmd : '');
  app.palette = new Palette(items, { title: 'RUN', note: ' to choose from; F5 remembers it' });
}

function askCommand(app, value) {
  app.askText({
    label: 'run',
    value,
    hint: 'a command; {file} is the open file   Enter run   Esc cancel',
    onSubmit: (v) => {
      const cmd = v.trim();
      if (!cmd) return;
      if (cmd.includes('{file}') && !openFile(app)) return app.flash('! {file} needs an open file');
      choose(app.cwd, { cmd, dir: '', own: true });
      launch(app, own(app, cmd));
    },
  });
}

function launch(app, task) {
  const t = runTerm(app);
  if (!t || t.exited) return go(app, task);
  app.ask(`${t.run.name} is still running.   y stop it and run ${task.name}   n leave it`, (k) => {
    if (k.name === 'y') {
      if (t.exited) go(app, task);
      else stop(app, () => go(app, task)); // only once it is gone: it may hold a port
    }
    return ['y', 'n', 'escape'].includes(k.name);
  });
}

// Save every window with unsaved text. The titles, or null when one failed.
export function saveAll(app, otherwise) {
  const saved = [];
  for (const d of app.wins) {
    if (!d?.file || !d.dirty || d.readOnly) continue;
    try {
      d.save();
      saved.push(d.title);
    } catch (e) {
      app.flash(`! ${otherwise}: could not save ${d.title}: ${e.message}`);
      return null;
    }
  }
  if (saved.length) app.markSecrets();
  return saved;
}

function go(app, task) {
  const saved = saveAll(app, 'not run');
  if (!saved) return;
  const i = app.terms.findIndex((t) => t?.run);
  if (i >= 0) {
    app.selectTerminal(i); // brings its half of a split to the front
    app.terms[i].dispose();
    app.terms[i] = null;
  }
  app.places = [];
  app.placeAt = -1;
  app.lastRun = task;
  app.newTerminal(i >= 0 ? i : undefined, { ...task, ...debug.prepare(app, task, quote), at: Date.now() });
  if (saved.length && runTerm(app)) app.flash(`saved ${saved.join(', ')}`);
}

export function stop(app, then = null) {
  const t = runTerm(app);
  if (!t || t.exited) return app.flash('nothing is running (F5 runs)');
  t.run.stopped = true;
  if (then) t.run.then = then;
  debug.end(app);
  t.send('\x03');
  setTimeout(() => t.end(), GRACE).unref?.();
}

const seconds = (ms) => (ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

// The program ended: its output stays, with what became of it below.
export function finished(app, t, code) {
  const { name, at, stopped, then } = t.run;
  t.run.code = stopped ? null : code;
  const unmet = debug.end(app);
  if (then) return then();
  const what = stopped ? 'stopped' : code ? `failed with code ${code}` : 'finished';
  const says = `${what} after ${seconds(Date.now() - at)}`;
  t.note(`[${says}   F5 run again   Enter back to the editor]`, !stopped && !!code, () => {
    if (app.terms.includes(t)) {
      scan(app, t);
      const p = app.places[0];
      if (p) app.stepIn = 'run';
      const goTo = p ? `   F4 goes to ${path.basename(p.file)}:${p.line}` : '';
      app.flash(`${!stopped && code ? '! ' : ''}${name} ${says}${goTo}${unmet && !stopped ? `   (${unmet})` : ''}`, 6000);
    }
    app.requestRender();
  });
}

function scan(app, t) {
  const now = app.places[app.placeAt];
  app.places = findPlaces(t.allLines(), t.run.dir, app.cwd);
  app.placeAt = now ? app.places.findIndex((p) => p.file === now.file && p.line === now.line) : -1;
}

// F4 / Shift+F4 after a run.
export function step(app, dir) {
  const t = runTerm(app);
  if (t && !t.exited) scan(app, t); // a server that goes on printing
  const n = app.places.length;
  if (!n) return app.flash('the output names no place in your files');
  app.placeAt = app.placeAt < 0 ? (dir > 0 ? 0 : n - 1) : (app.placeAt + dir + n) % n;
  const p = app.places[app.placeAt];
  app.openResult(p);
  app.flash(`${app.rel(p.file)}:${p.line}   ${app.placeAt + 1} of ${n} in the output   F4 next   Shift+F4 previous`);
}
