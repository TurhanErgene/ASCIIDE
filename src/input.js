// Turns raw terminal input into key events, and key events back into the
// bytes a shell expects.
//
// A key event looks like:
//   { name: 't', ch: 't', ctrl, alt, shift, raw, legacy, enhanced }
// name     lower-case key name: 'a', '1', 'enter', 'up', 'f5', 'pageup', ...
// ch       text to insert, only for plain printable keys
// raw      the exact bytes that arrived
// legacy   a classic control byte (Ctrl+T = 0x14). The terminal sends the
//          same byte for Ctrl+T and Ctrl+Shift+T, so shift is unknown.
// enhanced came from the kitty keyboard protocol (CSI ... u) or xterm's
//          modifyOtherKeys (CSI 27 ; m ; c ~): modifiers are exact.
// Terminal replies (kitty flags, device attributes) come back as events with
// `response: true` and a name starting with '@'.

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

function key(name, props = {}) {
  return { name, ctrl: false, alt: false, shift: false, raw: '', ...props };
}

function mods(value) {
  const m = Math.max(0, (value || 1) - 1);
  return { shift: !!(m & 1), alt: !!(m & 2), ctrl: !!(m & 4) };
}

const CSI_LETTER = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', E: 'clear', P: 'f1', Q: 'f2', R: 'f3', S: 'f4' };
const CSI_TILDE = {
  1: 'home', 2: 'insert', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown', 7: 'home', 8: 'end',
  11: 'f1', 12: 'f2', 13: 'f3', 14: 'f4', 15: 'f5', 17: 'f6', 18: 'f7', 19: 'f8', 20: 'f9', 21: 'f10', 23: 'f11', 24: 'f12',
};
const SS3 = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', P: 'f1', Q: 'f2', R: 'f3', S: 'f4' };
const CODEPOINT_NAMES = { 8: 'backspace', 9: 'tab', 13: 'enter', 27: 'escape', 32: 'space', 127: 'backspace' };

// A key reported as a code point + modifier mask (kitty / modifyOtherKeys).
function fromCodepoint(cp, modValue, raw, shifted) {
  const m = mods(modValue);
  let name;
  let ch;
  if (CODEPOINT_NAMES[cp]) name = CODEPOINT_NAMES[cp];
  else if (cp >= 0xe000 && cp <= 0xf8ff) name = 'unknown'; // kitty functional keys (keypad, media)
  else {
    ch = String.fromCodePoint(cp);
    name = ch.toLowerCase();
    if (m.shift && ch !== ch.toUpperCase()) ch = ch.toUpperCase();
  }
  const k = key(name, { ...m, raw, enhanced: true });
  // The sign Shift makes of it, which depends on the keyboard: "/" is Shift+7
  // on a Swedish one, so Ctrl+/ arrives as Ctrl+Shift+7.
  if (m.shift && shifted > 32 && !/\p{L}/u.test(String.fromCodePoint(shifted))) k.sign = String.fromCodePoint(shifted);
  if (!m.ctrl && !m.alt) {
    if (ch) k.ch = ch;
    else if (name === 'space') k.ch = ' ';
  }
  return k;
}

function decodeCSI(params, fin, raw) {
  if (params.startsWith('?')) {
    if (fin === 'u') return key('@kitty-flags', { raw, response: true, value: parseInt(params.slice(1), 10) || 0 });
    if (fin === 'c') return key('@da1', { raw, response: true });
    return key('@response', { raw, response: true });
  }
  if (params.startsWith('>') || params.startsWith('=')) return key('@response', { raw, response: true });
  const parts = params.split(';').map((p) => p.split(':'));
  const num = (i, d) => {
    const v = parseInt(parts[i]?.[0], 10);
    return Number.isNaN(v) ? d : v;
  };
  if (fin === 'u') return fromCodepoint(num(0, 0), num(1, 1), raw, parseInt(parts[0][1], 10) || 0);
  if (fin === '~') {
    const code = num(0, 0);
    if (code === 27) return fromCodepoint(num(2, 0), num(1, 1), raw); // modifyOtherKeys
    if (code === 200 || code === 201) return key('@paste-marker', { raw, response: true });
    return key(CSI_TILDE[code] || 'unknown', { ...mods(num(1, 1)), raw });
  }
  if (fin === 'Z') return key('tab', { shift: true, raw });
  if ((fin === 'I' || fin === 'O') && params === '') return key('@focus', { raw, response: true });
  if (fin === 'R' && parts.length === 2 && num(0, 1) !== 1) return key('@cursor-report', { raw, response: true });
  if (CSI_LETTER[fin]) return key(CSI_LETTER[fin], { ...mods(num(1, 1)), raw });
  return key('unknown', { raw });
}

