import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-hist-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { age, parseBlame, parseLog } = await import('../src/history.js');

function world({ repo = true } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-hist-')));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  const put = (f, t) => fs.writeFileSync(path.join(dir, f), t);
  if (repo) {
    g('init', '-q', '-b', 'main');
    for (const c of [['user.name', 'Ada'], ['user.email', 'a@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) g('config', ...c);
  }
  const commit = (msg, by = 'Ada') => (g('add', '-A'), g('commit', '-q', '-m', msg, `--author=${by} <x@example.invalid>`));
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  const parse = createInputParser((k) => app.onKey(k));
  const press = (...s) => s.forEach((x) => parse.feed(x));
  const until = async (f, what) => {
    for (const t0 = Date.now(); !f(); ) {
      if (Date.now() - t0 > 20000) throw new Error(`waited for ${what}; status: ${app.note?.text}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const draw = () => {
    app.attached = true;
    app.renderNow();
    const { cols, ch } = app.scr;
    return ch ? Array.from({ length: app.scr.rows }, (_, y) => ch.slice(y * cols, (y + 1) * cols).join('')) : [];
  };
  return { dir, app, g, put, commit, press, until, draw, open: (f) => app.openPath(path.join(dir, f)), say: () => app.note?.text || '' };
}

test('ages', () => {
  assert.deepEqual([0, 61, 7300, 86400 * 3, 86400 * 70, 86400 * 800].map((s) => age(1e9 - s, 1e9)), ['now', '1m', '2h', '3d', '2mo', '2y']);
});

test('log and blame output', () => {
  assert.deepEqual(parseLog('\x01aa\0a\0Ada\x005\0a subject\0\n\nold name.txt\n\x01bb\0b\0B\x006\0\0')[0], { hash: 'aa', short: 'a', author: 'Ada', at: 5, subject: 'a subject', file: 'old name.txt' });
  const h = 'a'.repeat(40);
  const lines = parseBlame(`${h} 1 1 2\nauthor Ada\nauthor-time 7\nsummary author x\nfilename f\n\tauthor nobody\n${h} 2 2\n\ttwo\n`);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], lines[1]);
  assert.deepEqual([lines[0].author, lines[0].at, lines[0].subject], ['Ada', 7, 'author x']);
});

test('history: all commits, filter, and what one changed', async () => {
  const w = world();
  w.put('a.txt', 'one\n');
  w.commit('first');
  w.put('a.txt', 'one\ntwo\n');
  w.put('b.txt', 'b\n');
  w.commit('second: two files', 'Bob');
  w.app.toggleGit();
  w.press('l');
  await w.until(() => w.app.palette, 'the list');
  assert.deepEqual(w.app.palette.all.map((i) => i.label.slice(i.label.indexOf(' ') + 2)), ['second: two files', 'first']);
  assert.match(w.app.palette.all[0].keys, /^Bob  /);
  w.press('bob', '\r');
  await w.until(() => w.app.curDoc()?.isDiff, 'the commit');
  const t = w.app.curDoc().lines.join('\n');
  assert.match(t, /Author: Bob/);
  assert.match(t, /\+two/);
  assert.match(t, /b\.txt/);
  assert.ok(w.app.curDoc().readOnly);
});

test('history of a file: through a rename, only its own changes', async () => {
  const w = world();
  w.put('old name.txt', 'one\ntwo\nthree\n');
  w.put('other.txt', 'x\n');
  w.commit('first');
  w.g('mv', 'old name.txt', 'new.txt');
  w.commit('moved');
  w.put('new.txt', 'one\ntwo\nthree\nfour\n');
  w.commit('more');
  w.put('other.txt', 'y\n');
  w.commit('not this file');
  w.open('new.txt');
  w.press('\x0b', 'h');
  await w.until(() => w.app.palette, 'the list');
  assert.equal(w.app.palette.all.length, 3);
  w.press('first', '\r');
  await w.until(() => w.app.curDoc()?.isDiff, 'the commit');
  const t = w.app.curDoc().lines.join('\n');
  assert.match(t, /old name\.txt/);
  assert.doesNotMatch(t, /other\.txt/);
});

test('blame: names beside the lines follow typing and a commit', async () => {
  const w = world();
  w.put('a.txt', 'one\r\ntwo\r\n');
  w.commit('first');
  w.put('a.txt', 'one\r\nTWO\r\n');
  w.commit('louder', 'Bob');
  w.open('a.txt');
  const d = w.app.curDoc();
  w.press('\x0b', 'b');
  await w.until(() => d.blame?.lines.length, 'blame');
  assert.deepEqual(d.blame.lines.slice(0, 2).map((c) => c.author), ['Ada', 'Bob']);
  let rows = w.draw().join('\n');
  assert.match(rows, /Ada +now +1 \| one/);
  assert.match(rows, /Bob +now +2 \| TWO/);
  w.app.note = null;
  rows = w.draw().join('\n');
  assert.match(rows, /Ada, just now: first/, 'the status bar tells more');
  // a click still lands on the right character
  const y = w.draw().findIndex((l) => l.includes('| TWO'));
  const x = w.draw()[y].indexOf('TWO') + 1;
  w.press(`\x1b[<0;${x + 1};${y + 1}M`, `\x1b[<0;${x + 1};${y + 1}m`);
  assert.deepEqual([d.cy, d.cx], [1, 1]);
  d.cy = 0;
  d.setX(3);
  w.press('\r', 'new');
  w.draw();
  await w.until(() => d.blame.rev === d.rev && d.blame.lines[1]?.none, 'the new line');
  assert.deepEqual(d.blame.lines.slice(0, 3).map((c) => (c.none ? '-' : c.author)), ['Ada', '-', 'Bob']);
  assert.match(w.draw().join('\n'), /not committed +2 \| new/);
  w.press('\x0b', 'o');
  assert.match(w.say(), /not committed yet/);
  w.press('\x1b[B', '\x0b', 'o');
  await w.until(() => w.app.curDoc()?.isDiff, 'the commit');
  assert.match(w.app.curDoc().lines.join('\n'), /louder/);
  w.app.selectWindow(w.app.wins.indexOf(d));
  w.press('\x0b', 'b');
  assert.equal(d.blame, null);
});

test('where there is no history it says so', async () => {
  const w = world();
  w.put('a.txt', 'x\n');
  w.app.toggleGit();
  w.press('l');
  await w.until(() => /nothing is committed yet/.test(w.say()), 'no commits');
  w.put('b.txt', 'x\n');
  w.g('add', 'b.txt');
  w.commit('b');
  w.put('c.txt', 'x\n');
  w.open('c.txt');
  w.press('\x0b', 'b');
  await w.until(() => /does not know this file/.test(w.say()), 'unknown file');
  assert.equal(w.app.curDoc().blame, null);
  w.press('\x0b', 'h');
  await w.until(() => /never committed/.test(w.say()), 'no history');
  const n = world({ repo: false });
  n.put('a.txt', 'x\n');
  n.open('a.txt');
  n.press('\x0b', 'b');
  await n.until(() => /not in a git repository/.test(n.say()), 'no repository');
  n.press('\x0b', 'h');
  await n.until(() => /not in a git repository/.test(n.say()), 'no repository');
});

test('a repository of another user: asks, adds it to the trusted ones, goes on', async () => {
  const w = world();
  w.put('a.txt', 'one\n');
  w.commit('first');
  // Git can be told to see another owner; its settings go to a file of ours,
  // and the system's are left out: they may trust every folder.
  const conf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-gitcfg-')), 'config');
  fs.writeFileSync(conf, '');
  const { ENV } = await import('../src/git.js');
  Object.assign(ENV, { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_GLOBAL: conf, GIT_CONFIG_NOSYSTEM: '1' });
  try {
    w.open('a.txt');
    w.press('\x0b', 'b');
    await w.until(() => w.app.prompt, 'the question');
    assert.match(w.app.prompt.text, /^Trust this repository\?/);
    w.press('n');
    assert.equal(fs.readFileSync(conf, 'utf8'), '', 'no means no');
    w.app.toggleGit();
    assert.match(w.app.prompt.text, /^Trust/);
    w.press('\x1b');
    await w.until(() => !w.app.prompt, 'the question to close');
    assert.match(w.draw().join('\n'), /t  trust it/);
    w.app.focusEditor();
    w.press('\x0b', 'h');
    await w.until(() => w.app.prompt, 'the question');
    w.press('y');
    await w.until(() => w.app.palette, 'the history, after yes');
    assert.match(fs.readFileSync(conf, 'utf8'), /directory = /);
    assert.equal(w.app.git.st.branch, 'main');
  } finally {
    delete ENV.GIT_TEST_ASSUME_DIFFERENT_OWNER;
    delete ENV.GIT_CONFIG_GLOBAL;
    delete ENV.GIT_CONFIG_NOSYSTEM;
  }
});

test('the name git wants for a repository in WSL', async () => {
  const { untrusted } = await import('../src/git.js');
  const err = "fatal: detected dubious ownership in repository at '//wsl.localhost/Debian/home/ada/x y'\nTo add an exception for this directory, call:\n\n\tgit config --global --add safe.directory '%(prefix)///wsl.localhost/Debian/home/ada/x y'";
  assert.equal(untrusted(err), '%(prefix)///wsl.localhost/Debian/home/ada/x y');
  assert.equal(untrusted('fatal: not a git repository'), null);
});

test('Ctrl+K H without a file says what is missing', () => {
  const w = world({ repo: false });
  w.press('\x0b', 'h');
  assert.match(w.say(), /^Ctrl\+K then H works in a file: open one with Alt\+O first/);
  w.press('\x0b', 'j');
  assert.match(w.say(), /nothing bound to that/);
});

test('a folder opened through a link: files are named the way it was opened', async () => {
  const { GitView, topFolder } = await import('../src/git.js');
  const w = world();
  fs.mkdirSync(path.join(w.dir, 'sub'));
  w.put('sub/a.txt', 'one\n');
  w.commit('first');
  w.put('sub/a.txt', 'two\n');
  const at = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-link-')));
  const link = path.join(at, 'link');
  fs.symlinkSync(w.dir, link, 'junction');
  for (const cwd of [link, path.join(link, 'sub')]) {
    const v = new GitView(cwd);
    v.refresh();
    assert.equal(v.root, link);
    assert.equal(v.abs(v.files()[0]), path.join(link, 'sub', 'a.txt'));
  }
  // A link into the middle of a repository has no spelling of its own for the top.
  const mid = path.join(at, 'mid');
  fs.symlinkSync(path.join(w.dir, 'sub'), mid, 'junction');
  assert.equal(topFolder(mid, w.dir), w.dir);
  assert.equal(topFolder(w.dir, w.dir), w.dir);
});

test('the title keeps the folder and the branch when the computer has a long name', () => {
  const w = world();
  w.app.who = `ada@${'x'.repeat(70)}  ~/code/orbits`;
  assert.match(w.draw()[0], /~\/code\/orbits {2}git:main/);
  w.app.who = `ada@mac  ~/${'long/'.repeat(30)}`;
  assert.match(w.draw()[0], /git:main/);
});
