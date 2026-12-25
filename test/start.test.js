import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseOne } from '../src/input.js';
import { numbered } from '../src/session.js';
import { addFile, addFolder, forget, loadRecent } from '../src/recent.js';
import { Screen } from '../src/screen.js';
import { StartScreen, ago, create, startItems, tidy, typedPath } from '../src/start.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-recent-'));
const abs = (...p) => path.resolve(path.sep, ...p);
const press = (v, ...seqs) => seqs.map((s) => v.onKey(parseOne(s, true).key)).pop();
const folders = (...names) => names.map((n, i) => ({ path: abs(n), at: 1000 - i }));
const session = (name, cwd, more = {}) => ({ name, cwd, shells: 1, windows: 0, dirty: 0, started: 1, attached: false, stamp: 'a', ...more });

test('recent list: newest first, no doubles, limited, survives a broken file', () => {
  const f = path.join(tmp(), 'r.json');
  for (let i = 0; i < 20; i++) addFolder(abs(`p${i}`), { at: 1000 + i, file: f });
  addFolder(abs('p10'), { at: 5000, file: f });
  addFolder(abs('p10'), { at: 10, file: f }); // an older time changes nothing
  addFile(abs('p1', 'x.js'), abs('p1'), f);
  const r = loadRecent(f);
  assert.equal(r.folders.length, 15);
  assert.deepEqual(r.folders.slice(0, 2).map((x) => x.path), [abs('p10'), abs('p19')]);
  assert.deepEqual(r.files, [{ path: abs('p1', 'x.js'), folder: abs('p1') }]);
  forget(abs('p10'), f);
  assert.equal(loadRecent(f).folders[0].path, abs('p19'));
  fs.writeFileSync(f, '{ nope');
  assert.deepEqual(loadRecent(f), { folders: [], files: [] });
});

test('start screen: what is offered, and a running folder only once', () => {
  const recent = { folders: folders('here', 'b', 'old'), files: [{ path: abs('b', 'x.js'), folder: abs('b') }] };
  const sessions = [session('b', abs('b'), { id: 1, dirty: 1, stamp: 'older' }), session('z', abs('z'), { id: 3 })];
  const items = startItems({ cwd: abs('here'), sessions, recent, stamp: 'a' });
  assert.deepEqual(items.map((i) => `${i.section}: ${i.label}`), [
    'THIS FOLDER: Open here', 'SOMETHING ELSE: Open another...', 'SOMETHING ELSE: New file...', 'SOMETHING ELSE: New folder...', 'SOMETHING ELSE: Practise the keys', 'RUNNING SESSIONS: b', 'RUNNING SESSIONS: z', 'RECENT FOLDERS: old', 'RECENT FILES: x.js',
  ]);
  assert.deepEqual(items.map((i) => i.num), [undefined, undefined, undefined, undefined, undefined, 1, 3, 4, 5]);
  assert.match(items[5].note, /1 unsaved, old version/);
  const inB = startItems({ cwd: abs('b'), sessions, recent, stamp: 'a' });
  assert.deepEqual(inB.slice(0, 2).map((i) => i.go), [{ session: 'b' }, { folder: abs('b'), fresh: true }]);
});

test('start screen: a number opens, Del ends a session after asking', () => {
  const recent = { folders: folders('old'), files: [] };
  const sessions = [session('b', abs('b'), { id: 1, dirty: 1 })];
  const make = () => new StartScreen(startItems({ cwd: abs('here'), sessions, recent, stamp: 'a' }), { cwd: abs('here') });
  let v = make();
  assert.deepEqual(press(v, '1'), { go: { session: 'b' } });
  assert.deepEqual(press(v, '2'), { go: { folder: abs('old') } });
  assert.equal(press(v, '7'), null);
  assert.equal(v.q, '7', 'other digits filter');
  v = make();
  assert.equal(press(v, '\x1b[B', '\x1b[B', '\x1b[B', '\x1b[B', '\x1b[B', '\x1b[3~'), null);
  const scr = new Screen(() => {});
  scr.resize(100, 30);
  v.render(scr);
  assert.match(scr.ch.join(''), /End b\? Closes 1 shell, 1 file UNSAVED/);
  assert.equal(press(v, 'n'), null);
  assert.equal(press(v, '\x1b[3~'), null);
  assert.equal(press(v, 'y').end.name, 'b');
});

