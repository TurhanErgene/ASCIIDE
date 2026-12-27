import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ASCIIDE_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-symbols-cfg-')), 'config.json');
const { App } = await import('../src/app.js');
const { createInputParser } = await import('../src/input.js');
const { detectLang } = await import('../src/highlight.js');
const { fromServer, symbolsIn } = await import('../src/symbols.js');

const find = (file, text) => symbolsIn(text.split('\n'), detectLang(file)).map((s) => `${s.kind} ${s.inside ? `${s.inside}.` : ''}${s.name}:${s.line + 1}`);

test('JavaScript and TypeScript', () => {
  assert.deepEqual(find('a.ts', `import x from 'y';
export default async function main(a) {
  if (a) {
    run(a);
  }
  while (a) {
  }
}
export class App extends Base {
  static #n = 1;
  constructor({ cwd, input = f() }) {
  }
  async onKey(k: Key): Promise<void> {
  }
  get size() { return 1; }
  onClick = (e) => {
  };
}
/* function old() {
class Gone {
*/
// function no() {}
const add = (a, b) => a + b;
const LIMIT = 20;
export interface Shape { x: number }
type Id = string | number;
enum Color { Red }
  describe('x', function () {
  it('works', () => {
const s = 'src/**/*.js';
function last() {}`), [
    'fn main:2', 'class App:9', 'meth App.constructor:11', 'meth App.onKey:13', 'meth App.size:15', 'meth App.onClick:16',
    'fn add:23', 'const LIMIT:24', 'intf Shape:25', 'type Id:26', 'enum Color:27', 'const s:30', 'fn last:31']);
});

test('Python, with texts over several lines', () => {
  assert.deepEqual(find('a.py', `"""
def not_me():
"""
MAX_SIZE = 3
class Dog(Animal):
    """One line."""
    async def bark(self):
        """
        class Neither:
        """
def top(): pass
if x == 1: pass`), ['const MAX_SIZE:4', 'class Dog:5', 'meth Dog.bark:7', 'fn top:11']);
});

test('C, C++, Go, Rust, Java', () => {
  assert.deepEqual(find('a.cpp', `#define SIZE 3
struct Point { int x; };
struct Point p;
static int add(int a, int b) {
  return sum(a, b);
  if (a) {
  foo(a);
}
std::vector<int> *Shape::area(int x) const
{
int proto(int a);
int main(void)
{
int x = add(1, 2);`), ['macro SIZE:1', 'struct Point:2', 'fn add:4', 'fn area:9', 'fn main:12']);
  assert.deepEqual(find('a.go', 'type Server struct {\nfunc (s *Server) Start(p int) error {\nfunc main() {'), ['struct Server:1', 'fn Start:2', 'fn main:3']);
  assert.deepEqual(find('a.rs', 'pub struct Foo<T> {\nimpl<T> Show for Foo<T> {\n    pub async fn show(&self) -> i32 {\npub(crate) fn go() {}\nenum E {'), ['struct Foo:1', 'impl Foo:2', 'meth Foo.show:3', 'fn go:4', 'enum E:5']);
  assert.deepEqual(find('A.java', 'public final class A extends B {\n    public static void main(String[] args) {\n        System.out.println("x");\n        return foo(x);\n    @Override public int size() {'), ['class A:1', 'meth A.main:2', 'meth A.size:5']);
});

