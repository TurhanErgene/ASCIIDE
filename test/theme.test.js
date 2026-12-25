// Colour themes: choosing, overriding, saving, and whether they can be read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

delete process.env.NO_COLOR;
delete process.env.ASE_CONFIG;
process.env.COLORTERM = 'truecolor';
process.env.ASCIIDE_NO_LSP = '1';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciide-theme-'));
const file = path.join(dir, 'config.json');
process.env.ASCIIDE_CONFIG = file;

const { THEMES, THEME_NAMES } = await import('../src/themes.js');
const { COLOR_NAMES, T, contrast, hasTruecolor, hueOf, nearest256, nearestBack, paneColors, rgbOf, setColors, themeColors } = await import('../src/theme.js');
const { TEMPLATE, normalize, parseJsonc, setValue } = await import('../src/config.js');
const { detectLang, tokenize } = await import('../src/highlight.js');
const { Screen } = await import('../src/screen.js');
const { App } = await import('../src/app.js');
const { parseOne } = await import('../src/input.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const press = (app, s) => app.onKey(parseOne(s, true).key);
const DOWN = '\x1b[B';

function makeApp() {
  const app = new App({ cwd: root, input: {}, output: { write() {}, columns: 120, rows: 40 } });
  app.scr.resize(120, 40);
  app.requestRender = () => {};
  return app;
}

test('the settings choose a theme; an unknown name is reported and ignored', () => {
  assert.equal(normalize({}).cfg.theme, 'default');
  assert.deepEqual([normalize({ theme: 'Midnight' }).cfg.theme, normalize({ theme: 'midnight' }).warnings], ['midnight', []]);
  for (const bad of ['nope', 7, 'constructor']) {
    const { cfg, warnings } = normalize({ theme: bad });
    assert.equal(cfg.theme, 'default');
    assert.match(warnings[0], /unknown theme .* there is default, midnight/);
  }
  fs.writeFileSync(file, '{ "theme": "nope", "tabSize": 3 }');
  const app = makeApp();
  assert.match(app.note.text, /unknown theme "nope"/);
  assert.equal(app.theme, 'default');
  assert.equal(app.cfg.tabSize, 3, 'the other settings still count');
});

test('"colors" changes single colours on top of the theme', () => {
  setColors({ keyword: '#010203', accent: 9 }, 'midnight');
  assert.equal(T.hlKeyword, '38;2;1;2;3');
  assert.equal(T.diffHunk, '38;5;9');
  const plain = themeColors('midnight');
  assert.equal(themeColors('midnight', { accent: 9 }).string, plain.string);
  setColors({ background: 17 });
  assert.equal(T.base, '48;5;17', 'any theme can be given a background');
  setColors();
});

test('the default theme looks as it always did', () => {
  setColors();
  assert.equal(T.base, '');
  assert.equal(T.cursor, null);
  assert.equal(T.hlKeyword, '38;5;170');
  assert.equal(T.bar, '48;5;236;38;5;250');
  assert.equal(T.sel, '48;5;24;38;5;231');
  const { st } = tokenize('const a = new Foo(1) + MAX_X;', detectLang('a.js'), false);
  assert.equal(st[14], T.hlFunc, 'Foo( is a call');
  assert.equal(st[8], '', 'operators are plain');
  assert.equal(paneColors(3, null), '38;5;3', 'shell colours stay with the terminal');
  let out = '';
  const scr = new Screen((s) => (out += s));
  scr.resize(10, 2);
  scr.flush(null);
  assert.ok(out.includes('\x1b[0m\x1b[2J') && !out.includes('\x1b]12;') && !out.includes('\x1b]112'));
});

test('every theme sets every colour and reads well, in 24-bit and in 256 colours', () => {
  const on = (c, bg, min, names) => names.map((n) => [n, bg, min]);
  for (const name of THEME_NAMES) {
    assert.deepEqual(Object.keys(THEMES[name].colors).sort(), [...COLOR_NAMES].sort(), name);
    if (name === 'default') continue;
    const syntax = ['keyword', 'string', 'number', 'constant', 'function', 'tag', 'heading', 'type', 'namedConstant', 'operator', 'property'];
    for (const rich of [true, false]) {
      const c = themeColors(name, {}, rich);
      const hc = name === 'contrast';
      const rules = [
        ...on(c, 'background', 7, ['foreground', 'text']),
        ...on(c, 'background', hc ? 7 : 4.5, [...syntax, 'accent', 'key', 'folder', 'title', 'added', 'removed', 'warning']),
        ...on(c, 'background', hc ? 7 : 3.9, ['comment', 'dim']),
        ...on(c, 'background', hc ? 7 : 2.8, ['gutter']),
        ...on(c, 'bar', hc ? 7 : 4.5, ['barText', 'barDim', 'key', 'flash']),
        ...on(c, 'overlay', hc ? 7 : 4.5, ['overlayText', 'overlayDim', 'accent']),
        ['selectionText', 'selection', 7], ['foreground', 'selectionDim', 7], ['matchText', 'match', 6],
        ['inputText', 'input', 7], ['errorText', 'error', hc ? 7 : 5.5], ['tabText', 'tab', 7],
        ...['accent', 'explorer', 'editor', 'terminal', 'chord'].map((bg) => ['onAccent', bg, hc ? 7 : 4.5]),
      ];
      const bad = rules.filter(([f, b, min]) => contrast(c[f], c[b]) < min).map(([f, b, min]) => `${f} on ${b}: ${contrast(c[f], c[b]).toFixed(2)} < ${min}`);
      assert.deepEqual(bad, [], `${name}, ${rich ? '24-bit' : '256 colours'}`);
      for (const n of ['bar', 'selection', 'selectionDim', 'overlay', 'match']) assert.notEqual(c[n], c.background, `${name} ${n} shows (${rich})`);
      if (!rich) for (const [k, v] of Object.entries(c)) assert.ok(Number.isInteger(v) && v >= 16, `${name} ${k}`);
    }
  }
});

test('terminals without 24-bit colour get palette colours only', () => {
  assert.equal(nearest256('#ffffff'), 231);
  assert.equal(nearest256('#5f87af'), 67);
  assert.equal(nearest256(75), 75);
  for (const name of THEME_NAMES) {
    setColors({}, name, false);
    assert.ok(!/[34]8;2;/.test(JSON.stringify(T) + paneColors(11, null) + paneColors(null, 4)), name);
  }
  setColors();
  assert.equal(hasTruecolor({ COLORTERM: 'truecolor' }, 'linux'), true);
  assert.equal(hasTruecolor({ TERM: 'xterm-256color' }, 'linux'), false);
  assert.equal(hasTruecolor({ TERM: 'xterm-kitty' }, 'linux'), true);
  assert.equal(hasTruecolor({}, 'win32'), true);
  assert.equal(hasTruecolor({ COLORTERM: '256' }, 'win32'), false);
});

test('a theme paints every cell, the cursor and the bottom-right corner', () => {
  let out = '';
  const scr = new Screen((s) => (out += s));
  scr.resize(6, 2);
  scr.setLook('48;5;231;38;5;16', '#112233');
  scr.text(0, 0, 'ab', '1');
  scr.flush(null);
  assert.ok(out.includes('\x1b]12;#112233\x07\x1b[0;48;5;231;38;5;16m\x1b[2J'));
  assert.ok(out.includes('\x1b[0;48;5;231;38;5;16;1mab'));
  assert.ok(out.includes('\x1b[2;6H\x1b[0;48;5;231;38;5;16m\x1b[K'), 'the corner is erased, not written');
  out = '';
  scr.flush(null);
  assert.ok(!out.includes('\x1b[K'), 'and only once');
  scr.setLook('', null);
  scr.flush(null);
  assert.ok(out.includes('\x1b]112\x07\x1b[0m\x1b[2J'), 'back to the terminal\'s own colours');
  assert.equal(scr.resetCursor(), '');
});

test('shell colours stay readable on a light theme', () => {
  setColors({}, 'daylight');
  const back = themeColors('daylight').background;
  const fgOf = (s) => '#' + /38;2;(\d+);(\d+);(\d+)/.exec(s).slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  for (const c of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 229, 250, '#ffffaa']) {
    const s = paneColors(c, null);
    if (s.includes('38;2')) assert.ok(contrast(fgOf(s), back) >= 4.4, `${c}: ${s}`);
    else assert.ok(contrast(c, back) >= 4.5, `${c}: ${s}`);
  }
  assert.equal(paneColors('#ffffaa', '#ffff00'), '38;2;255;255;170;48;2;255;255;0', 'a program choosing both keeps them');
  assert.equal(paneColors(null, null), '');
  setColors();
});

