import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-recover-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { Doc } = await import('../src/editor.js');
const { Keeper, leftBehind, unsavedDir } = await import('../src/recover.js');
const { startItems } = await import('../src/start.js');

const DIR = unsavedDir();
const DEAD = 2 ** 30; // no process has this number
const files = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR) : []);

function open(dir) {
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.keeper = new Keeper(app);
  clearInterval(app.keeper.timer); // the tests say when
  app.onExit = (code) => (app.code = code);
  app.bringBack();
  return app;
}
function world(text = 'one\ntwo') {
  fs.rmSync(DIR, { recursive: true, force: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-recover-'));
  const file = path.join(dir, 'a.txt');
  fs.writeFileSync(file, text);
  return { dir, file };
}
const typeIn = (d, s) => [...s].forEach((c) => d.handleKey({ name: c, ch: c }));
const textOf = (d) => d.lines.join('\n');
const tick = (app) => ((app.keeper.next = 0), app.keeper.tick());
// As if the program that wrote the copies had died.
const die = (change = {}) => {
  for (const n of files()) {
    const f = path.join(DIR, n);
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), pid: DEAD, ...change }));
  }
};

test('unsaved text is copied, and comes back unsaved after a kill', async () => {
  const { dir, file } = world();
  const a = open(dir);
  a.openPath(file);
  await tick(a);
  assert.deepEqual(files(), [], 'nothing unsaved, nothing kept');
  typeIn(a.curDoc(), 'new-');
  await tick(a);
  assert.equal(files().length, 1);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(DIR, files()[0])).mode & 0o777, 0o600);
    assert.equal(fs.statSync(DIR).mode & 0o777, 0o700);
  }
  die();
  const b = open(dir);
  const d = b.curDoc();
  assert.equal(textOf(d), 'new-one\ntwo');
  assert.ok(d.dirty);
  assert.equal(d.cx, 4);
  assert.equal(b.focus, 'editor');
  assert.match(b.news, /^brought back unsaved text: a\.txt .*Ctrl\+S saves it/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'one\ntwo', 'the file itself is not touched');
  assert.equal(files().length, 1, 'a second crash would not lose it');
  d.handleKey({ name: 'z', ctrl: true });
  assert.equal(textOf(d), 'one\ntwo');
});

test('saving or closing the window removes the copy', async () => {
  const { dir, file } = world();
  const a = open(dir);
  a.openPath(file);
  typeIn(a.curDoc(), 'x');
  await tick(a);
  a.curDoc().save();
  await tick(a);
  assert.deepEqual(files(), []);
  typeIn(a.curDoc(), 'y');
  await tick(a);
  assert.equal(files().length, 1);
  a.wins[a.winIdx] = null;
  await tick(a);
  assert.deepEqual(files(), []);
});

test('a crash keeps the last keys; quitting on purpose keeps nothing; a lost terminal does', () => {
  const { dir, file } = world();
  const start = () => {
    const a = open(dir);
    if (!a.curDoc()) a.openPath(file);
    typeIn(a.curDoc(), 'z');
    return a;
  };
  const err = process.stderr.write;
  let said = '';
  process.stderr.write = (s) => ((said += s), true);
  const a = start();
  try {
    a.crash(new Error('boom'));
  } finally {
    process.stderr.write = err;
  }
  assert.equal(a.code, 1);
  assert.match(said, /unsaved text is kept/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DIR, files()[0]))).text, 'zone\ntwo');
  die();
  const b = start();
  b.exit(0, { discard: true });
  assert.deepEqual(files(), []);
  start().exit(0);
  assert.equal(files().length, 1);
});

test('text of a running Asciide or of another folder is left alone', async () => {
  const { dir, file } = world();
  const a = open(dir);
  a.openPath(file);
  typeIn(a.curDoc(), 'x');
  await tick(a);
  die({ pid: process.ppid });
  assert.equal(open(dir).news, null);
  assert.equal(files().length, 1);
  const f = path.join(DIR, files()[0]);
  const old = new Date(Date.now() - 3600e3);
  fs.utimesSync(f, old, old); // the number is another program's by now
  assert.equal(leftBehind().length, 1);
  assert.equal(open(os.tmpdir()).news, null);
  assert.equal(files().length, 1);
});

