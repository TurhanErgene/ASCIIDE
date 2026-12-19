import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseOne } from '../src/input.js';
import { addFile, addFolder, forget, loadRecent } from '../src/recent.js';
import { Screen } from '../src/screen.js';
import { StartScreen, startItems, tidy, typedPath } from '../src/start.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-recent-'));
const abs = (...p) => path.resolve(path.sep, ...p);
const press = (v, ...seqs) => seqs.map((s) => v.onKey(parseOne(s, true).key)).pop();
const session = (name, cwd, more = {}) => ({ name, cwd, shells: 1, windows: 0, dirty: 0, started: 1, attached: false, stamp: 'a', ...more });

test('recent list: newest first, no doubles, limited, survives a broken file', () => {
  const f = path.join(tmp(), 'r.json');
  for (let i = 0; i < 20; i++) addFolder(abs(`p${i}`), f);
  addFolder(abs('p10'), f);
  addFile(abs('p1', 'x.js'), abs('p1'), f);
  const r = loadRecent(f);
  assert.equal(r.folders.length, 15);
  assert.deepEqual(r.folders.slice(0, 2), [abs('p10'), abs('p19')]);
  assert.deepEqual(r.files, [{ path: abs('p1', 'x.js'), folder: abs('p1') }]);
  forget(abs('p10'), f);
  assert.equal(loadRecent(f).folders[0], abs('p19'));
  fs.writeFileSync(f, '{ nope');
  assert.deepEqual(loadRecent(f), { folders: [], files: [] });
});

test('start screen: what is offered, and a running folder only once', () => {
  const recent = { folders: [abs('here'), abs('b'), abs('old')], files: [{ path: abs('b', 'x.js'), folder: abs('b') }] };
  const sessions = [session('z', abs('z')), session('b', abs('b'), { dirty: 1, stamp: 'older' })];
  const items = startItems({ cwd: abs('here'), sessions, recent, stamp: 'a' });
  assert.deepEqual(items.map((i) => `${i.section}: ${i.label}`), [
    'THIS FOLDER: Open here', 'RUNNING SESSIONS: b', 'RUNNING SESSIONS: z', 'RECENT FOLDERS: old', 'RECENT FILES: x.js',
  ]);
  assert.match(items[1].note, /1 unsaved, old version/);
  const inB = startItems({ cwd: abs('b'), sessions, recent, stamp: 'a' });
  assert.deepEqual(inB.slice(0, 2).map((i) => i.go), [{ session: 'b' }, { folder: abs('b'), fresh: true }]);
});

test('start screen: filter, pick, forget, open a typed path, leave', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'f.txt'), '');
  const gone = [];
  const items = startItems({ cwd: dir, sessions: [], recent: { folders: [abs('alpha'), abs('beta')], files: [] }, stamp: 'a' });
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
  const recent = { folders: Array.from({ length: 15 }, (_, i) => abs(`folder-${i}`)), files: [] };
  const v = new StartScreen(startItems({ cwd: abs('here'), sessions: [], recent, stamp: 'a' }), { cwd: abs('here') });
  press(v, '\x1b[F');
  for (const [w, h] of [[120, 40], [80, 24], [60, 14], [20, 5]]) {
    const scr = new Screen(() => {});
    scr.resize(w, h);
    v.render(scr);
    const text = Array.from({ length: h }, (_, y) => scr.ch.slice(y * w, (y + 1) * w).join('')).join('\n');
    if (h >= 14) assert.match(text, />\s+folder-14/, `${w}x${h}`);
  }
});

test('paths: home is ~, words are not paths', () => {
  const home = os.homedir();
  assert.equal(tidy(path.join(home, 'code', 'x')), '~/code/x');
  assert.ok(!tidy(`${home}2`).startsWith('~'));
  assert.equal(typedPath('beta', home), null);
  assert.deepEqual(typedPath('~', home).go, { folder: home });
});
