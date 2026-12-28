// `acd keys`: asks for every key Asciide uses, one at a time, and reports which
// ones reach it unchanged, which arrive as something else, and which never
// arrive (taken by the terminal app, or not sent at all). Run it in a new
// terminal app before relying on Asciide there.
import { createInputParser, keyLabel, isOptionSign, optionSetting } from './input.js';
import { asAlt, macNames, onMac, optionSigns, readLayout } from './mackeys.js';
import { loadConfig } from './config.js';
import { ENTER_SCREEN, LEAVE_SCREEN } from './session.js';

const is = (name, { ctrl = false, alt = false, shift = false } = {}) => (k) =>
  k.name === name && !!k.ctrl === ctrl && !!k.alt === alt && !!k.shift === shift;

// [label, test, what Asciide uses it for, risky]
// Risky keys commonly close a tab or the whole app; they come last.
const ctrlShift = (l, use) => [`Ctrl+Shift+${l.toUpperCase()}`, is(l, { ctrl: true, shift: true }), use];
export const STEPS = [
  ['Alt+T', is('t', { alt: true }), 'terminals (then 1-9, n, s ...)'],
  ['Alt+W', is('w', { alt: true }), 'editor windows (then 1-9, x, s ...)'],
  ['Alt+E', is('e', { alt: true }), 'explorer'],
  ['Alt+O', is('o', { alt: true }), 'open a file by name'],
  ['Alt+F', is('f', { alt: true }), 'search in all files'],
  ['Alt+G', is('g', { alt: true }), 'git panel'],
  ['Alt+P', is('p', { alt: true }), 'command palette'],
  ['Alt+D', is('d', { alt: true }), 'detach'],
  ['Alt+Q', is('q', { alt: true }), 'quit'],
  ctrlShift('t', 'terminals'),
  ctrlShift('e', 'explorer'),
  ctrlShift('o', 'open a file by name'),
  ctrlShift('f', 'search in all files'),
  ctrlShift('g', 'git panel'),
  ctrlShift('p', 'command palette'),
  ['Ctrl+S', is('s', { ctrl: true }), 'save'],
  ['Ctrl+F', is('f', { ctrl: true }), 'find in file'],
  ['Ctrl+G', is('g', { ctrl: true }), 'go to line'],
  ['Ctrl+Z', is('z', { ctrl: true }), 'undo'],
  ['Ctrl+Y', is('y', { ctrl: true }), 'redo'],
  ['Ctrl+A', is('a', { ctrl: true }), 'select all'],
  ['Ctrl+C', is('c', { ctrl: true }), 'copy / stop a program'],
  ['Ctrl+X', is('x', { ctrl: true }), 'cut'],
  ['Ctrl+V', is('v', { ctrl: true }), 'paste Asciide\'s clipboard'],
  ['Ctrl+R', is('r', { ctrl: true }), 'regex in search / shell history'],
  ['Ctrl+Backspace', is('backspace', { ctrl: true }), 'delete a word'],
  ['Ctrl+Delete', is('delete', { ctrl: true }), 'delete the next word'],
  ['Ctrl+Shift+Up', is('up', { ctrl: true, shift: true }), 'select 5 lines up'],
  ['Shift+Right', is('right', { shift: true }), 'select'],
  ['Shift+Down', is('down', { shift: true }), 'select lines'],
  ['Ctrl+Shift+Down', is('down', { ctrl: true, shift: true }), 'select 5 lines'],
  ['Shift+Alt+F', is('f', { alt: true, shift: true }), 'format the file'],
  ['Ctrl+Left', is('left', { ctrl: true }), 'word left'],
  ['Ctrl+Shift+Right', is('right', { ctrl: true, shift: true }), 'select a word'],
  ['Ctrl+Home', is('home', { ctrl: true }), 'top of file'],
  ['Home', is('home'), 'start of line'],
  ['End', is('end'), 'end of line'],
  ['PageUp', is('pageup'), 'page up'],
  ['PageDown', is('pagedown'), 'page down'],
  ['Shift+PageUp', is('pageup', { shift: true }), 'scroll a terminal back'],
  ['Ctrl+PageDown', is('pagedown', { ctrl: true }), 'next window or terminal'],
  ['Alt+PageDown', is('pagedown', { alt: true }), 'go 20 lines down'],
  ['Tab', is('tab'), 'indent / complete'],
  ['Shift+Tab', is('tab', { shift: true }), 'outdent'],
  ['Delete', is('delete'), 'delete'],
  ['F2', is('f2'), 'rename in explorer'],
  ['F3', is('f3'), 'next match'],
  ['F4', is('f4'), 'next search result'],
  ['Shift+F4', is('f4', { shift: true }), 'previous search result'],
  ['F5', is('f5'), 'run'],
  ['Shift+F5', is('f5', { shift: true }), 'stop'],
  ['Ctrl+F5', is('f5', { ctrl: true }), 'choose what to run'],
  ['Escape', is('escape'), 'close / cancel'],
  ['Ctrl+T', is('t', { ctrl: true }), 'terminals, when Ctrl+Shift+T does not get through'],
  ['Ctrl+E', is('e', { ctrl: true }), 'explorer, same'],
  ['Ctrl+P', is('p', { ctrl: true }), 'palette, same'],
  ['Ctrl+Shift+W', is('w', { ctrl: true, shift: true }), 'editor windows', true],
  ['Ctrl+W', is('w', { ctrl: true }), 'editor windows, when Ctrl+Shift+W does not get through', true],
  ['Ctrl+Shift+Q', is('q', { ctrl: true, shift: true }), 'quit', true],
  ['Ctrl+Q', is('q', { ctrl: true }), 'quit, same', true],
];

