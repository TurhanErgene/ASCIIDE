import { execFile } from 'node:child_process';

// Option on a Mac. Most terminals send the sign it types (Option+E is é on a
// Swedish keyboard, † is Option+T) and not Alt+E. Which sign belongs to which
// letter depends on the keyboard layout, so macOS is asked for it once.

// Is the keyboard a Mac's, with the terminal on this same machine?
export const onMac = (platform = process.platform, e = process.env) => platform === 'darwin' && !e.SSH_CONNECTION && !e.SSH_TTY;

// The same, as the name of the terminal app; false when it is no Mac's.
export const macTerminal = (platform, e = process.env) => onMac(platform, e) && (e.TERM_PROGRAM || 'unknown');

// Prints { id, keys: [[plain, shift, option, shift+option], ...] } for the
// layout in use. A dead key (one that waits for the next letter) is ''.
const SCRIPT = `
ObjC.import('Carbon');
ObjC.import('Foundation');
function run() {
  ObjC.bindFunction('TISCopyCurrentKeyboardLayoutInputSource', ['id', []]);
  ObjC.bindFunction('TISGetInputSourceProperty', ['id', ['id', 'id']]);
  ObjC.bindFunction('UCKeyTranslate', ['int', ['void *', 'unsigned short', 'unsigned short', 'unsigned int', 'unsigned int', 'unsigned int', 'void *', 'unsigned long', 'void *', 'void *']]);
  const src = $.TISCopyCurrentKeyboardLayoutInputSource();
  const data = $.TISGetInputSourceProperty(src, $('TISPropertyUnicodeKeyLayoutData'));
  const id = $.TISGetInputSourceProperty(src, $('TISPropertyInputSourceID')).js;
  const keys = [];
  for (let code = 0; code < 51; code++) {
    keys.push([0, 2, 8, 10].map((mod) => {
      const dead = $.NSMutableData.dataWithLength(4);
      const len = $.NSMutableData.dataWithLength(8);
      const buf = $.NSMutableData.dataWithLength(16);
      $.UCKeyTranslate(data.bytes, code, 0, mod, 40, 0, dead.mutableBytes, 4, len.mutableBytes, buf.mutableBytes);
      return $.NSString.alloc.initWithDataEncoding(buf, $.NSUTF16LittleEndianStringEncoding).js.replace(/\\0+$/, '');
    }));
  }
  return JSON.stringify({ id, keys });
}`;

// Languages that need Option for letters of everyday words (ó, ę, œ ...).
const NEEDS_LETTERS = /Polish|French|Canadian|Belgian|Swiss|Portuguese|Hungarian|Czech|Slovak|Romanian|Croatian|Slovenian|Lithuanian|Latvian|Estonian|Icelandic|Turkish|Vietnamese/i;

// Map of sign -> { name, shift } from what SCRIPT printed. Signs that a key
// types without Option are left out, and so are letters where they are needed
// for writing, unless `all`.
export function optionSigns({ id = '', keys = [] }, all = false) {
  const direct = new Set(keys.flatMap(([a, b]) => [a, b]));
  const keep = !all && NEEDS_LETTERS.test(id);
  const map = new Map();
  for (const [plain, , option, shifted] of keys) {
    if (!/^[a-z]$/.test(plain)) continue;
    for (const [sign, shift] of [[option, false], [shifted, true]]) {
      if (!/^[^\x00-\x7f]$/u.test(sign || '') || direct.has(sign) || map.has(sign)) continue;
      if (keep && /\p{L}/u.test(sign)) continue;
      map.set(sign, { name: plain, shift });
    }
  }
  return map;
}

// Resolves to the layout, or null when macOS does not tell.
export function readLayout() {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT], { timeout: 10000 }, (err, out) => {
      try {
        resolve(err ? null : JSON.parse(out));
      } catch {
        resolve(null);
      }
    });
  });
}

// The Alt key that Option meant with a typed sign, or null.
export function asAlt(map, k) {
  const m = !k.ctrl && !k.alt && k.ch && map?.get(k.ch);
  return m ? { name: m.name, ctrl: false, alt: true, shift: m.shift, raw: k.raw } : null;
}

// Terminal, VS Code and Ghostty send Option+Left / Right as ESC b / ESC f, the
// word keys of a shell, which are also Alt+B and Alt+F. The others say arrow.
export const arrowsAreEsc = (app) => /^(Apple_Terminal|vscode|ghostty)$/.test(app);
export function asArrow(k) {
  const name = { '\x1bb': 'left', '\x1bf': 'right' }[k.raw];
  return name ? { name, ctrl: false, alt: true, shift: false, raw: k.raw } : null;
}

// Cmd+Left / Right: the start / end of the line. Some terminals say Cmd (8 in the
// modifiers), others send what a shell knows, Ctrl+A / Ctrl+E. That can only be
// told from these keys themselves where the terminal reports keys exactly
// (`exact`): a pressed Ctrl+A comes as CSI 97 ; 5 u there.
export function asLineKey(k, exact) {
  const [, mod, dir] = /^\x1b\[1;(\d+)(?::\d+)?([CD])$/.exec(k.raw) || [];
  const m = mod - 1;
  const left = dir ? dir === 'D' : k.raw === '\x01';
  if (dir ? !(m & 8) || m & 6 : !exact || !/^[\x01\x05]$/.test(k.raw)) return null;
  return { name: left ? 'home' : 'end', ctrl: false, alt: false, shift: !!(m & 1), raw: left ? '\x01' : '\x05' };
}

// Key names as a MacBook has them, which has no page keys: "Ctrl+PgUp" ->
// "fn+Ctrl+Up". Alt stays Alt: many a Mac has that on its option key too. Pairs such as "PgUp/PgDn" and
// "Shift+PgUp / Shift+PgDn" become "fn+Up/Down" and "fn+Shift+Up/Down".
const PAGES = /((?:(?:Ctrl|Alt|Option|Shift)\+)*)P(?:g|age)(Up|Down|Dn)(?:(\s*\/\s*)(?:(?:Ctrl|Alt|Option|Shift)\+)*(?:P(?:g|age))?(Up|Down|Dn)\b)?/g;
const page = (s) => (s === 'Up' ? s : 'Down');
export const macNames = (text) =>
  text.replace(PAGES, (_, mods, a, sep, b) => `fn+${mods}${page(a)}${b ? `/${page(b)}` : ''}`);

// The same for a text in columns: the gaps after longer names shrink.
export const macColumns = (text) =>
  text.replace(/(\S+(?: \S+)*)( {2,})?/g, (_, words, gap) => {
    const now = macNames(words);
    return gap ? now + ' '.repeat(Math.max(2, gap.length - now.length + words.length)) : now;
  });

// Apple's Terminal leaves Alt out of Alt+Up / Down and sends the page keys
// without Ctrl, or not at all with Alt or Shift: such a key id never arrives.
export const lostKey = (app, id) => app === 'Apple_Terminal' && /^(?:alt\+(?:shift\+)?(?:up|down)|(?:ctrl\+|alt\+|shift\+)+page(?:up|down))$/.test(id);
