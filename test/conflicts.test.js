import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-conf-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { linesOf, parseConflicts, partOf } = await import('../src/conflicts.js');

// A repository with a branch "side" that changes the same files as main.
// base/mine/theirs: { file: text, or null for "not there" }.
function world(base, mine, theirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-conf-'));
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } });
  const g = (...a) => {
    const r = git(...a);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const put = (files) => {
    for (const [f, t] of Object.entries(files)) {
      if (t === null) fs.rmSync(path.join(dir, f), { force: true });
      else fs.writeFileSync(path.join(dir, f), t);
    }
  };
  const commit = (files, msg) => (put(files), g('add', '-A'), g('commit', '-q', '-m', msg));
  g('init', '-q', '-b', 'main');
  for (const c of [['user.name', 't'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) g('config', ...c);
  commit(base, 'base');
  g('checkout', '-q', '-b', 'side');
  commit(theirs, 'theirs');
  g('checkout', '-q', 'main');
  if (mine) commit(mine, 'mine');
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  const parse = createInputParser((k) => app.onKey(k));
  const press = (...s) => s.forEach((x) => parse.feed(x));
  const show = () => {
    if (app.sideView === 'git' && app.focus === 'explorer') app.git.refresh();
    else app.toggleGit();
  };
  const idle = async () => {
    for (let i = 0; i < 1000 && (i < 2 || app.git.busy); i++) await new Promise((r) => setTimeout(r, 15));
  };
  return { dir, app, git, g, put, commit, press, show, idle, read: (f) => fs.readFileSync(path.join(dir, f), 'utf8'), text: () => app.curDoc().lines.join('\n'), ask: () => app.prompt?.text || '', say: () => app.note?.text || '' };
}
const two = (a, b) => `${a}\n1\n2\n3\n4\n5\n${b}\n`;

test('reading the marks', () => {
  const lines = ['a', '<<<<<<< HEAD', 'm', '||||||| 123', 'o', '=======', 't1', 't2', '>>>>>>> side', 'z', '=======', '>>>>>>> x', '<<<<<<< open'];
  const list = parseConflicts(lines);
  assert.deepEqual(list, [{ start: 1, base: 3, mid: 5, end: 8, upper: 'HEAD', lower: 'side' }]);
  assert.deepEqual(lines.map((_, i) => partOf(list, i)).slice(0, 10), [null, 'mark', 'upper', 'mark', 'base', 'mark', 'lower', 'lower', 'mark', null]);
  assert.deepEqual(linesOf(lines, list[0], 'upper'), ['m']);
  assert.deepEqual(linesOf(lines, list[0], 'lower'), ['t1', 't2']);
  assert.deepEqual(linesOf(lines, list[0], 'both'), ['m', 't1', 't2']);
  assert.deepEqual(parseConflicts(['Title', '=======', '<<<<<<<< eight', '>>>>>>> x']), []);
});

test('a merge from the list to the commit', async () => {
  const w = world({ 'a.txt': two('a', 'b'), 'b.txt': 'x\n' }, { 'a.txt': two('mine1', 'mine2'), 'b.txt': 'mine\n' }, { 'a.txt': two('theirs1', 'theirs2'), 'b.txt': 'theirs\n' });
  assert.equal(w.git('merge', 'side').status, 1);
  w.show();
  assert.deepEqual(w.app.git.files().map((e) => e.path), ['a.txt', 'b.txt']);
  w.press('\r');
  assert.equal(w.app.focus, 'editor');
  assert.match(w.ask(), /^Conflict 1 of 2: keep {3}m mine \(HEAD\) {3}t theirs \(side\) {3}b both {3}n next/);
  w.app.renderNow();
  w.press('t');
  assert.match(w.ask(), /^Conflict 1 of 1/);
  w.press('\x1a');
  assert.match(w.ask(), /^Conflict 1 of 2/, 'Ctrl+Z takes it back');
  w.press('t', 'b');
  assert.equal(w.text(), 'theirs1\n1\n2\n3\n4\n5\nmine2\ntheirs2\n');
  assert.match(w.ask(), /^No conflicts left in a\.txt\. Save it and mark it as resolved\?/);
  assert.match(w.read('a.txt'), /<<<<<<</, 'nothing is saved before y');
  w.press('y');
  assert.equal(w.read('a.txt'), 'theirs1\n1\n2\n3\n4\n5\nmine2\ntheirs2\n');
  assert.match(w.say(), /a\.txt is resolved {3}1 file to go: Enter/);
  assert.equal(w.app.focus, 'explorer');
  w.press('\r', 'm', 'y');
  assert.match(w.say(), /none left: c commits the merge/);
  w.press('c');
  assert.match(w.app.textIn.line.value, /^Merge branch 'side'/);
  w.press('\r');
  await w.idle();
  assert.equal(w.g('log', '-1', '--format=%P').split(' ').length, 2);
  assert.equal(w.g('show', 'HEAD:b.txt'), 'mine');
});

test('keeping yours everywhere still ends the merge', async () => {
  const w = world({ 'a.txt': 'a\n' }, { 'a.txt': 'mine\n' }, { 'a.txt': 'theirs\n' });
  w.git('merge', 'side');
  w.show();
  w.press('\r', 'm', 'y');
  assert.equal(w.g('status', '--porcelain'), '');
  w.press('c', '\r');
  await w.idle();
  assert.equal(w.g('log', '-1', '--format=%P').split(' ').length, 2);
});

test('"mine" is the lower version of a stash and of a rebase', () => {
  const s = world({ 'a.txt': 'a\n' }, { 'a.txt': 'committed\n' }, { 'a.txt': 'x\n' });
  s.g('reset', '-q', '--hard', 'HEAD~1');
  s.put({ 'a.txt': 'stashed\n' });
  s.g('stash');
  s.commit({ 'a.txt': 'committed\n' }, 'again');
  assert.equal(s.git('stash', 'pop').status, 1);
  s.show();
  s.press('\r');
  assert.match(s.ask(), /m mine \(Stashed changes\)/);
  s.press('m', 'y');
  assert.equal(s.read('a.txt'), 'stashed\n');
  assert.match(s.say(), /stash is still kept/);

  const r = world({ 'a.txt': 'a\n' }, { 'a.txt': 'mine\n' }, { 'a.txt': 'theirs\n' });
  assert.notEqual(r.git('rebase', 'side').status, 0);
  r.show();
  r.press('\r', 'm', 'y');
  assert.equal(r.read('a.txt'), 'mine\n');
  assert.match(r.say(), /git rebase --continue/);
  r.g('rebase', '--continue');
});

test('staging a file with marks left in it asks first', () => {
  const w = world({ 'a.txt': 'a\n' }, { 'a.txt': 'mine\n' }, { 'a.txt': 'theirs\n' });
  w.git('merge', 'side');
  w.show();
  for (const key of ['s', ' ', 'S']) {
    w.press(key);
    assert.match(w.ask(), /^a\.txt still has conflict marks in it/);
    w.press('n');
    assert.equal(w.app.git.files()[0].code, 'U');
  }
  w.press('s', 'y');
  assert.equal(w.app.git.files()[0].staged, true);
});

test('deleted on one side, and files that are not text', () => {
  const w = world({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.bin': '\0a' }, { 'a.txt': null, 'b.txt': null, 'c.bin': '\0mine' }, { 'a.txt': 'theirs\n', 'b.txt': 'theirs\n', 'c.bin': '\0theirs' });
  w.git('merge', 'side');
  w.show();
  w.press('\r');
  assert.match(w.ask(), /^a\.txt: one side deleted it, the other changed it\. {3}k keep the file {3}d delete it/);
  w.press('k', '\r', 'd', '\r');
  assert.match(w.ask(), /^c\.bin cannot be joined line by line/);
  w.press('t');
  assert.equal(w.read('a.txt'), 'theirs\n');
  assert.ok(!fs.existsSync(path.join(w.dir, 'b.txt')));
  assert.equal(w.read('c.bin'), '\0theirs');
  assert.equal(w.app.git.files().filter((e) => e.code === 'U').length, 0);
});

test('by hand: Esc, edit, Ctrl+K M goes on; line ends stay; n and p move', () => {
  const crlf = (s) => s.replace(/\n/g, '\r\n');
  const w = world({ 'a.txt': crlf(two('a', 'b')) }, { 'a.txt': crlf(two('mine1', 'mine2')) }, { 'a.txt': crlf(two('theirs1', 'theirs2')) });
  w.git('merge', 'side');
  w.show();
  w.press('\r', 'n');
  assert.match(w.ask(), /^Conflict 2 of 2/);
  w.press('p');
  assert.match(w.ask(), /^Conflict 1 of 2/);
  w.app.onKey({ name: 'escape' });
  assert.equal(w.app.prompt, null);
  w.press('\x0b', 'm', 'm', 'm');
  assert.match(w.ask(), /^No conflicts left/);
  w.press('y');
  assert.equal(w.read('a.txt'), crlf(two('mine1', 'mine2')));
});

test('a file that changes while it asks is left alone', () => {
  const w = world({ 'a.txt': 'a\n' }, { 'a.txt': 'mine\n' }, { 'a.txt': 'theirs\n' });
  w.git('merge', 'side');
  w.show();
  w.press('\r');
  w.app.curDoc().setText('something else');
  w.press('m');
  assert.equal(w.text(), 'something else');
  assert.match(w.say(), /changed in the meantime/);
  w.press('\x0b', 'm');
  assert.match(w.ask(), /^No conflicts left/);
});
