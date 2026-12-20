import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.ASCIIDE_NO_LSP = '1';
process.env.ASCIIDE_CONFIG = path.join(os.tmpdir(), `asciide-test-${process.pid}-none.json`);
const { App } = await import('../src/app.js');
const { parseOne } = await import('../src/input.js');
const { SecretMarks, parseTree, scanStaged } = await import('../src/pwnls.js');
const { normalize } = await import('../src/config.js');

const ROOT = path.resolve(path.sep, 'p');
const TREE = `${ROOT}
├── .venv/
│   └── ok.txt
├── src/
│   ├── deep/
│   │   └── a b.js  ← SECRET: npm token on line 3, already in git!
│   └── x.sh  ← world-writable
├── .env  ← SECRET, not in .gitignore!
├── backup.txt  ← SECRET: private key
└── link -> no.txt

⚠ 4 risky files: 3 secrets
  not checked: node_modules skipped
What to do:
`;

// A stand-in for pwnls that prints what the test wants.
function fake(dir, out, code) {
  const f = path.join(dir, 'fake.cjs');
  fs.writeFileSync(f, `require('fs').writeSync(1, ${JSON.stringify(out)}); process.exitCode = ${code};`);
  return [process.execPath, f];
}

function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide pwnls ')));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' }).toString();
  git('init', '-q');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@example.com');
  fs.writeFileSync(path.join(dir, '.env'), 'x');
  git('add', '-A');
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 110, rows: 30 } });
  app.requestRender = () => {};
  const press = (s) => app.onKey(parseOne(s, true).key);
  const until = async (f) => {
    for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(f(), app.note?.text);
  };
  return { dir, git, app, press, until };
}

test('reads the tree pwnls prints', () => {
  const at = (...p) => path.join(ROOT, ...p);
  const found = parseTree(TREE, ROOT);
  assert.deepEqual(found, [
    { path: at('src', 'deep', 'a b.js'), kind: 'npm token', line: 3, state: 'committed' },
    { path: at('.env'), kind: 'secret file', line: 0, state: 'exposed' },
    { path: at('backup.txt'), kind: 'private key', line: 0, state: 'safe' },
  ]);
  const m = new SecretMarks(found, ROOT);
  const node = (dir, expanded, ...p) => ({ dir, expanded, path: at(...p) });
  assert.ok(m.has(node(false, false, '.env')));
  assert.ok(!m.has(node(false, false, 'backup.txt')), 'git does not have it');
  assert.ok(m.has(node(true, false, 'src')));
  assert.ok(!m.has(node(true, true, 'src')), 'an open folder shows the file itself');
});

test('a commit with a secret asks; n keeps it out, y commits', async () => {
  const { dir, git, app, press, until } = repo();
  app.cfg.pwnls = fake(dir, '⛔ pwnls stopped this commit\n   🔑 .env  secret file\n   🔑 a  b.js  npm token, line 3\n', 1);
  assert.deepEqual((await scanStaged(app.cfg.pwnls, dir))[1], { path: 'a  b.js', kind: 'npm token', line: 3 });
  const commit = async () => {
    app.gitCommit();
    for (const c of 'msg') press(c);
    press('\r');
    await until(() => app.prompt);
  };
  await commit();
  assert.match(app.prompt.text, /Commit a SECRET\?.*\.env \(secret file\) and 1 more/);
  press('n');
  await until(() => /nothing committed/.test(app.note.text));
  assert.throws(() => git('rev-parse', 'HEAD'));
  await commit();
  press('y');
  await until(() => /committed: msg/.test(app.note.text));
  assert.match(git('log', '--oneline'), /msg/);
});

test('a scanner that breaks does not stop a commit, and says so', async () => {
  const { dir, app, press, until } = repo();
  app.cfg.pwnls = fake(dir, 'Traceback', 1);
  app.gitCommit();
  press('m');
  press('\r');
  await until(() => /committed: m .*not checked for secrets/.test(app.note?.text || ''));
});

test('scan on request: a list that opens the line, or how to install it', async () => {
  const { dir, app, press } = repo();
  fs.writeFileSync(path.join(dir, 'k.js'), '1\n2\n3\n');
  app.cfg.pwnls = fake(dir, '├── .env  ← SECRET, already in git!\n└── k.js  ← SECRET: npm token on line 3, git would commit it!\n\n⚠ 2 risky files\n', 1);
  await app.scanSecrets();
  assert.equal(app.palette.items.length, 2);
  press('\x1b[B');
  press('\r');
  assert.deepEqual([path.basename(app.curDoc().file), app.curDoc().cy], ['k.js', 2]);
  app.cfg.pwnls = null;
  const PATH = process.env.PATH;
  process.env.PATH = '';
  await app.scanSecrets();
  process.env.PATH = PATH;
  assert.match(app.curDoc().lines.join('\n'), /pipx install/);
  assert.match(normalize({ pwnls: 'x' }).warnings[0], /"pwnls" must be/);
});
