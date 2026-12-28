import { Palette } from './palette.js';
import { COMMANDS, DEFAULT_BINDINGS, MAC_KEYS, keyId, keyLabel, normalizeKey, pairsFrom } from './keybindings.js';
import { setIn, setValue } from './config.js';

// Changing the keys without writing JSON: a list of every command with its
// keys. Enter on one, press the new key, Enter again. It is saved in the
// settings file, under "keybindings" (or "keys" for the Alt+letter ones).

const LETTERS = {
  terminal: 'Terminals (then 1-9, n, x ...)',
  window: 'Editor windows (then 1-9, x, s ...)',
  explorer: 'Explorer',
  open: 'Open a file by name',
  search: 'Search in every file',
  git: 'Git view',
  palette: 'Command palette',
  detach: 'Detach',
  quit: 'Quit',
};

// What the editor does with a key when nothing else is bound to it.
const BUILT_IN = {
  'ctrl+s': 'save', 'ctrl+z': 'undo', 'ctrl+y': 'redo', 'ctrl+a': 'select all', 'ctrl+c': 'copy', 'ctrl+x': 'cut', 'ctrl+v': 'paste',
  'ctrl+f': 'find', 'ctrl+g': 'go to line', f3: 'find next', 'shift+f3': 'find previous', f4: 'next result', 'shift+f4': 'previous result',
  'ctrl+left': 'word left', 'ctrl+right': 'word right', 'ctrl+home': 'top of the file', 'ctrl+end': 'end of the file', 'ctrl+up': 'scroll up', 'ctrl+down': 'scroll down',
};

const DEFAULTS = new Map(Object.entries(DEFAULT_BINDINGS).map(([k, v]) => [normalizeKey(k), v]));

export const keysOf = (map, cmd) => [...map].filter(([, cmds]) => cmds.includes(cmd)).map(([key]) => key);

// Can both be wanted at the same moment? Moving a line and moving the focus
// share Alt+Up, as one is for the editor and the other for everywhere else.
const clash = (a, b) => {
  const w = [COMMANDS[a].when, COMMANDS[b].when];
  return !(w.includes('editor') && w.includes('notEditor'));
};

// The commands that would lose `key` if `cmd` got it.
export const losers = (map, cmd, key) => (map.get(key) || []).filter((c) => c !== cmd && clash(c, cmd));

// What to write under "keybindings" so that `keys` (and no others) run `cmd`:
// [[key, commands or null], ...].
export function rebind(map, cmd, keys) {
  const out = [];
  for (const key of keysOf(map, cmd)) {
    if (keys.includes(key)) continue;
    const rest = map.get(key).filter((c) => c !== cmd);
    out.push([key, rest.length ? rest : null]);
  }
  for (const key of keys) {
    const lost = losers(map, cmd, key);
    out.push([key, [cmd, ...(map.get(key) || []).filter((c) => c !== cmd && !lost.includes(c))]]);
  }
  return out;
}

// The settings text with those keys changed; the rest of it, comments and the
// way the user spelled a key included, stays.
export function writeKeys(text, changes, own = {}) {
  const spelled = new Map(Object.keys(own).map((k) => [normalizeKey(k), k]));
  for (const [key, cmds] of changes) text = setIn(text, 'keybindings', spelled.get(key) ?? key, cmds?.length === 1 ? cmds[0] : cmds);
  return text;
}

export function open(app, current = null) {
  const letters = Object.entries(LETTERS).map(([what, label]) => ({ id: what, label, keys: app.names(`Alt+${app.key(what)}`), run: () => letter(app, what) }));
  const items = Object.entries(COMMANDS).map(([cmd, c]) => {
    const keys = keysOf(app.bindings, cmd).map(keyLabel).join(', ');
    return { id: cmd, label: c.label, keys: app.names(keys) || '-', match: `${c.label} ${keys} ${app.names(keys)} ${cmd}`, run: () => capture(app, cmd) };
  });
  const all = [...items, ...letters.map((l) => ({ ...l, match: `${l.label} ${l.keys}` })), { id: 'reset', label: 'Put all keys back to how they were at first', keys: '', run: () => reset(app) }];
  app.palette = new Palette(all, { title: 'CHANGE A KEY', note: ' keys, Enter changes one', wide: true, current: all.find((i) => i.id === current) });
}

// Write the settings, use them, and show the list again.
function save(app, edit, id, message) {
  const err = app.editSettings(edit);
  if (err) return app.flash(`! not changed: ${err}`, 8000);
  open(app, id);
  app.flash(message, 8000);
}

