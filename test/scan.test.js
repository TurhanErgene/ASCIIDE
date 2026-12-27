import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_FILE, load, poolEnv, scan } from '../src/scan.js';
import { forgetFiles, listFiles } from '../src/files.js';
import { SearchView } from '../src/search.js';
import { shellEnv } from '../src/terminal.js';
import { Palette } from '../src/palette.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-scan-'));
const put = (n, t) => (fs.writeFileSync(path.join(dir, n), t), path.join(dir, n));

test('files come in their order, however long each takes, until told to stop', async () => {
  const files = Array.from({ length: 60 }, (_, i) => i);
  const get = (i) => new Promise((r) => setTimeout(() => r(i * 2), (i * 7) % 20));
  const seen = [];
  assert.equal(await scan(files, { get, each: (f, r) => seen.push([f, r]), alive: () => true }), true);
  assert.deepEqual(seen, files.map((i) => [i, i * 2]));
  let n = 0;
  assert.equal(await scan(files, { get, each: () => n++, alive: () => n < 5 }), false);
  assert.equal(n, 5);
});

test('binary, missing and too large files have no text', async () => {
  assert.equal((await load(put('a.txt', 'hi'))).text, 'hi');
  assert.equal((await load(put('b.bin', 'a\0b'))).text, null);
  assert.equal((await load(path.join(dir, 'none'))).text, null);
  assert.equal((await load(put('big.txt', 'x'.repeat(MAX_FILE + 1)))).large, true);
});

test('search says when it left a file out', async () => {
  const s = new SearchView({ root: dir, rel: (f) => path.basename(f), onChange() {} });
  s.input.value = 'hi';
  s.run();
  for (const t0 = Date.now(); s.state !== 'done' && Date.now() - t0 < 10000; ) await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.summary(), '1 matches in 1 file, 1 too large');
});

test('a list cut short is not given to someone who wants more', () => {
  forgetFiles();
  fs.mkdirSync(path.join(dir, 'sub'));
  put('sub/c.txt', 'c');
  const short = listFiles(dir, { limit: 1 });
  assert.ok(short.partial);
  assert.equal(listFiles(dir).files.length, 4);
  assert.ok(!listFiles(dir).partial);
});

test('the reading threads are Asciide\'s own: shells do not see them', () => {
  const e = poolEnv({ A: '1' });
  assert.equal(e.UV_THREADPOOL_SIZE, '8');
  assert.ok(!('UV_THREADPOOL_SIZE' in shellEnv(e)) && !('ASCIIDE_POOL' in shellEnv(e)));
  const own = poolEnv({ UV_THREADPOOL_SIZE: '2' });
  assert.equal(shellEnv(own).UV_THREADPOOL_SIZE, '2', 'the user\'s own stays');
});

test('a very long list: typing on, taking back and growing find the same', () => {
  const items = Array.from({ length: 6000 }, (_, i) => ({ label: `name ${i}` }));
  const p = new Palette(items);
  const type = (c) => p.handleKey(c === '<' ? { name: 'backspace' } : { name: c, ch: c });
  const n = () => p.items.length;
  const want = (q) => new Palette(items, { q }).items.length;
  for (const [c, q] of [['5', '5'], ['9', '59'], ['9', '599'], ['<', '59'], ['1', '591']]) {
    type(c);
    assert.equal(n(), want(q), q);
  }
  items.push({ label: 'name 591 more' });
  p.setItems(items);
  assert.equal(n(), want('591'));
});