function describe(k) {
  if (k.name === 'paste') return `a paste (${JSON.stringify((k.text || '').slice(0, 20))})`;
  return keyLabel(k);
}

// Pure core, so it can be tested without a terminal.
export class KeyTest {
  constructor(steps = STEPS, { mac = false } = {}) {
    this.steps = steps;
    this.names = mac ? macNames : (s) => s;
    this.i = 0;
    this.results = []; // { label, use, status: 'ok' | 'other' | 'none', got }
    this.last = '';
    this.wrong = null; // { got, sign }: another key than the one asked for came
  }

  get done() {
    return this.i >= this.steps.length;
  }

  // Returns true when the test is over.
  onKey(k) {
    if (k.response || this.done) return this.done;
    const [label, test, use] = this.steps[this.i];
    this.last = `${describe(k)}  ${JSON.stringify(k.raw || '')}`;
    // The legacy control byte for Ctrl+Shift+X is the same as for Ctrl+X.
    const legacyMatch = k.legacy && k.ctrl && test({ ...k, shift: true });
    if (test(k)) this.results.push({ label, use, status: 'ok', got: describe(k) });
    else if (legacyMatch) this.results.push({ label, use, status: 'legacy', got: describe(k) });
    else if (k.name === 'enter' && !k.ctrl && !k.alt && !k.shift) this.results.push(this.wrong ? { label, use, status: 'other', got: this.wrong.got } : { label, use, status: 'none' });
    else if (k.name === 'q' && !k.ctrl && !k.alt) return (this.i = this.steps.length), true;
    else {
      // A slip of the finger or a changed key: only the person knows, so stay.
      this.wrong = { got: describe(k), sign: isOptionSign(k.ch) && !k.ctrl && !k.alt && label.includes('Alt+') };
      return false;
    }
    this.wrong = null;
    this.i++;
    return this.done;
  }