test('a file that changed since, was deleted, was saved after all, or never existed', async () => {
  const { dir, file } = world();
  const go = async (change) => {
    const a = open(dir);
    if (!a.wins.some(Boolean)) a.openPath(file);
    typeIn(a.curDoc(), 'k');
    await tick(a);
    die();
    change();
    return open(dir);
  };
  let b = await go(() => fs.writeFileSync(file, 'someone else wrote this'));
  assert.match(b.news, /CHANGED/);
  assert.equal(textOf(b.curDoc()), 'kone\ntwo');
  b.keeper.close({ discard: true });
  fs.writeFileSync(file, 'one');
  b = await go(() => fs.unlinkSync(file));
  assert.equal(textOf(b.curDoc()), 'kone');
  assert.equal(b.curDoc().file, file);
  b.keeper.close({ discard: true });
  fs.writeFileSync(file, 'one');
  b = await go(() => fs.writeFileSync(file, 'kone'));
  assert.equal(b.news, null);
  assert.deepEqual(files(), []);

  const c = open(dir);
  c.placeDoc(new Doc({ title: 'untitled' }));
  typeIn(c.curDoc(), 'hello');
  await tick(c);
  die();
  assert.equal(textOf(open(dir).curDoc()), 'hello');
});

test('Windows line ends stay', async () => {
  const { dir, file } = world('one\r\ntwo');
  const a = open(dir);
  a.openPath(file);
  typeIn(a.curDoc(), 'x');
  await tick(a);
  die();
  const b = open(dir);
  b.curDoc().save();
  assert.equal(fs.readFileSync(file, 'utf8'), 'xone\r\ntwo');
});

test('text that brings Asciide down each time is not brought back for ever', async () => {
  const { dir, file } = world();
  const a = open(dir);
  a.openPath(file);
  typeIn(a.curDoc(), 'x');
  await tick(a);
  for (let i = 0; i < 3; i++) {
    die();
    assert.match(open(dir).news, /^brought back/);
  }
  die();
  assert.match(open(dir).news, /^! unsaved text was left where it is/);
  assert.equal(files().length, 1);
});

test('no free window: the text waits', async () => {
  const { dir, file } = world();
  const a = open(dir);
  a.openPath(file);
  typeIn(a.curDoc(), 'x');
  await tick(a);
  die();
  const b = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  b.keeper = new Keeper(b);
  b.wins = b.wins.map((_, i) => new Doc({ title: `w${i}` }));
  b.bringBack();
  assert.match(b.news, /waiting/);
  assert.equal(files().length, 1);
});

test('"keepUnsaved": false keeps nothing; a folder that cannot be written is said once', async () => {
  const { dir, file } = world();
  const a = open(dir);
  a.openPath(file);
  a.cfg = { ...a.cfg, keepUnsaved: false };
  typeIn(a.curDoc(), 'x');
  await tick(a);
  assert.deepEqual(files(), []);
  a.cfg = { ...a.cfg, keepUnsaved: true };
  a.keeper.dir = path.join(file, 'not-a-folder');
  await tick(a);
  assert.match(a.note.text, /cannot keep copies/);
  a.note = null;
  await tick(a);
  assert.equal(a.note, null);
});

test('the start screen marks folders with unsaved text', () => {
  const list = startItems({ cwd: '/here', sessions: [], recent: { folders: [{ path: '/old', at: 1 }], files: [] }, stamp: 's', left: ['/old', '/old', '/lost'] });
  assert.equal(list.find((i) => i.label === 'old').note, '2 unsaved files to bring back');
  assert.equal(list.find((i) => i.label === 'lost').note, '1 unsaved file to bring back');
  assert.equal(list[0].note, '');
});