test('finer syntax colours: types, operators, named constants, properties', () => {
  setColors({}, 'midnight');
  const at = (f, line, s) => tokenize(line, detectLang(f), false).st[line.indexOf(s)];
  assert.equal(at('a.js', 'const x = new Map();', 'Map'), T.hlType);
  assert.equal(at('a.ts', 'let n: number = 1;', 'number'), T.hlType);
  assert.equal(at('a.js', 'number = 1;', 'number'), '', 'a variable called number');
  assert.equal(at('a.js', 'x => y', '=>'), T.hlOperator);
  assert.equal(at('a.js', 'f(MAX_SIZE)', 'MAX_SIZE'), T.hlNamed);
  assert.equal(at('a.c', 'unsigned long n = 0;', 'long'), T.hlType);
  assert.equal(at('a.c', 'return n;', 'return'), T.hlKeyword);
  assert.equal(at('a.py', 'def f(x: int) -> str:', 'int'), T.hlType);
  assert.equal(at('a.py', 'x = None', 'None'), T.hlConst);
  assert.equal(at('a.v', 'output reg [7:0] q;', 'reg'), T.hlType);
  assert.equal(at('a.json', '{ "name": "value" }', '"name"'), T.hlProperty);
  assert.equal(at('a.json', '{ "name": "value" }', '"value"'), T.hlString);
  assert.equal(at('a.yaml', '  - port: 8080', 'port'), T.hlProperty);
  assert.equal(at('a.yaml', '  - port: 8080', '8080'), T.hlNumber);
  assert.equal(at('a.css', '  color: red;', 'color'), T.hlProperty);
  assert.equal(at('a.css', 'a:hover {', 'a'), '');
  assert.equal(at('a.html', '<ul id="x">', 'id'), T.hlProperty);
  setColors();
});