function capture(app, cmd) {
  const { label } = COMMANDS[cmd];
  const now = keysOf(app.bindings, cmd);
  let got = null; // the key id so far
  let why = null; // why it cannot be used as it is
  const text = () => {
    if (!got) return `${label}: press the new key   ${app.mac ? 'x' : 'Del'} no key   ${sameKeys(now, original(app, cmd)) ? '' : 'Backspace the original   '}Esc cancel`;
    if (why) return `${keyLabel(got)} ${why}   Backspace another   Esc cancel`;
    const lost = losers(app.bindings, cmd, got).map((c) => COMMANDS[c].label);
    if (!lost.length && !app.bindings.has(got) && BUILT_IN[got] && !got.includes(' ')) lost.push(BUILT_IN[got]);
    const two = got.includes(' ') ? '' : ' (or press a second key)';
    return `${keyLabel(got)}${lost.length ? ` (taken from "${lost.join(', ')}")` : ''}   Enter use it${two}   Backspace another   Esc cancel`;
  };
  const show = () => (app.prompt.text = text());
  const done = (keys, message) => {
    const own = app.cfg.keybindings;
    save(app, (t) => writeKeys(t, rebind(app.bindings, cmd, keys), own), cmd, message);
    return true;
  };
  app.ask(text(), (k) => {
    if (k.name === 'paste' || k.name.startsWith('@')) return false;
    const plain = !k.ctrl && !k.alt && !k.shift;
    if (plain && k.name === 'escape') return open(app, cmd), true;
    if (plain && k.name === 'backspace') {
      if (!got) return done(original(app, cmd), `${label}: ${original(app, cmd).map(keyLabel).join(', ') || 'no key'}, as at first`);
      got = why = null;
      return show(), false;
    }
    if (plain && !got && (k.name === 'delete' || (app.mac && k.name === 'x'))) return done([], `${label} has no key now`);
    if (plain && k.name === 'enter') return got && !why ? done([got], `${label}: ${keyLabel(got)}`) : false;
    const id = keyId(k);
    if (got && !got.includes(' ') && (!why || pairsFrom(app.bindings, got).length)) {
      // a second key; the pair would take the first one away from its command
      why = app.bindings.has(got) ? `cannot start a pair: ${keyLabel(got)} alone is "${COMMANDS[app.bindings.get(got)[0]].label}"` : null;
      got = `${got} ${id}`;
    } else {
      got = id;
      why = refuse(app, k, id);
    }
    return show(), false;
  });
}

const original = (app, cmd) => keysOf(app.mac ? new Map([...DEFAULTS, ...Object.entries(MAC_KEYS)]) : DEFAULTS, cmd);
const sameKeys = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// Why a first key cannot be used alone, or null.
function refuse(app, k, id) {
  if (!k.ctrl && !k.alt && !/^f\d+$/.test(k.name)) return 'is needed for typing and moving: add Ctrl or Alt, or use an F key';
  const n = pairsFrom(app.bindings, id).length;
  if (n) return `starts ${n} two-key shortcuts: press the second key`;
  const p = !app.bindings.has(id) && !(k.alt && k.shift) && app.matchPrefix(k);
  if (p) return `is for "${LETTERS[p.what]}": give that another letter first`;
  return null;
}

function letter(app, what) {
  app.ask(`${LETTERS[what]}: press the new letter for Alt+${app.key(what)}   Esc cancel`, (k) => {
    if (k.name === 'escape') return open(app, what), true;
    if (!/^[a-z]$/.test(k.name)) return false;
    const other = Object.keys(LETTERS).find((w) => w !== what && app.cfg.keys[w] === k.name);
    const bound = app.bindings.get(`alt+${k.name}`);
    const taken = other ? LETTERS[other] : bound && COMMANDS[bound[0]].label;
    if (taken) {
      app.prompt.text = `Alt+${k.name.toUpperCase()} is for "${taken}": press another letter   Esc cancel`;
      return false;
    }
    save(app, (t) => setIn(t, 'keys', what, k.name), what, `${LETTERS[what]}: Alt+${k.name.toUpperCase()}`);
    return true;
  });
}

function reset(app) {
  app.ask('Put all keys back to how they were at first? Your own go from the settings file   y yes   n no', (k) => {
    if (k.name === 'y') save(app, (t) => setValue(setValue(t, 'keybindings', {}), 'keys', {}), 'reset', 'all keys are as they were at first');
    else if (k.name === 'n' || k.name === 'escape') open(app, 'reset');
    else return false;
    return true;
  });
}
