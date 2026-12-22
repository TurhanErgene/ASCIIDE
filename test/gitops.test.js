import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-gitops-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { parseStatus } = await import('../src/git.js');
const { gitError, parseBranches } = await import('../src/gitops.js');

// A server, our copy (open in the app) and a colleague's copy.
function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-gitops-'));
  const run = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const [server, mine, theirs] = ['server.git', 'mine', 'theirs'].map((n) => path.join(dir, n));
  const setup = (d) => [['user.name', 't'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']].forEach((c) => run(d, 'config', ...c));
  run(dir, 'init', '-q', '--bare', '-b', 'main', server);
  run(dir, 'clone', '-q', server, mine);
  setup(mine);
  run(mine, 'checkout', '-q', '-B', 'main');
  const put = (d, f, text) => fs.writeFileSync(path.join(d, f), text);
  const commit = (d, f, text, msg = f) => (put(d, f, text), run(d, 'add', '-A'), run(d, 'commit', '-q', '-m', msg));
  commit(mine, 'a.txt', 'one\n', 'first');
  run(mine, 'push', '-q', '-u', 'origin', 'main');
  run(dir, 'clone', '-q', server, theirs);
  setup(theirs);

  const app = new App({ cwd: mine, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  const parse = createInputParser((k) => app.onKey(k));
  const press = (...s) => s.forEach((x) => (typeof parse === 'function' ? parse(x) : parse.feed(x)));
  const idle = async () => {
    const t0 = Date.now();
    do {
      await new Promise((r) => setTimeout(r, 15));
      if (Date.now() - t0 > 15000) throw new Error(`still ${app.git.busy}`);
    } while (app.git.busy);
    await new Promise((r) => setTimeout(r, 15));
  };
  const read = (f) => fs.readFileSync(path.join(mine, f), 'utf8');
  app.toggleGit();
  return { dir, server, mine, theirs, app, press, idle, read, put, commit, me: (...a) => run(mine, ...a), them: (...a) => run(theirs, ...a), srv: (...a) => run(server, ...a), say: () => app.note?.text || '' };
}

test('push: sends commits, says when there are none, and when the server is ahead', async () => {
  const w = world();
  w.press('P');
  await w.idle();
  assert.equal(w.say(), 'nothing to push');
  w.commit(w.mine, 'b.txt', 'b\n');
  w.press('P');
  await w.idle();
  assert.match(w.say(), /pushed 1 commit to origin\/main/);
  assert.equal(w.srv('rev-parse', 'main'), w.me('rev-parse', 'HEAD'));

  w.them('pull', '-q');
  w.commit(w.theirs, 'c.txt', 'c\n');
  w.them('push', '-q');
  w.commit(w.mine, 'd.txt', 'd\n');
  const before = w.srv('rev-parse', 'main');
  w.press('P');
  await w.idle();
  assert.match(w.say(), /pull first/);
  assert.equal(w.srv('rev-parse', 'main'), before, 'never forced');
});

test('push: a new branch is published only after a yes', async () => {
  const w = world();
  w.press('b');
  assert.equal(w.app.palette.title, 'BRANCHES');
  w.press(...'new', '\r');
  w.press(...'my idea', '\r');
  await w.idle();
  assert.equal(w.me('branch', '--show-current'), 'my-idea');
  w.press('P');
  assert.match(w.app.prompt.text, /Publish the branch my-idea to origin/);
  w.press('n');
  await w.idle();
  assert.equal(w.srv('branch', '--list', 'my-idea'), '');
  w.press('P', 'y');
  await w.idle();
  assert.match(w.say(), /published my-idea/);
  assert.equal(w.app.git.st.upstream, 'origin/my-idea');
  w.srv('branch', '-D', 'my-idea');
  w.press('f');
  await w.idle();
  assert.ok(w.app.git.st.gone);
  w.press('P');
  assert.match(w.app.prompt.text, /Publish/, 'deleted on the server: asks again');
});

test('pull: open windows show the new text; unsaved text stops it', async () => {
  const w = world();
  w.app.openFile(path.join(w.mine, 'a.txt'));
  const d = w.app.curDoc();
  w.app.toggleGit();
  w.commit(w.theirs, 'a.txt', 'one\ntwo\n');
  w.them('push', '-q');
  w.press('f');
  await w.idle();
  assert.match(w.say(), /1 new commit on origin\/main/);
  assert.equal(w.read('a.txt'), 'one\n', 'fetch changes no files');

  d.insertText('mine ');
  w.press('p');
  await w.idle();
  assert.match(w.say(), /a\.txt is not saved/);
  assert.equal(w.read('a.txt'), 'one\n');
  d.save();
  w.press('p');
  await w.idle();
  assert.match(w.say(), /a\.txt has changes git would overwrite/);
  w.me('checkout', '--', 'a.txt');
  w.press('p');
  await w.idle();
  assert.match(w.say(), /pulled 1 commit/);
  assert.deepEqual(d.lines, ['one', 'two', '']);
  assert.equal(d.dirty, false);
  w.press('p');
  await w.idle();
  assert.equal(w.say(), 'already up to date');
});

test('pull: with commits on both sides it asks, then merges or rebases', async () => {
  for (const [k, parents] of [['m', 2], ['r', 1]]) {
    const w = world();
    w.commit(w.theirs, 'b.txt', 'b\n');
    w.them('push', '-q');
    w.commit(w.mine, 'c.txt', 'c\n');
    w.press('p');
    await w.idle();
    assert.match(w.app.prompt.text, /1 commit here, 1 on the server/);
    w.press(k);
    await w.idle();
    assert.equal(w.me('log', '-1', '--format=%P').split(' ').length, parents);
    assert.equal(w.read('b.txt') + w.read('c.txt'), 'b\nc\n');
  }
  const w = world();
  w.commit(w.theirs, 'b.txt', 'b\n');
  w.them('push', '-q');
  w.commit(w.mine, 'c.txt', 'c\n');
  w.press('p');
  w.app.setFocus('editor');
  await w.idle();
  assert.equal(w.app.prompt, null, 'no question while you type elsewhere');
});

test('conflicts: a rebase is undone, a merge can be solved or aborted', async () => {
  const w = world();
  w.commit(w.theirs, 'a.txt', 'theirs\n');
  w.them('push', '-q');
  w.commit(w.mine, 'a.txt', 'mine\n');
  const head = w.me('rev-parse', 'HEAD');
  const go = async (k) => {
    w.press('p');
    await w.idle();
    w.press(k);
    await w.idle();
  };
  await go('r');
  assert.match(w.say(), /undone/);
  assert.equal(w.me('rev-parse', 'HEAD'), head);
  assert.equal(w.me('status', '--porcelain'), '');
  await go('m');
  assert.match(w.say(), /both sides changed/);
  assert.deepEqual(w.app.git.files().map((e) => e.code + e.path), ['Ua.txt']);
  w.press('c');
  assert.match(w.say(), /still has a conflict/);
  w.app.gitDo('abortMerge');
  await w.idle();
  assert.equal(w.read('a.txt'), 'mine\n');
  await go('m');
  w.put(w.mine, 'a.txt', 'both\n');
  w.press('s', 'c', ...'joined', '\r');
  await w.idle();
  assert.equal(w.me('log', '-1', '--format=%P').split(' ').length, 2);
});

test('branches: switching closes files the other one lacks, and takes server branches', async () => {
  const w = world();
  w.them('checkout', '-q', '-b', 'feature/x');
  w.commit(w.theirs, 'a.txt', 'x\n');
  w.them('push', '-q', '-u', 'origin', 'feature/x');
  w.commit(w.mine, 'only-main.txt', 'm\n');
  w.press('f');
  await w.idle();
  w.app.openFile(path.join(w.mine, 'only-main.txt'));
  w.app.openFile(path.join(w.mine, 'a.txt'));
  const a = w.app.curDoc();
  w.app.toggleGit();
  w.press('b', ...'feature', '\r');
  await w.idle();
  assert.equal(w.say(), 'on feature/x');
  assert.equal(w.app.git.st.upstream, 'origin/feature/x');
  assert.deepEqual(a.lines, ['x', '']);
  assert.deepEqual(w.app.wins.filter((d) => d?.file).map((d) => d.title), ['a.txt']);
  w.put(w.mine, 'a.txt', 'changed\n');
  w.press('b', ...'main', '\r');
  await w.idle();
  assert.match(w.say(), /not switched: a\.txt has changes/);
  assert.equal(w.read('a.txt'), 'changed\n');
});

test('stash: puts changes and new files away, Z brings them back', async () => {
  const w = world();
  w.press('z');
  assert.match(w.say(), /nothing to stash/);
  w.put(w.mine, 'a.txt', 'changed\n');
  w.put(w.mine, 'new.txt', 'new\n');
  w.press('z', ...'half done', '\r');
  await w.idle();
  assert.equal(w.me('status', '--porcelain'), '');
  assert.ok(!fs.existsSync(path.join(w.mine, 'new.txt')));
  w.put(w.mine, 'a.txt', 'in the way\n');
  w.press('Z', '\r');
  await w.idle();
  assert.match(w.say(), /a\.txt is in the way/);
  assert.equal(w.read('a.txt'), 'in the way\n');
  assert.ok(!fs.existsSync(path.join(w.mine, 'new.txt')), 'nothing half brought back');
  w.me('checkout', '--', 'a.txt');
  w.press('Z');
  assert.match(w.app.palette.items[0].label, /half done/);
  w.press('\r');
  await w.idle();
  assert.equal(w.read('a.txt') + w.read('new.txt'), 'changed\nnew\n');
  assert.equal(w.me('stash', 'list'), '');
});

test('no server, no repository: said plainly', async () => {
  const w = world();
  w.me('remote', 'remove', 'origin');
  w.press('P');
  assert.match(w.say(), /no server to push to/);
  w.press('p');
  assert.match(w.say(), /not on a server yet/);
});

test('git output becomes one useful line', () => {
  assert.match(gitError("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), /wants a login/);
  assert.match(gitError('git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.'), /SSH key/);
  assert.equal(gitError('hint: x\nfatal: bad thing'), 'bad thing');
  const s = parseStatus(['## main...origin/main [gone]', 'UU a', 'AA b', 'A  c', ''].join('\0'));
  assert.ok(s.gone);
  assert.deepEqual([s.staged.map((e) => e.path), s.changes.map((e) => e.code + e.path)], [['c'], ['Ua', 'Ub']]);
  const b = parseBranches(['refs/heads/main\0*\0now\0', 'refs/remotes/origin/HEAD\0 \0now\0', 'refs/remotes/origin/main\0 \0now\0', 'refs/remotes/origin/a/b\0 \0now\0'].join('\n'), ['origin']);
  assert.deepEqual(b.map((x) => x.name), ['main', 'a/b']);
});