function parseCSI(s, force) {
  if (s[2] === '[') {
    // Linux console style F1-F5: ESC [ [ A
    if (s.length < 4) return force ? { len: s.length, key: key('unknown', { raw: s }) } : null;
    const f = { A: 'f1', B: 'f2', C: 'f3', D: 'f4', E: 'f5' }[s[3]];
    return { len: 4, key: key(f || 'unknown', { raw: s.slice(0, 4) }) };
  }
  let i = 2;
  while (i < s.length && s.charCodeAt(i) >= 0x30 && s.charCodeAt(i) <= 0x3f) i++;
  while (i < s.length && s.charCodeAt(i) >= 0x20 && s.charCodeAt(i) <= 0x2f) i++;
  if (i >= s.length) return force ? { len: s.length, key: key('unknown', { raw: s }) } : null;
  const code = s.charCodeAt(i);
  if (code < 0x40 || code > 0x7e) return { len: 2, key: key('[', { alt: true, raw: '\x1b[' }) };
  const raw = s.slice(0, i + 1);
  // SGR mouse report: ESC [ < button ; x ; y  M (press / move) or m (release)
  if (s[2] === '<' && (s[i] === 'M' || s[i] === 'm')) {
    const [b, x, y] = s.slice(3, i).split(';').map(Number);
    const mouse = { x: x - 1, y: y - 1, button: b & 3, shift: !!(b & 4), alt: !!(b & 8), ctrl: !!(b & 16), move: !!(b & 32), wheel: b & 64 ? (b & 1 ? 1 : -1) : 0, release: s[i] === 'm' };
    return { len: i + 1, key: key('mouse', { raw, mouse }) };
  }
  return { len: i + 1, key: decodeCSI(s.slice(2, i), s[i], raw) };
}

function parsePlain(s) {
  const code = s.charCodeAt(0);
  const one = (k) => ({ len: 1, key: k });
  if (code === 0x0d) return one(key('enter', { raw: '\r' }));
  if (code === 0x0a) return one(key('j', { ctrl: true, raw: '\n', legacy: true })); // Ctrl+J; Enter sends CR
  if (code === 0x09) return one(key('tab', { raw: '\t' }));
  if (code === 0x7f || code === 0x08) return one(key('backspace', { raw: s[0] }));
  if (code === 0x00) return one(key('space', { ctrl: true, raw: '\x00', legacy: true }));
  if (code < 0x1b) return one(key(String.fromCharCode(code + 96), { ctrl: true, raw: s[0], legacy: true }));
  if (code >= 0x1c && code < 0x20) return one(key('\\]^_'[code - 0x1c], { ctrl: true, raw: s[0], legacy: true }));
  const ch = String.fromCodePoint(s.codePointAt(0));
  if (ch === ' ') return { len: 1, key: key('space', { ch: ' ', raw: ' ' }) };
  const lower = ch.toLowerCase();
  return { len: ch.length, key: key(lower, { ch, raw: ch, shift: lower !== ch }) };
}

// Parse one key from the front of `s`. Returns { len, key } or null when the
// input so far is an incomplete escape sequence (wait for more bytes).
export function parseOne(s, force = false) {
  if (s[0] !== '\x1b') return parsePlain(s);

  if (s.startsWith(PASTE_START)) {
    const end = s.indexOf(PASTE_END, PASTE_START.length);
    if (end < 0) return force ? { len: s.length, key: key('paste', { text: s.slice(PASTE_START.length), raw: s }) } : null;
    return { len: end + PASTE_END.length, key: key('paste', { text: s.slice(PASTE_START.length, end), raw: s.slice(0, end + PASTE_END.length) }) };
  }
  if (PASTE_START.startsWith(s) && !force) return null;

  if (s.length === 1) return force ? { len: 1, key: key('escape', { raw: '\x1b' }) } : null;
  const n = s[1];
  if (n === '[') return parseCSI(s, force);
  if (n === 'O') {
    if (s.length < 3) return force ? { len: 2, key: key('o', { alt: true, shift: true, raw: '\x1bO' }) } : null;
    if (SS3[s[2]]) return { len: 3, key: key(SS3[s[2]], { raw: s.slice(0, 3) }) };
    return { len: 2, key: key('o', { alt: true, shift: true, raw: '\x1bO' }) };
  }
  if (n === '\x1b') {
    // ESC ESC [ A  = Alt+Up on some terminals; otherwise a lone Escape.
    if (s.length >= 3 && (s[2] === '[' || s[2] === 'O')) {
      const r = parseOne(s.slice(1), force);
      if (!r) return null;
      r.key.alt = true;
      r.key.raw = '\x1b' + r.key.raw;
      return { len: r.len + 1, key: r.key };
    }
    return { len: 1, key: key('escape', { raw: '\x1b' }) };
  }
  // ESC + key = Alt + key
  const r = parsePlain(s.slice(1));
  r.key.alt = true;
  r.key.raw = '\x1b' + r.key.raw;
  delete r.key.ch;
  return { len: r.len + 1, key: r.key };
}