test('the other languages', () => {
  assert.deepEqual(find('a.v', 'module top #(parameter W = 8) (\nendmodule\nfunction automatic [7:0] inc(input a);\ntask go;'), ['mod top:1', 'fn inc:3', 'task go:4']);
  assert.deepEqual(find('a.sh', 'function one {\ntwo() {\necho "three()"'), ['fn one:1', 'fn two:2']);
  assert.deepEqual(find('Makefile', 'all: build\nCC := gcc\n\tgcc a.c'), ['rule all:1']);
  assert.deepEqual(find('a.rb', 'class Cat\n  def self.meow!\n  def ok?'), ['class Cat:1', 'meth Cat.meow!:2', 'meth Cat.ok?:3']);
  assert.deepEqual(find('a.lua', 'local function add(a)\nfunction M.sub(a)\nM.mul = function(a)'), ['fn add:1', 'fn sub:2', 'fn mul:3']);
  assert.deepEqual(find('a.ps1', 'function Get-It {'), ['fn Get-It:1']);
  assert.deepEqual(find('a.sql', 'CREATE TABLE IF NOT EXISTS public.users (\ncreate view v as'), ['table users:1', 'view v:2']);
  assert.deepEqual(find('a.md', '# Title\n```\n# not this\n```\n## Part two ##'), ['head Title:1', 'head Part two:5']);
  assert.deepEqual(find('a.txt', 'function x() {'), []);
});

test('the column is that of the name', () => {
  const col = (f, l) => symbolsIn([l], detectLang(f))[0].col;
  assert.equal(col('a.js', 'function n() {}'), 9);
  assert.equal(col('a.go', 'type T struct {'), 5);
  assert.equal(col('a.c', 'int main(int main2) {'), 4);
  assert.equal(col('a.js', '  async a(b) {'), 8);
  assert.equal(col('a.cpp', 'class classy {'), 6);
});

test('long and odd lines take no time', () => {
  const odd = ['a '.repeat(199), '('.repeat(399), 'a::'.repeat(130), 'x<'.repeat(199), `const a = (${'(a)'.repeat(120)}`, `  a(${'){'.repeat(150)}`, ' '.repeat(399), 'pub '.repeat(99)];
  const t0 = Date.now();
  for (const f of ['a.js', 'a.c', 'a.py', 'a.v', 'a.sql', 'a.lua']) symbolsIn(odd, detectLang(f));
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
});

const at = (line, character = 0) => ({ start: { line, character }, end: { line, character } });
test('a language server\'s answer, as a tree and as a list', () => {
  const tree = [{ name: 'Dog', kind: 5, range: at(0), selectionRange: at(0, 6), children: [
    { name: 'bark', kind: 6, range: at(1), selectionRange: at(1, 8), children: [{ name: 'local', kind: 13, range: at(2), selectionRange: at(2) }] }] }];
  assert.deepEqual(fromServer(tree), [{ name: 'Dog', kind: 'class', line: 0, col: 6, inside: '' }, { name: 'bark', kind: 'meth', line: 1, col: 8, inside: 'Dog' }]);
  assert.deepEqual(fromServer([{ name: 'f', kind: 12, containerName: 'm', location: { uri: 'file:///x', range: at(3, 2) } }]), [{ name: 'f', kind: 'fn', line: 3, col: 2, inside: 'm' }]);
  assert.deepEqual(fromServer(null), []);
});