  report() {
    const by = (s) => this.results.filter((r) => r.status === s);
    const ok = by('ok');
    const legacy = by('legacy');
    const other = by('other');
    const none = by('none');
    const lines = [`Asciide key test: ${this.results.length} of ${this.steps.length} keys tried`, ''];
    lines.push(`Reach Asciide (${ok.length}): ${ok.map((r) => r.label).join('  ') || '-'}`);
    if (legacy.length) lines.push('', `Arrive without Shift (${legacy.length}), so Asciide sees Ctrl+letter:`, ...legacy.map((r) => `  ${r.label} -> ${r.got}`));
    if (other.length) lines.push('', `Arrive as a different key (${other.length}):`, ...other.map((r) => `  ${r.label} -> ${r.got}   (${r.use})`));
    if (none.length) lines.push('', `Never arrive (${none.length}), taken by the terminal app or not sent:`, ...none.map((r) => `  ${r.label}   (${r.use})`));
    return this.names(lines.join('\n')) + '\n';
  }

  render(cols, rows) {
    const out = [];
    const w = Math.max(40, Math.min(cols, 100));
    out.push(` Asciide key test${`step ${Math.min(this.i + 1, this.steps.length)} of ${this.steps.length}`.padStart(w - 18)}`);
    out.push('');
    if (!this.done) {
      const [label, , use, risky] = this.steps[this.i];
      out.push(`   Press:  ${label}`);
      out.push(`           (${use})`);
      out.push('');
      if (this.wrong?.sign) {
        out.push(`   Option typed ${this.wrong.got}: your terminal does not send Option as Alt. To switch that on:`);
        out.push(`   ${optionSetting()}`);
        out.push(`   Or leave it: Ctrl+K, then the letter, does the same in Asciide. Enter goes on.`);
      } else if (this.wrong) {
        out.push(`   That arrived as ${this.wrong.got}, not ${label}. Pressed another key? Try again.`);
        out.push(`   If you did press ${label}, press Enter: your terminal changes it.`);
      } else if (risky) out.push('   Careful: in many terminal apps this key closes a tab or the app. Enter skips it.');
      else out.push('   Nothing happens? Press Enter to mark it as not arriving.');
      out.push('   If your terminal app reacts itself (a tab opens or closes, a menu shows),');
      out.push('   come back here and press Enter.            q stops the test early.');
    }
    out.push('');
    out.push(` ${'-'.repeat(w - 2)}`);
    out.push(' [ok] works   [~~] arrives as another key   [--] never arrives');
    const mark = { ok: '[ok]', legacy: '[~~]', other: '[~~]', none: '[--]' };
    const cells = this.results.map((r) => `${mark[r.status]} ${r.label}`);
    const cw = 22;
    const per = Math.max(1, Math.floor((w - 1) / cw));
    const room = Math.max(0, rows - out.length - 3);
    const cellRows = [];
    for (let i = 0; i < cells.length; i += per) cellRows.push(' ' + cells.slice(i, i + per).map((c) => c.padEnd(cw)).join(''));
    out.push(...cellRows.slice(Math.max(0, cellRows.length - room)));
    while (out.length < rows - 1) out.push('');
    out.length = rows - 1;
    out.push(` last key: ${this.last}`);
    return out.map((l) => this.names(l).slice(0, cols)).join('\r\n');
  }
}

export function runKeyTest({ input = process.stdin, output = process.stdout } = {}) {
  const t = new KeyTest(STEPS, { mac: onMac() });
  const draw = () => output.write('\x1b[H\x1b[2J' + t.render(output.columns || 80, output.rows || 24));
  const finish = () => {
    parser.destroy();
    input.setRawMode?.(false);
    input.pause();
    output.write(LEAVE_SCREEN + t.report());
    process.exit(0);
  };
  // Signs that Option types count as Alt, as they do in Asciide.
  let signs = null;
  const want = loadConfig().cfg?.optionKeys;
  if (onMac() && want !== false) readLayout().then((l) => l && (signs = optionSigns(l, want === true)));
  const parser = createInputParser((k) => {
    if (t.onKey(asAlt(signs, k) || k)) return finish();
    draw();
  });
  input.setRawMode?.(true);
  input.setEncoding('utf8');
  input.on('data', (d) => parser.feed(d));
  output.on('resize', draw);
  output.write(ENTER_SCREEN);
  draw();
}