test('one setting can be changed without touching the rest of the file', () => {
  const same = (text, key, value, want) => {
    const out = setValue(text, key, value);
    assert.equal(out, want);
    assert.equal(parseJsonc(out)[key], value);
  };
  same('{\n  // "theme": "old"\n  "theme": "dusk", // mine\n}\n', 'theme', 'paper', '{\n  // "theme": "old"\n  "theme": "paper", // mine\n}\n');
  same('{"a": {"theme": 1}, "b": "theme", "theme" : null }', 'theme', 'x', '{"a": {"theme": 1}, "b": "theme", "theme" : "x" }');
  same('// top\r\n{ // first\r\n  "tabSize": 2,\r\n}\r\n', 'theme', 'x', '// top\r\n{ // first\r\n  "theme": "x",\r\n  "tabSize": 2,\r\n}\r\n');
  same('{}', 'theme', 'x', '{\n  "theme": "x"\n}');
  same('{ "tabSize": 2 }', 'theme', 'x', '{\n  "theme": "x",\n "tabSize": 2 }');
  same('', 'theme', 'x', '{\n  "theme": "x"\n}\n');
  same('// nothing yet', 'theme', 'x', '// nothing yet\n{\n  "theme": "x"\n}\n');
  same(TEMPLATE, 'theme', 'ember', TEMPLATE.replace('"theme": "default"', '"theme": "ember"'));
  assert.throws(() => setValue('{\n  oops\n}', 'theme', 'x'), /line 2/);
  assert.throws(() => setValue('[1]', 'theme', 'x'));
});