function world(files) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-symbols-')));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
  const app = new App({ cwd: dir, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  app.lsps.set('js', null);
  app.lsps.set('py', null);
  const parse = createInputParser((k) => app.onKey(k));
  const press = (...s) => s.forEach((x) => parse.feed(x));
  const until = async (f, what) => {
    for (const t0 = Date.now(); !f(); ) {
      if (Date.now() - t0 > 20000) throw new Error(`waited for ${what}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return { dir, app, press, until, open: (n) => app.openPath(path.join(dir, n)), names: () => app.palette?.items.map((i) => i.name) };
}
const FILES = {
  'a.js': 'function first() {}\n\nclass Box {\n  open(x) {\n  }\n  close() {\n  }\n}\n',
  'b.py': 'def opener():\n    pass\n',
  'c.md': '# open me\n',
};

test('in the file: starts where the cursor is, Enter goes, Shift+F12 comes back', () => {
  const w = world(FILES);
  w.open('a.js');
  w.app.curDoc().gotoLine(5);
  w.press('\x1bj');
  assert.deepEqual(w.names(), ['first', 'Box', 'open', 'close']);
  assert.equal(w.app.palette.items[w.app.palette.sel].name, 'open');
  w.press('c', 'l', 'o', '\r');
  assert.equal(w.app.palette, null);
  assert.deepEqual([w.app.curDoc().cy, w.app.curDoc().cx], [5, 2]);
  w.press('\x1b[24;2~');
  assert.equal(w.app.curDoc().cy, 4);
});

test('Tab keeps the text and looks in the project, Box.open finds the method', async () => {
  const w = world(FILES);
  w.open('a.js');
  w.press('\x0b', 'j', 'o', 'p', 'e', 'n', '\t');
  await w.until(() => w.names()?.length === 2, 'both');
  assert.deepEqual(w.names(), ['open', 'opener'], 'the exact name first, no headings');
  w.press('\t');
  assert.deepEqual(w.names(), ['open']);
  w.press('\t');
  await w.until(() => w.names()?.length === 2, 'both again');
  w.press('\x1b[B', '\r');
  assert.equal(path.basename(w.app.curDoc().file), 'b.py');
  assert.deepEqual([w.app.curDoc().cy, w.app.curDoc().cx], [0, 4]);
  w.press('\x1bj', '\t', ...'box.o');
  await w.until(() => w.names()?.[0] === 'open', 'Box.open');
});

test('unsaved text counts, and so do files changed on disk', async () => {
  const w = world(FILES);
  const seen = async (n) => {
    w.press('\x1bj', '\t', ...n);
    await w.until(() => w.app.palette.empty === 'no match', 'all files');
    const r = w.names();
    w.press('\x1b');
    if (w.app.palette) w.app.palette = null;
    return r;
  };
  w.open('a.js');
  assert.deepEqual(await seen('fresh'), []);
  w.app.curDoc().setText('function fresh() {}\n');
  w.app.curDoc().dirty = true;
  assert.deepEqual(await seen('fresh'), ['fresh']);
  fs.writeFileSync(path.join(w.dir, 'b.py'), 'def fresh_too():\n    pass\n');
  assert.deepEqual(await seen('fresh'), ['fresh', 'fresh_too']);
});

test('without a file it goes to the project; a shell keeps Alt+J', async () => {
  const w = world(FILES);
  w.press('\x1bj');
  await w.until(() => w.names()?.length === 5, 'the project');
  w.app.palette = null;
  w.app.inShell = () => true;
  w.press('\x1bj');
  assert.equal(w.app.palette, null);
});

test('a server\'s list replaces the first one and keeps the mark', async () => {
  const w = world(FILES);
  w.open('a.js');
  let answer;
  w.app.lspFor = () => ({ symbols: () => new Promise((r) => (answer = r)) });
  w.app.curDoc().gotoLine(6);
  w.press('\x1bj');
  const one = (name, line) => ({ name, kind: 12, range: at(line), selectionRange: at(line, 2) });
  answer([one('extra', 0), one('open', 3), one('close', 5)]);
  await w.until(() => w.names().length === 3, 'the server');
  assert.equal(w.app.palette.items[w.app.palette.sel].name, 'close');
  w.app.palette = null;
  w.press('\x1bj');
  answer([]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(w.names().length, 4, 'an empty answer changes nothing');
});

test('the menu shows the key in use', () => {
  const w = world(FILES);
  const shown = () => w.app.commands().filter((c) => c.label.startsWith('Go to a function')).map((c) => c.keys);
  assert.deepEqual(shown(), ['Alt+J', 'Alt+J Tab']);
  w.app.applyConfig({ cfg: { ...w.app.cfg, keybindings: { 'alt+j': null, 'ctrl+k j': null, 'ctrl+k ctrl+j': null, 'alt+u': 'go.symbol' } } });
  assert.deepEqual(shown(), ['Alt+U', 'Alt+U Tab']);
});

test('a letter chosen in "keys" wins over Alt+J', () => {
  const w = world(FILES);
  w.app.applyConfig({ cfg: { ...w.app.cfg, keys: { ...w.app.cfg.keys, search: 'j' } } });
  w.press('\x1bj');
  assert.ok(w.app.searchOpen && !w.app.palette);
});
