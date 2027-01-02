import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc, editorPrefs } from '../src/editor.js';
import { detectLang } from '../src/highlight.js';
import { parseOne } from '../src/input.js';

const BACK = '\x7f';
function world(file, text = '') {
  const d = new Doc({ title: file, text });
  d.file = file;
  d.lang = detectLang(file);
  d.gotoLine(d.lines.length, 999);
  const press = (...s) => s.forEach((x) => (x.startsWith('\x1b') ? [x] : [...x]).forEach((c) => d.handleKey(parseOne(c, true).key, 20)));
  return { d, press, text: () => d.lines.join('\n') };
}
const typed = (file, text, ...s) => {
  const w = world(file, text);
  w.press(...s);
  return w.text();
};

test('a bracket brings its closing one; typing that steps over it', () => {
  assert.equal(typed('a.js', '', 'f('), 'f()');
  assert.equal(typed('a.js', '', 'f([{a:1}], "x")'), 'f([{a:1}], "x")');
  assert.equal(typed('a.js', '', 'f(a))'), 'f(a))', 'only ours is stepped over');
  assert.equal(typed('a.txt', '', 'so (see "x") don\'t'), 'so (see "x") don\'t');
});

test('not before a word, and a closing one that was there is not stepped over', () => {
  const w = world('a.js', 'word');
  w.press('\x1b[H', '(');
  assert.equal(w.text(), '(word');
  const v = world('a.js', 'f()');
  v.press('\x1b[D', ')');
  assert.equal(v.text(), 'f())');
});

test('Backspace between the two takes both, later only one', () => {
  assert.equal(typed('a.js', '', '(', BACK), '');
  assert.equal(typed('a.js', '', '"', BACK), '');
  assert.equal(typed('a.js', '', '(a', BACK, BACK), '');
  assert.equal(typed('a.js', '()', '\x1b[D', BACK), ')');
});

test('Enter between brackets opens an indented line', () => {
  assert.equal(typed('a.js', '', 'if (x) {', '\r', 'go();'), 'if (x) {\n    go();\n}');
  assert.equal(typed('a.js', '  a', ' [', '\r'), '  a [\n      \n  ]');
  assert.equal(typed('a.js', '', '"', '\r'), '"\n"');
});

test('quotes: texts, apostrophes, triple quotes, languages that use them otherwise', () => {
  assert.equal(typed('a.py', '', "x = 'a'"), "x = 'a'");
  assert.equal(typed('a.py', '', "# don't"), "# don't");
  assert.equal(typed('a.py', '', 'f"{a}"'), 'f"{a}"');
  assert.equal(typed('a.py', '', 'f"'), 'f""');
  assert.equal(typed('a.py', '', '"""'), '"""');
  assert.equal(typed('a.py', 'x = "ab', '"'), 'x = "ab"', 'the end of a text');
  assert.equal(typed('a.js', '', '"it\'s"'), '"it\'s"');
  assert.equal(typed('a.js', '', '"\\""'), '"\\""');
  assert.equal(typed('a.v', '', " '"), " '");
  assert.equal(typed('a.rs', '', "&'a"), "&'a");
});

test('one undo step; several cursors; off in the settings', () => {
  assert.equal(typed('a.js', '', '(', '\x1a'), '');
  const w = world('a.js', 'a a');
  w.d.selectNextMatch();
  w.d.selectNextMatch();
  w.press('f(1)');
  assert.equal(w.text(), 'f(1) f(1)');
  w.press('{', '\r');
  assert.equal(w.text(), 'f(1){\n    \n} f(1){\n    \n}');
  editorPrefs.closeBrackets = false;
  assert.equal(typed('a.js', '', 'f({'), 'f({');
  editorPrefs.closeBrackets = true;
});

test('a selection is replaced as before, and pasted text is left alone', () => {
  const w = world('a.js', 'abc');
  w.press('\x1b[1;2D', '(');
  assert.equal(w.text(), 'ab(');
  assert.equal(typed('a.js', '', '\x1b[200~f(\x1b[201~'), 'f(');
});