// Streaming parser: feed it terminal input, it calls onKey for each key.
export function createInputParser(onKey, { escTimeout = 40, pasteTimeout = 2000 } = {}) {
  // Backspace is 0x7f in most terminals and 0x08 in some. Where it is 0x7f,
  // 0x08 is Ctrl+Backspace.
  let is7f = false;
  let buf = '';
  let timer = null;
  function drain(force) {
    while (buf.length) {
      const r = parseOne(buf, force);
      if (!r) {
        const wait = buf.startsWith(PASTE_START) ? pasteTimeout : escTimeout;
        timer = setTimeout(() => {
          timer = null;
          drain(true);
        }, wait);
        return;
      }
      buf = buf.slice(r.len);
      if (r.key.name === 'backspace' && !r.key.enhanced) {
        if (r.key.raw.endsWith('\x7f')) is7f = true;
        else if (is7f) r.key.ctrl = true;
      }
      onKey(r.key);
    }
  }
  return {
    feed(data) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      buf += data;
      drain(false);
    },
    destroy() {
      if (timer) clearTimeout(timer);
    },
  };
}

export function keyLabel(k) {
  return `${k.ctrl ? 'Ctrl+' : ''}${k.alt ? 'Alt+' : ''}${k.shift ? 'Shift+' : ''}${k.name.length === 1 ? k.name.toUpperCase() : k.name}`;
}

const CTRL_SYMBOLS = { '@': '\x00', '[': '\x1b', '\\': '\x1c', ']': '\x1d', '^': '\x1e', _: '\x1f', '/': '\x1f', '2': '\x00', '3': '\x1b', '4': '\x1c', '5': '\x1d', '6': '\x1e', '7': '\x1f', '8': '\x7f' };

// Re-encode an enhanced (kitty / modifyOtherKeys) key the classic way, which
// is what shells and most programs inside the terminal understand.
function legacyBytes(k) {
  let out;
  switch (k.name) {
    case 'enter': out = '\r'; break;
    case 'tab': out = k.shift ? '\x1b[Z' : '\t'; break;
    case 'escape': out = '\x1b'; break;
    case 'backspace': out = k.ctrl ? '\x08' : '\x7f'; break;
    case 'space': out = k.ctrl ? '\x00' : ' '; break;
    case 'unknown': return '';
    default: {
      const base = k.name;
      if (k.ctrl) {
        if (base >= 'a' && base <= 'z' && base.length === 1) out = String.fromCharCode(base.charCodeAt(0) - 96);
        else out = CTRL_SYMBOLS[base] ?? base;
      } else out = k.shift ? base.toUpperCase() : base;
    }
  }
  return k.alt ? '\x1b' + out : out;
}

// The same key in the kitty form (CSI code ; modifiers u).
function kittyBytes(k) {
  if (k.raw.endsWith('u')) return k.raw.replace(/^(\x1b\[\d+):[\d:]*/, '$1'); // without the other layouts' codes
  const [, m, cp] = k.raw.slice(2, -1).split(';'); // modifyOtherKeys: 27 ; m ; code
  return `\x1b[${cp};${m}u`;
}

// Bytes to send to a program running in an embedded terminal. `kitty`: it
// asked for exact keys, so Shift+Enter stays apart from Enter.
export function encodeForPty(k, { appCursor = false, kitty = false } = {}) {
  if (k.enhanced) return kitty ? kittyBytes(k) : legacyBytes(k);
  if (appCursor && !k.ctrl && !k.alt && !k.shift && /^\x1b\[[ABCDHF]$/.test(k.raw)) return '\x1bO' + k.raw[2];
  if (k.name === 'backspace' && !k.alt && process.platform === 'win32') return k.ctrl ? '\x08' : '\x7f';
  return k.raw;
}

// What Option types on a Mac with the letters of our Alt keys (t w e o f g p d q),
// while the terminal does not send it as Alt.
export const OPTION_SIGNS = new Set('†∑´øƒ©π∂œ');

// Did Option type this? Which sign it is depends on the keyboard, so any letter
// outside ASCII counts, except while `typing` text, where it may be meant.
export const isOptionSign = (ch, typing = false) => !!ch && (OPTION_SIGNS.has(ch) || ch === 'Ω' || !typing && /[^\x00-\x7f]/.test(ch));

// Where that is switched on in the terminal app we run in.
export const optionSetting = () => process.env.TERM_PROGRAM === 'iTerm.app'
  ? 'Settings > Profiles > Keys > Left Option key: Esc+'
  : 'Terminal > Settings > Profiles > Keyboard > Use Option as Meta key';
