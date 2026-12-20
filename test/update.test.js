import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkLatest, cleanVersion, installKind, isNewer, loadCheck, plain, updateClone, versionAt, VERSION } from '../src/update.js';
import { Screen } from '../src/screen.js';
import { StartScreen } from '../src/start.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide update ')));

test('versions: compared as numbers, only plain ones accepted', () => {
  assert.ok(isNewer('0.10.0', '0.9.9'));
  assert.ok(isNewer('1.0.0', '0.99.0'));
  assert.ok(!isNewer('0.3.0', '0.3.0'));
  assert.ok(!isNewer('0.2.9', '0.3.0'));
  assert.equal(cleanVersion('v1.2.3'), '1.2.3');
  for (const bad of ['1.2', 'v1.2.3-beta', '1.2.3 & calc', '--x', null, {}]) assert.equal(cleanVersion(bad), null);
  assert.equal(plain('a\x1b[2J\r\nb\x07'), 'a[2J\nb');
});

test('check: once a day, offline is silent, a forced one asks and reports', async () => {
  let hits = 0;
  let answer = [200, { tag_name: 'v9.1.0', body: 'New \x1b[31mthings' }];
  const srv = http.createServer((req, res) => {
    hits++;
    res.writeHead(answer[0]).end(JSON.stringify(answer[1]));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const file = path.join(tmp(), 'sub', 'update.json');
  const at = (now, force = false) => checkLatest({ file, url, now, force });
  const H = 3600e3;
  const t0 = 1e12;
  assert.equal((await at(t0)).version, '9.1.0');
  assert.equal(loadCheck(file).notes, 'New [31mthings');
  await at(t0 + 23 * H);
  assert.equal(hits, 1);
  answer = [403, {}];
  assert.equal((await at(t0 + 25 * H)).version, '9.1.0', 'a failure keeps what was known');
  await at(t0 + 25.5 * H);
  assert.equal(hits, 2, 'and is not tried again at once');
  await assert.rejects(at(t0 + 26 * H, true), /403/);
  answer = [404, {}];
  assert.equal((await at(t0 + 27 * H)).version, null, 'no release');
  srv.close();
});

test('start screen: shows the version, and a newer one when it fits', () => {
  const shown = (cols, update) => {
    const scr = new Screen(() => {});
    scr.resize(cols, 20);
    const v = new StartScreen([], { cwd: '/' });
    v.update = update;
    v.render(scr);
    return scr.ch.join('');
  };
  assert.ok(shown(100, null).includes(`[ ASCIIDE ${VERSION} ]`));
  assert.ok(!shown(100, null).includes('acd update'));
  assert.match(shown(100, '9.1.0'), /9\.1\.0 is out: run acd update/);
  assert.match(shown(45, '9.1.0'), /\[ acd update \]/);
});

// A published repository with releases 1.0.0 and 1.1.0, and a clone on 1.0.0.
function repos({ newDeps = false } = {}) {
  const dir = tmp();
  const up = path.join(dir, 'up');
  const copy = path.join(dir, 'copy');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...a], { cwd, stdio: 'pipe' }).toString().trim();
  const release = (v, deps) => {
    fs.writeFileSync(path.join(up, 'package.json'), JSON.stringify({ version: v }));
    fs.writeFileSync(path.join(up, 'package-lock.json'), JSON.stringify({ version: v, packages: { '': { version: v, dependencies: deps } } }));
    git(up, 'add', '-A');
    git(up, 'commit', '-qm', v);
    git(up, 'tag', `v${v}`);
  };
  fs.mkdirSync(up);
  git(up, 'init', '-q');
  release('1.0.0', { a: '1' });
  git(dir, 'clone', '-q', up, copy);
  fs.mkdirSync(path.join(copy, 'node_modules'));
  release('1.1.0', { a: newDeps ? '2' : '1' });
  fs.writeFileSync(path.join(up, 'later.txt'), 'not released yet');
  git(up, 'add', '-A');
  git(up, 'commit', '-qm', 'later');
  const calls = [];
  const npm = (ok) => async (args) => (calls.push(args[0]), ok);
  return { copy, calls, git, go: (ok = true) => updateClone(copy, '1.1.0', { repo: up, npm: npm(ok) }) };
}

test('update a clone: moves to the release, npm only when packages changed', async () => {
  const a = repos();
  assert.equal(await installKind(a.copy), 'git');
  await a.go();
  assert.equal(versionAt(a.copy), '1.1.0');
  assert.ok(!fs.existsSync(path.join(a.copy, 'later.txt')), 'nothing past the release');
  assert.deepEqual(a.calls, []);
  const b = repos({ newDeps: true });
  await b.go();
  assert.deepEqual(b.calls, ['install']);
});

test('update a clone: changed files, own commits and a failed npm leave it as it was', async () => {
  const a = repos();
  fs.writeFileSync(path.join(a.copy, 'package.json'), '{"version":"1.0.0","mine":1}');
  await assert.rejects(a.go(), /changed files[^]*package\.json/);
  assert.match(fs.readFileSync(path.join(a.copy, 'package.json'), 'utf8'), /mine/);
  const b = repos();
  fs.writeFileSync(path.join(b.copy, 'x'), 'x');
  b.git(b.copy, 'add', '-A');
  b.git(b.copy, 'commit', '-qm', 'mine');
  await assert.rejects(b.go(), /commits of its own/);
  assert.equal(versionAt(b.copy), '1.0.0');
  const c = repos({ newDeps: true });
  await assert.rejects(c.go(false), /npm install failed[^]*Went back/);
  assert.equal(versionAt(c.copy), '1.0.0');
  await c.go();
  assert.equal(versionAt(c.copy), '1.1.0', 'trying again works');
});

test('a copy that is neither a clone nor global npm is left to the user', async () => {
  assert.equal(await installKind(tmp()), null);
});