test('session numbers: kept for life, old sessions get free ones', () => {
  const list = numbered([session('new', abs('n'), { id: 2, started: 9 }), session('o2', abs('o'), { started: 5 }), session('o1', abs('p'), { started: 3 })]);
  assert.deepEqual(list.map((s) => `${s.id} ${s.name}`), ['1 o1', '2 new', '3 o2']);
});

test('ago', () => {
  const now = Date.now();
  assert.deepEqual([0, 30e3, 5 * 60e3, 3 * 3600e3, 50 * 3600e3].map((d) => ago(now - d, now)), ['now', 'now', '5m ago', '3h ago', '2d ago']);
  assert.match(ago(now - 30 * 86400e3, now), /^\d{4}-\d\d-\d\d$/);
  assert.equal(ago(0), '');
});

test('start screen: filter, pick, forget, open a typed path, leave', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'f.txt'), '');
  const gone = [];
  const items = startItems({ cwd: dir, sessions: [], recent: { folders: folders('alpha', 'beta'), files: [] }, stamp: 'a' });
  const v = new StartScreen(items, { cwd: dir, onForget: (p) => gone.push(p) });
  assert.deepEqual(press(v, '\r'), { go: { folder: dir } });
  press(v, 'b', 'e', 't');
  assert.deepEqual(press(v, '\r'), { go: { folder: abs('beta') } });
  press(v, '\x1b[3~');
  assert.deepEqual(gone, [abs('beta')]);
  assert.equal(v.items.length, 0);
  assert.equal(press(v, '\r'), null);
  press(v, '\x15', './f.txt'[0], '/', 'f', '.', 't', 'x', 't');
  assert.deepEqual(press(v, '\r'), { go: { folder: dir, file: path.join(dir, 'f.txt') } });
  assert.equal(press(v, '\x1b'), null, 'the first Esc clears the text');
  assert.deepEqual(press(v, '\x1b'), { quit: true });
});

test('start screen: draws at any size, with the marked entry in view', () => {
  const recent = { folders: folders(...Array.from({ length: 15 }, (_, i) => `folder-${i}`)), files: [] };
  const v = new StartScreen(startItems({ cwd: abs('here'), sessions: [], recent, stamp: 'a' }), { cwd: abs('here') });
  press(v, '\x1b[F');
  for (const [w, h] of [[120, 40], [80, 24], [60, 14], [20, 5]]) {
    const scr = new Screen(() => {});
    scr.resize(w, h);
    v.render(scr);
    const text = Array.from({ length: h }, (_, y) => scr.ch.slice(y * w, (y + 1) * w).join('')).join('\n');
    if (h >= 14) assert.match(text, />[\s\d]+folder-14/, `${w}x${h}`);
  }
});

test('paths: home is ~, words are not paths', () => {
  const home = os.homedir();
  assert.equal(tidy(path.join(home, 'code', 'x')), '~/code/x');
  assert.ok(!tidy(`${home}2`).startsWith('~'));
  assert.equal(typedPath('beta', home), null);
  assert.deepEqual(typedPath('~', home).go, { folder: home });
});

