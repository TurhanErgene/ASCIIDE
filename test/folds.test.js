import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../src/editor.js';
import { allFolds, foldAt, foldEnd, follow } from '../src/folds.js';
import { Screen } from '../src/screen.js';

const PY = ['import os', '', 'class A:', '    def f(self):', '        return 1', '', '    def g(self):', '        return 2', '', 'print(A())'];
const C = ['int main(void)', '{', '    if (x) {', '        y();', '    }', '}', 'int z;'];
const k = (name, extra = {}) => ({ name, ctrl: false, alt: false, shift: false, ...(name.length === 1 && !extra.ctrl ? { ch: name } : {}), ...extra });
const doc = (lines) => new Doc({ file: '/x.py', text: lines.join('\n') });
function drawn(d, h = 12) {
  const scr = new Screen(() => {});
  scr.resize(60, h);
  const c = d.render(scr, { x: 0, y: 0, w: 60, h }, true);
  return { c, rows: Array.from({ length: h }, (_, y) => scr.ch.slice(y * 60, (y + 1) * 60).join('').trimEnd()) };
}

test('what a line hides goes by indent, in Python and with braces', () => {
  assert.equal(foldEnd(PY, 2), 7);
  assert.equal(foldEnd(PY, 3), 4);
  assert.equal(foldEnd(PY, 0), 0);
  assert.equal(foldEnd(C, 0), 4, 'the closing brace still shows');
  assert.equal(foldAt(PY, 4), 3);
  assert.equal(foldAt(C, 3), 2);
  assert.equal(foldAt(C, 1), 0);
  assert.equal(foldAt(PY, 9), -1);
  assert.deepEqual(allFolds(PY), [[2, 7], [3, 4], [6, 7]]);
  assert.deepEqual(allFolds(C), [[0, 4], [2, 3]]);
});

test('lines are followed through changes', () => {
  const to = follow(['a', 'b', 'c', 'd'], ['a', 'x', 'b', 'c', 'd']);
  assert.deepEqual([0, 1, 3].map(to), [0, 2, 4]);
  assert.deepEqual([0, 1, 2].map(follow(['a', 'b', 'c'], ['a', 'B', 'c'])), [0, 1, 2]);
  assert.deepEqual([0, 1, 2].map(follow(['a', 'b', 'c'], ['a', 'c'])), [0, -1, 1]);
  assert.deepEqual([0, 1, 2].map(follow(['a', 'b', 'c'], ['b', 'a', 'c'])), [1, 0, 2]);
});

test('a folded block is one row; the cursor steps over it', () => {
  const d = doc(PY);
  [d.cy, d.cx] = [7, 3];
  assert.equal(d.toggleFold(), null);
  assert.equal(d.cy, 6, 'the cursor is on the line that hides it');
  d.unfoldAll();
  d.toggleFold(2);
  const { rows } = drawn(d);
  assert.match(rows[2], /3 \+ class A: {2}\.\.\. 5 lines/);
  assert.match(rows[3], /9 \|/);
  assert.match(rows[5], /~/);
  [d.cy, d.cx] = [2, 0];
  d.handleKey(k('down'), 10);
  assert.equal(d.cy, 8);
  d.handleKey(k('up'), 10);
  d.handleKey(k('end'), 10);
  d.handleKey(k('right'), 10);
  assert.deepEqual([d.cy, d.cx], [8, 0]);
  d.handleKey(k('left'), 10);
  assert.deepEqual([d.cy, d.cx], [2, 8]);
  assert.equal(drawn(d).c.y, 2);
});

test('going into a fold opens it; edits elsewhere keep it', () => {
  const d = doc(PY);
  d.toggleFold(3);
  d.cy = 0;
  d.setX(0);
  d.handleKey(k('enter'), 10);
  drawn(d);
  assert.deepEqual([...d.folds], [4]);
  d.handleKey(k('z', { ctrl: true }), 10);
  drawn(d);
  assert.deepEqual([...d.folds], [3]);
  d.gotoLine(5);
  drawn(d);
  assert.equal(d.folds.size, 0);
});

test('typing on a folded line keeps it; moving takes the block along', () => {
  const d = doc(PY);
  d.toggleFold(3);
  d.cy = 3;
  d.setX(7);
  d.handleKey(k('x'), 10);
  drawn(d);
  assert.deepEqual([...d.folds], [3]);
  d.moveLines(-1);
  assert.deepEqual(d.lines.slice(2, 5), ['    defx f(self):', '        return 1', 'class A:']);
  drawn(d);
  assert.deepEqual([...d.folds], [2]);
});

test('fold all, and none; a file without folds is as before', () => {
  const d = doc(PY);
  d.cy = 9;
  assert.equal(d.foldAll(), null);
  assert.equal(d.rowCount, 5);
  assert.equal(d.cy, 9);
  d.toggleFold(2);
  assert.deepEqual([d.hidden(3), d.hidden(4), d.hidden(6), d.hidden(7)], [false, true, false, true], 'the ones inside stay folded');
  d.unfoldAll();
  assert.equal(d.rowCount, 10);
  assert.equal(d.rowOf(7), 7);
  assert.equal(doc(['a', 'b']).foldAll(), 'nothing to fold here');
});

test('breakpoints move with their lines', () => {
  const d = doc(PY);
  d.breaks.add(4);
  d.sync();
  d.cy = 0;
  d.copyLines(1);
  d.sync();
  assert.deepEqual([...d.breaks], [5]);
});

test('a page of a long folded file scrolls to its end', () => {
  const lines = Array.from({ length: 300 }, (_, i) => (i % 3 ? `    line ${i}` : `def f${i}():`));
  const d = doc(lines);
  d.foldAll();
  assert.equal(d.rowCount, 100);
  for (let i = 0; i < 12; i++) d.handleKey(k('pagedown'), 10);
  assert.equal(d.cy, 297);
  const { c, rows } = drawn(d, 10);
  assert.ok(c.y >= 0 && c.y < 10);
  assert.match(rows[c.y], /298 \+ def f297/);
});
