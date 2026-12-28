// The practice game: every task can be done with the keys it names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.ASCIIDE_CONFIG = path.join(os.tmpdir(), `asciide-test-${process.pid}-none.json`);
process.env.ASCIIDE_NO_LSP = '1';
const { App } = await import('../src/app.js');
const { parseOne } = await import('../src/input.js');
const { Coach, TASKS, plant } = await import('../src/learn.js');

const fakeTerm = () => ({ title: '', shellName: 'sh', label: 'sh', send() {}, resize() {}, scrollToBottom() {}, render() {}, cursor: () => null, dispose() {}, kill() {} });

function game(opts) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'asciide-learn-'));
  plant(dir);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 100, rows: 40 } });
  app.scr.resize(100, 40);
  app.requestRender = () => {};
  app.makeTerm = fakeTerm;
  app.kbd = 'legacy';
  let clock = 0;
  const coach = (app.coach = new Coach(app, { now: () => clock, mix: (l) => l, ...opts }));
  coach.tidy();
  const press = (...s) => s.forEach((x) => app.onKey(parseOne(x, true).key));
  const screen = () => (app.scr.clear(), coach.render(app.scr, 35), Array.from({ length: 4 }, (_, i) => app.scr.ch.slice((35 + i) * 100, (36 + i) * 100).join('')).join('\n'));
  return { app, coach, press, screen, wait: (ms) => ((clock += ms), coach.tick()) };
}

// What a terminal sends for the keys each task names.
const ENTER = '\r';
const PLAY = {
  explorer: ['\x1be'], back: ['\x1be'], terminal: ['\x1bt', '1'], open: ['\x1bo', ...'palm', ENTER], window: ['\x1bw', '1'],
  line: ['\x07', ...'40', ENTER], far: ['\x07', ...'+50', ENTER], jump: ['\x1b[6;3~'], find: ['\x06', ...'gold'],
  move: ['\x1b[1;3A'], delete: ['\x0b', '\x0b'], undo: ['\x1a'], every: ['\x04', '\x04', '\x04', ...'dog'], save: ['\x13'],
  search: ['\x1bf', ...'treasure chest', ENTER], newfile: ['a', ...'hello.txt', ENTER], newterm: ['\x1bt', 'n'], split: ['\x1bt', 's'],
  closeterm: ['\x1bt', 'x'], hide: ['\x1bt', 'h'], palette: ['\x1bOP'],
};

test('every task can be done with its keys, and none is done before', async () => {
  const g = game();
  assert.match(g.screen(), /PRACTISE THE KEYS[^]*1 {2}show me the keys/);
  g.press('1');
  for (const t of TASKS) {
    assert.equal(g.coach.task?.id, t.id);
    g.coach.tick();
    assert.equal(g.coach.stage, 'task', `${t.id} is not done at the start`);
    const keys = PLAY[t.id];
    for (const [i, k] of keys.entries()) {
      if (t.id === 'search' && i === keys.length - 1) for (let n = 0; n < 100 && !g.app.search.results.length; n++) await new Promise((r) => setTimeout(r, 20));
      assert.equal(g.coach.stage, 'task', `${t.id} is not done before key ${i + 1}`);
      g.press(k);
    }
    for (let n = 0; n < 50 && g.coach.stage === 'task'; n++) await new Promise((r) => setTimeout(r, 20), g.coach.tick());
    assert.equal(g.coach.stage, 'praise', t.id);
    g.wait(2000);
  }
  assert.equal(g.coach.stage, 'end');
  assert.match(g.screen(), new RegExp(`DONE {2}${TASKS.length} of ${TASKS.length}[^]*from memory`));
});

test('from memory: the key stays hidden until a hint, and misses come again', () => {
  const g = game({ tasks: TASKS.slice(0, 3) });
  g.press('2');
  assert.match(g.screen(), /TASK 1 OF 3[^]*Which keys\?/);
  assert.doesNotMatch(g.screen(), /Press Alt/);
  g.wait(11000);
  assert.match(g.screen(), /Press Alt\+E/);
  g.press('\x1be', ENTER, '\x1be', ENTER); // the hinted one, then one without
  g.press('\x0e');
  assert.match(g.screen(), /Press Alt\+T then 1/, 'Ctrl+N gives the hint');
  g.press('\x0e', ENTER); // and then skips
  assert.match(g.screen(), /DONE {2}1 of 3[^]*3 {2}only the 2 I missed/);
  g.press('3');
  assert.deepEqual(g.coach.tasks.map((t) => t.id), ['explorer', 'terminal']);
});

test('the tasks name the keys as set, and as a Mac calls them', () => {
  const g = game();
  g.app.applyConfig({ cfg: { ...g.app.cfg, keybindings: { 'ctrl+y': 'editor.moveLineUp', 'alt+up': null }, keys: { ...g.app.cfg.keys, explorer: 'x' } } });
  g.press('1');
  g.app.mac = true;
  assert.match(g.screen(), /Press Alt\+X \(or Ctrl\+K X\)/);
  assert.equal(g.coach.how(TASKS.find((t) => t.id === 'move')), 'Ctrl+Y');
  g.app.applyConfig({ cfg: { ...g.app.cfg, keybindings: {} } });
  g.app.macApp = 'Apple_Terminal';
  g.app.applyKeys();
  assert.equal(g.coach.how(TASKS.find((t) => t.id === 'move')), 'Ctrl+K Up');
});

test('the mouse does nothing, Alt+Q leaves without asking', () => {
  const g = game();
  g.press('1', '\x1b[<0;5;5M');
  assert.match(g.screen(), /No mouse/);
  let code = null;
  g.app.onExit = (c) => (code = c);
  g.app.restore = () => {};
  g.press('\x1bq');
  assert.equal(code, 0);
});