test('start screen: walk to another folder or file and open it', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'code', 'deep'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'code2'));
  fs.writeFileSync(path.join(dir, 'code', 'a.txt'), '');
  fs.writeFileSync(path.join(dir, '.hidden'), '');
  const v = new StartScreen(startItems({ cwd: dir, sessions: [], recent: { folders: [], files: [] }, stamp: 'a' }), { cwd: dir });
  const labels = () => v.items.map((i) => i.label);
  assert.equal(press(v, 'a', 'n', 'o', 't', 'h', '\r'), null, 'it asks for a path first');
  assert.equal(v.q, `${tidy(dir)}/`);
  assert.deepEqual(labels(), [path.basename(dir), 'code/', 'code2/']);
  assert.deepEqual(press(v, '\r'), { go: { folder: dir } });
  press(v, 'c', 'o', 'd', 'e');
  assert.deepEqual(press(v, '\r'), { go: { folder: path.join(dir, 'code') } }, 'the exact name first');
  press(v, '\t');
  assert.deepEqual(labels(), ['code', 'deep/', 'a.txt']);
  assert.deepEqual(press(v, 'a', '\r'), { go: { folder: dir, file: path.join(dir, 'code', 'a.txt') } }, 'a file inside this folder opens in it');
  press(v, '\x1b[D');
  assert.equal(v.q, `${tidy(dir)}/code/`, 'Left drops the name');
  press(v, '\x1b[D');
  assert.equal(v.q, `${tidy(dir)}/`, 'then goes one up');
  press(v, '\x15', '~');
  press(v, '\x1b[D');
  assert.equal(path.resolve(v.q), path.dirname(os.homedir()), 'up from ~');
  assert.equal(press(v, '\x1b[3~'), null, 'Del does nothing here');
  assert.equal(press(v, '\x1b'), null);
  assert.equal(v.q, '');
  assert.equal(v.items[0].section, 'THIS FOLDER', 'Esc goes back to the list');
});

test('start screen: a new file or folder is created, never over an old one', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'old.txt'), 'keep me');
  const v = new StartScreen(startItems({ cwd: dir, sessions: [], recent: { folders: [], files: [] }, stamp: 'a' }), { cwd: dir });
  press(v, 'n', 'e', 'w', ' ', 'f', 'i', '\r');
  assert.equal(v.ask, 'file');
  assert.equal(press(v, '\r'), null, 'no name yet');
  assert.equal(press(v, ...'old.txt', '\r'), null);
  assert.match(v.note, /already there/);
  assert.throws(() => create({ path: path.join(dir, 'old.txt'), dir: false }), /EEXIST/);
  assert.equal(fs.readFileSync(path.join(dir, 'old.txt'), 'utf8'), 'keep me');
  press(v, '\x1b[D', ...'src/new.js');
  const r = press(v, '\r');
  const p = path.join(dir, 'src', 'new.js');
  assert.deepEqual(r, { create: { path: p, dir: false }, go: { folder: dir, file: p } });
  create(r.create);
  assert.equal(fs.readFileSync(p, 'utf8'), '');
  press(v, '\x1b', ...'new fo', '\r', ...'proj');
  const f = press(v, '\r');
  assert.deepEqual(f, { create: { path: path.join(dir, 'proj'), dir: true }, go: { folder: path.join(dir, 'proj') } });
  create(f.create);
  assert.ok(fs.statSync(path.join(dir, 'proj')).isDirectory());
  for (const [w, h] of [[80, 24], [24, 8]]) {
    const scr = new Screen(() => {});
    scr.resize(w, h);
    v.render(scr);
    assert.match(scr.ch.join(''), /proj/, 'the end of the path stays in view');
  }
});

test('start screen: Ctrl+X does what Del does, and a Mac is told so', () => {
  const recent = { folders: folders('old'), files: [] };
  const items = startItems({ cwd: abs('here'), sessions: [session('b', abs('b'), { id: 1 })], recent, stamp: 'a' });
  const gone = [];
  const v = new StartScreen(items, { cwd: abs('here'), mac: true, onForget: (p) => gone.push(p) });
  const shown = () => {
    const scr = new Screen(() => {});
    scr.resize(100, 40);
    v.render(scr);
    return scr.ch.join('');
  };
  v.sel = items.findIndex((i) => i.end);
  assert.match(shown(), /Ctrl\+X end session/);
  press(v, '\x18');
  assert.match(shown(), /End b\?/, 'it still asks');
  assert.equal(press(v, 'y').end.name, 'b');
  v.sel = items.findIndex((i) => i.forget);
  assert.match(shown(), /Ctrl\+X take off the list/);
  press(v, '\x18');
  assert.deepEqual(gone, [abs('old')]);
  assert.match((v.del = 'Del', v.sel = items.findIndex((i) => i.end), shown()), /Del end session/);
});