test('theme picker: live preview, Esc goes back, Enter saves and keeps comments', () => {
  const text = '{\n  // my notes\n  "theme": "midnight",\n  "colors": { "keyword": 9 } // red\n}\n';
  fs.writeFileSync(file, text);
  const app = makeApp();
  const base = T.base;
  app.chooseTheme();
  assert.equal(app.palette.items[app.palette.sel].name, 'midnight', 'starts on the current one');
  press(app, DOWN);
  assert.equal(app.theme, 'ember');
  assert.notEqual(T.base, base);
  assert.equal(app.scr.base, T.base);
  assert.equal(T.hlKeyword, '38;5;9', 'own colours stay on top');
  press(app, '\x1b');
  assert.equal(app.palette, null);
  assert.equal(app.theme, 'midnight');
  assert.equal(app.scr.base, base);
  assert.equal(fs.readFileSync(file, 'utf8'), text, 'nothing written');

  app.chooseTheme();
  for (const c of 'paper') press(app, c);
  assert.equal(app.theme, 'paper', 'typing previews the match');
  for (const c of 'zzz') press(app, c);
  press(app, '\r');
  assert.equal(app.theme, 'midnight', 'Enter on "no match" goes back too');

  // with the settings open and unsaved edits in them
  app.openSettings();
  const d = app.curDoc();
  d.cy = 1;
  d.insertText('  // unsaved\n');
  app.chooseTheme();
  for (const c of 'paper') press(app, c);
  press(app, '\r');
  assert.equal(fs.readFileSync(file, 'utf8'), text.replace('midnight', 'paper'));
  assert.ok(d.dirty && d.lines.includes('  // unsaved') && d.lines.includes('  "theme": "paper",'));
  assert.match(app.note.text, /theme paper - saved/);
  assert.equal(makeApp().theme, 'paper', 'still there next time');

  // a broken file is left alone
  fs.writeFileSync(file, '{ oops');
  app.saveTheme('dusk');
  assert.match(app.note.text, /not saved/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ oops');
  setColors();
});

test('NO_COLOR: no theme adds colour', () => {
  const code = `import('./src/theme.js').then(({ T, setColors, paneColors }) => {
    for (const n of ['default', 'daylight', 'contrast']) { setColors({}, n); console.log(JSON.stringify(T) + T.cursor); }
  })`;
  const r = spawnSync(process.execPath, ['-e', code], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/[34]8;[25];/.test(r.stdout) && r.stdout.includes('"base":""') && !r.stdout.includes('#'));
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// How different two colours look, in OKLab; about 2 is just noticeable.
function distance(a, b) {
  const lab = (v) => {
    const [r, g, b] = rgbOf(v).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(...x.map((v, i) => v - y[i])) * 100;
}

test('ember, dusk, arcade and phosphor keep the kinds of words clearly apart', () => {
  const kinds = ['foreground', 'keyword', 'string', 'comment', 'number', 'function', 'type', 'namedConstant', 'operator', 'property'];
  for (const name of ['ember', 'dusk', 'arcade', 'phosphor']) {
    for (const rich of [true, false]) {
      const c = themeColors(name, {}, rich);
      for (const [i, a] of kinds.entries()) {
        for (const b of kinds.slice(i + 1)) {
          const d = distance(c[a], c[b]);
          assert.ok(d >= (rich ? 9 : 7), `${name} (${rich ? '24-bit' : '256 colours'}): ${a} and ${b} look alike, ${d.toFixed(1)}`);
        }
      }
    }
  }
});

test('without 24-bit colour, exact colours of programs are rounded too', () => {
  try {
    for (const theme of Object.keys(THEMES)) {
      setColors({}, theme, false);
      for (const [fg, bg] of [['#2a2e29', null], [null, '#224422'], ['#ffffaa', '#334455'], ['#2a2e29', 4]]) assert.doesNotMatch(paneColors(fg, bg), /[34]8;2;/, theme);
      setColors({}, theme, true);
      assert.match(paneColors('#ffffaa', '#334455'), /38;2;255;255;170;48;2;51;68;85/, theme);
    }
  } finally {
    setColors();
  }
});

test('rounded backgrounds keep their hue: a diff stays green and red', () => {
  for (const v of ['#225c2b', '#47584a', '#022800', '#7a2936', '#69484d', '#3d0100', '#264f78']) {
    const c = rgbOf(nearestBack(v));
    const off = Math.abs(((hueOf(c) - hueOf(rgbOf(v)) + 540) % 360) - 180);
    assert.ok(Math.max(...c) > Math.min(...c) && off <= 25, `${v} -> ${c}`);
  }
  for (const v of ['#373737', '#1e2021', '#000000']) assert.equal(nearestBack(v), nearest256(v), 'greys stay grey');
});
