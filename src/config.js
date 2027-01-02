import { env } from './env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COLOR_NAMES } from './theme.js';
import { THEMES, THEME_NAMES } from './themes.js';

// User settings: ~/.config/asciide/config.json (or $XDG_CONFIG_HOME, or
// $ASCIIDE_CONFIG). JSON with // comments and trailing commas allowed.

export const DEFAULTS = {
  shell: null,
  keys: { terminal: 't', window: 'w', explorer: 'e', open: 'o', search: 'f', git: 'g', palette: 'p', detach: 'd', quit: 'q' },
  tabSize: 4,
  insertSpaces: true,
  optionKeys: null, // Option+letter on a Mac: true = Alt, false = types its sign, null = Alt but for letters some languages need
  macStyle: null, // on a Mac: Option+arrows by word, Ctrl+A / Ctrl+E for the line; null = ask once
  jumpLines: 20, // how far Alt+PgUp / PgDn move
  panelHeight: 0.4,
  sidebar: true,
  sidebarWidth: null,
  exclude: [],
  mouse: true, // click, drag to select (and copy), wheel to scroll; false leaves the mouse to the terminal app
  keybindings: {}, // key -> command, or null to free the key (see keybindings.js)
  lsp: {}, // language id -> [command, ...args]; false turns language servers off
  format: {}, // file extension -> [command, ...args]; false turns formatting off
  closeBrackets: true, // "(" writes ")" as well
  formatOnSave: false,
  keepUnsaved: true, // copies of unsaved text, for after a crash
  snippets: {}, // language id, file extension or "*" -> { word: text or [lines] }
  run: {}, // file extension -> command line for F5; {file} is the file
  claude: null, // [command, ...args] of Claude Code; null finds it, false = off
  pwnls: null, // [command, ...args] of the secret scanner; null finds it, false = off
  updateCheck: true, // ask GitHub once a day whether a newer version is out
  scrollback: 5000,
  theme: 'default', // a name from themes.js
  colors: {}, // single colours changed on top of the theme
};

function wrapNames(names) {
  const lines = [''];
  for (const n of names) {
    if ((lines.at(-1) + n).length > 68) lines.push('');
    lines[lines.length - 1] += ` ${n}`;
  }
  return lines.map((l) => `  //  ${l}`).join('\n');
}

export const TEMPLATE = `// Asciide settings. Save (Ctrl+S) to apply them right away.
// Lines starting with // are comments; delete what you do not need.
{
  // Shell for new terminals: "bash", "zsh -l", or a list like ["pwsh", "-NoLogo"].
  // null = $SHELL (PowerShell on Windows). The ASCIIDE_SHELL variable wins over this.
  "shell": null,

  // Letters for the global keys, pressed with Alt or Ctrl+Shift.
  "keys": {
    "terminal": "t",
    "window": "w",
    "explorer": "e",
    "open": "o",
    "search": "f",
    "git": "g",
    "palette": "p",
    "detach": "d",
    "quit": "q"
  },

  // Editor: indent width, and spaces or tabs for files that have no indents yet.
  "tabSize": 4,
  "insertSpaces": true,

  // Lines Alt+PgUp / Alt+PgDn move at a time. Ctrl+G takes +50 or -100 too.
  "jumpLines": 20,

  // Layout
  "panelHeight": 0.4,   // terminal panel share of the height, 0.15 to 0.85
  "sidebar": true,      // show the explorer when Asciide starts
  "sidebarWidth": null, // columns, or null for automatic

  // Folder and file names to hide from the explorer and the open-file search.
  "exclude": ["dist", "build"],

  // The mouse: click to focus and place the cursor, drag to select (a drag in
  // a terminal copies just that terminal's text), wheel to scroll. Hold Shift
  // to use your terminal app's own selection instead. false turns it off.
  // "mouse": true,

  // Your own key bindings. Easiest: F1, then "Settings: Change keys", which
  // writes them here. By hand: key -> command, or null to free a key. F1, then
  // "Help: List all key bindings" shows every key and command. Two keys
  // pressed one after the other work too: "ctrl+k ctrl+d".
  // "keybindings": { "ctrl+shift+d": "editor.copyLineDown", "alt+up": null },

  // Language servers for completions and errors, by language. Leave out to
  // use the defaults (Python: pyright, else pylsp), or false for none.
  // "lsp": { "py": ["pylsp"], "js": ["typescript-language-server", "--stdio"] },

  // Shift+Alt+F formats a file: Prettier, Ruff or Black, clang-format, gofmt,
  // rustfmt, shfmt or Verible, if installed. Your own, by file extension: it
  // gets the text on stdin and prints the result; {file} is the file's path.
  // "format": { "py": ["black", "-q", "--stdin-filename", "{file}", "-"] },
  // "formatOnSave": true,

  // Typing ( [ { or a quote writes the closing one too. false = only what you type.
  // "closeBrackets": false,

  // While text is unsaved, a copy lies in a private folder beside this file, to
  // bring it back after a crash or a power cut. false = keep none.
  // "keepUnsaved": false,

  // Your own snippets: type the word and press Tab. "$1", "\${2:text}" are places
  // to fill in, "$0" is the last one, "\\t" one indent. By file extension, or "*".
  // "snippets": { "py": { "pr": "print($0)", "t": ["def test_$1():", "\\t$0"] } },

  // F5 runs the open file or the project. Your own command for a kind of file:
  // "run": { "py": "python3 -X dev {file}" },

  // On a Mac, Option+E and the like work as Alt+E for the keys Asciide uses, also
  // where they would type a sign. false = they type the sign; true = Alt too
  // for letters that Polish, French and some others need Option for.
  // "optionKeys": false,

  // On a Mac: Option+Left / Right go by word in the editor and Ctrl+A / Ctrl+E to
  // the start / end of the line. false = Option+arrows go to the next pane.
  // "macStyle": true,

  // With pwnls installed, files with secrets that git would commit are marked
  // in the tree, and a commit with one asks first. false turns that off, a
  // list says how to run it.
  // "pwnls": ["python", "/path/to/pwnls.py"],

  // Ctrl+K A opens your own Claude Code in a terminal and puts the selected
  // lines into its prompt. A list says how to start it, false turns it off.
  // "claude": ["claude", "--model", "opus"],

  // Once a day Asciide asks GitHub whether a newer version is out, and says
  // so if there is one. It sends nothing about you. false = never ask.
  // "updateCheck": false,

  // Lines each terminal keeps for Shift+PgUp.
  "scrollback": 5000,

  // Colour theme. F1, then "Settings: Choose colour theme" shows them live.
${THEME_NAMES.map((n) => `  //   ${n.padEnd(10)} ${THEMES[n].about}`).join('\n')}
  "theme": "default",

  // Change single colours of the theme: a number from the 256-colour palette
  // (0-255), or "#rrggbb" for terminals with 24-bit colour. Names:
${wrapNames(COLOR_NAMES)}
  "colors": {
    // "accent": 208,
    // "keyword": "#c586c0"
  }
}
`;

export function configPath() {
  if (env('_CONFIG')) return path.resolve(env('_CONFIG'));
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const file = path.join(base, 'asciide', 'config.json');
  // Settings written before the rename (ASE) keep working until there are new ones.
  const old = path.join(base, 'ase', 'config.json');
  return !fs.existsSync(file) && fs.existsSync(old) ? old : file;
}

// Blank out comments and trailing commas (keeping every position, so a
// JSON.parse error still points at the right line).
export function stripJsonc(text) {
  const out = text.split('');
  let inStr = false;
  for (let i = 0; i < out.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '/' && text[i + 1] === '/') {
      while (i < out.length && text[i] !== '\n') out[i++] = ' ';
    } else if (c === '/' && text[i + 1] === '*') {
      while (i < out.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] !== '\n') out[i] = ' ';
        i++;
      }
      out[i] = ' ';
      if (i + 1 < out.length) out[i + 1] = ' ';
      i++;
    } else if (c === ',') {
      // only a comma that ends a list counts; comments may follow it
      const next = /^(?:\s|\/\/[^\n]*|\/\*[^]*?\*\/)*([^]?)/.exec(text.slice(i + 1))[1];
      if (next === '}' || next === ']') out[i] = ' ';
    }
  }
  return out.join('');
}

export function parseJsonc(text) {
  const clean = stripJsonc(text);
  try {
    return JSON.parse(clean.trim() ? clean : '{}');
  } catch (e) {
    const m = /position (\d+)/.exec(e.message);
    const line = m ? clean.slice(0, Number(m[1])).split('\n').length : null;
    const err = new Error(`${line ? `line ${line}: ` : ''}${e.message.replace(/ in JSON at position \d+.*$/, '')}`);
    err.line = line;
    throw err;
  }
}

// Check a parsed config against the defaults. Returns the merged settings
// and a list of human-readable problems (bad values are ignored).
export function normalize(raw) {
  const warn = [];
  const cfg = structuredClone(DEFAULTS);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { cfg, warnings: ['the file must hold one { ... } object'] };
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in DEFAULTS)) warn.push(`unknown setting "${k}"`);
  }
  if (raw.shell != null) {
    const ok = (typeof raw.shell === 'string' && raw.shell.trim()) || (Array.isArray(raw.shell) && raw.shell.length && raw.shell.every((s) => typeof s === 'string'));
    if (ok) cfg.shell = raw.shell;
    else warn.push('"shell" must be a command string or a list of strings');
  }
  if (raw.keys != null) {
    const used = new Map();
    for (const [what, letter] of Object.entries({ ...DEFAULTS.keys, ...raw.keys })) {
      if (!(what in DEFAULTS.keys)) {
        warn.push(`unknown key name "${what}"`);
        continue;
      }
      const l = String(letter).toLowerCase();
      if (!/^[a-z]$/.test(l)) {
        warn.push(`key for "${what}" must be one letter a-z`);
        continue;
      }
      if (used.has(l)) {
        warn.push(`"${what}" and "${used.get(l)}" both use ${l}`);
        continue;
      }
      used.set(l, what);
      cfg.keys[what] = l;
    }
  }
  const num = (k, lo, hi, nullable = false) => {
    if (raw[k] === undefined || (nullable && raw[k] === null)) return;
    if (typeof raw[k] === 'number' && raw[k] >= lo && raw[k] <= hi) cfg[k] = raw[k];
    else warn.push(`"${k}" must be a number from ${lo} to ${hi}${nullable ? ', or null' : ''}`);
  };
  num('tabSize', 1, 16);
  num('jumpLines', 1, 10000);
  cfg.jumpLines = Math.round(cfg.jumpLines);
  num('panelHeight', 0.15, 0.85);
  num('sidebarWidth', 12, 120, true);
  num('scrollback', 0, 200000);
  if (cfg.tabSize) cfg.tabSize = Math.round(cfg.tabSize);
  for (const k of ['insertSpaces', 'closeBrackets', 'sidebar', 'formatOnSave', 'keepUnsaved', 'updateCheck']) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] === 'boolean') cfg[k] = raw[k];
    else warn.push(`"${k}" must be true or false`);
  }
  if (raw.optionKeys != null) {
    if (typeof raw.optionKeys === 'boolean') cfg.optionKeys = raw.optionKeys;
    else warn.push('"optionKeys" must be true or false');
  }
  if (raw.macStyle != null) {
    if (typeof raw.macStyle === 'boolean') cfg.macStyle = raw.macStyle;
    else warn.push('"macStyle" must be true or false');
  }
  if (raw.mouse !== undefined) {
    if (typeof raw.mouse === 'boolean') cfg.mouse = raw.mouse;
    else warn.push('"mouse" must be true or false');
  }
  if (raw.keybindings !== undefined) {
    if (raw.keybindings && typeof raw.keybindings === 'object' && !Array.isArray(raw.keybindings)) cfg.keybindings = raw.keybindings;
    else warn.push('"keybindings" must be like { "ctrl+d": "editor.selectNextMatch" }');
  }
  if (raw.lsp !== undefined) {
    const ok = raw.lsp === false || (raw.lsp && typeof raw.lsp === 'object' && !Array.isArray(raw.lsp) &&
      Object.values(raw.lsp).every((v) => Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')));
    if (ok) cfg.lsp = raw.lsp;
    else warn.push('"lsp" must be false, or like { "py": ["pylsp"] }');
  }
  if (raw.format !== undefined) {
    const ok = raw.format === false || (raw.format && typeof raw.format === 'object' && !Array.isArray(raw.format) &&
      Object.values(raw.format).every((v) => Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')));
    if (ok) cfg.format = raw.format;
    else warn.push('"format" must be false, or like { "py": ["black", "-q", "-"] }');
  }
  if (raw.snippets !== undefined) {
    const group = (g) => g && typeof g === 'object' && !Array.isArray(g);
    const text = (v) => typeof v === 'string' || (Array.isArray(v) && v.every((s) => typeof s === 'string'));
    if (group(raw.snippets) && Object.values(raw.snippets).every((g) => group(g) && Object.values(g).every(text))) cfg.snippets = raw.snippets;
    else warn.push('"snippets" must be like { "py": { "pr": "print($0)" } }');
  }
  if (raw.run !== undefined) {
    const ok = raw.run && typeof raw.run === 'object' && !Array.isArray(raw.run) && Object.values(raw.run).every((v) => typeof v === 'string' && v.trim());
    if (ok) cfg.run = raw.run;
    else warn.push('"run" must be like { "py": "python3 {file}" }');
  }
  for (const [k, like] of [['pwnls', '["python", "/path/to/pwnls.py"]'], ['claude', '["/path/to/claude"]']]) {
    if (raw[k] == null) continue;
    if (raw[k] === false || (Array.isArray(raw[k]) && raw[k].length && raw[k].every((s) => typeof s === 'string'))) cfg[k] = raw[k];
    else warn.push(`"${k}" must be false, or like ${like}`);
  }
  if (raw.exclude !== undefined) {
    if (Array.isArray(raw.exclude) && raw.exclude.every((s) => typeof s === 'string')) cfg.exclude = raw.exclude;
    else warn.push('"exclude" must be a list of names');
  }
  if (raw.theme != null) {
    const name = typeof raw.theme === 'string' ? raw.theme.trim().toLowerCase() : null;
    if (THEME_NAMES.includes(name)) cfg.theme = name;
    else warn.push(`unknown theme ${JSON.stringify(raw.theme)} - there is ${THEME_NAMES.join(', ')}`);
  }
  if (raw.colors !== undefined) {
    if (raw.colors && typeof raw.colors === 'object' && !Array.isArray(raw.colors)) {
      for (const [name, v] of Object.entries(raw.colors)) {
        if (!COLOR_NAMES.includes(name)) warn.push(`unknown colour "${name}"`);
        else if ((Number.isInteger(v) && v >= 0 && v <= 255) || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v))) cfg.colors[name] = v;
        else warn.push(`colour "${name}" must be 0-255 or "#rrggbb"`);
      }
    } else warn.push('"colors" must be { "name": value, ... }');
  }
  return { cfg, warnings: warn };
}

// Read the settings file. A missing file is fine (defaults).
export function loadConfig(file = configPath()) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { cfg: structuredClone(DEFAULTS), warnings: [], error: null };
    return { cfg: structuredClone(DEFAULTS), warnings: [], error: `cannot read ${file}: ${e.code || e.message}` };
  }
  let raw;
  try {
    raw = parseJsonc(text);
  } catch (e) {
    return { cfg: null, warnings: [], error: `settings not applied - ${e.message}` };
  }
  return { ...normalize(raw), error: null };
}

export function ensureConfigFile(file = configPath()) {
  if (fs.existsSync(file)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, TEMPLATE);
  return true;
}

// Where the value of a top-level key stands in the text: `found` is
// [start, end], or null. Throws when the text is not valid to begin with.
export function locate(text, key) {
  parseJsonc(text);
  const clean = stripJsonc(text);
  const open = clean.indexOf('{');
  let found = null;
  if (!clean.trim()) return { clean, open, found };
  if (open < 0 || clean.slice(0, open).trim()) throw new Error('the file must hold one { ... } object');
  let depth = 0;
  let name = null; // the last string seen at the top level
  let from = -1; // where the value of `key` starts
  for (let i = open; i < clean.length; i++) {
    const c = clean[i];
    if (c === '"') {
      const start = i++;
      while (clean[i] !== '"') i += clean[i] === '\\' ? 2 : 1;
      if (depth === 1 && from < 0) name = JSON.parse(clean.slice(start, i + 1));
    } else if (c === '{' || c === '[') depth++;
    else if (c === ':' && depth === 1 && name === key) from = i + 1;
    else if (c === ',' || c === '}' || c === ']') {
      if (depth === 1 && from >= 0) {
        const raw = clean.slice(from, i);
        const at = from + raw.length - raw.trimStart().length;
        found = [at, at + raw.trim().length]; // the last one counts, as in JSON
        from = -1;
      }
      if (c !== ',') depth--;
    }
  }
  return { clean, open, found };
}

// Settings text with one top-level value set, everything else (comments, order,
// line ends) left as it is. Throws when the text is not valid to begin with.
export function setValue(text, key, value, indent = '  ') {
  const { clean, open, found } = locate(text, key);
  const val = JSON.stringify(value);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (!clean.trim()) return `${text}${text && !/\n$/.test(text) ? eol : ''}{${eol}  ${JSON.stringify(key)}: ${val}${eol}}${eol}`;
  if (found) return text.slice(0, found[0]) + val + text.slice(found[1]);
  // Not there yet: add it as the first setting, after a comment beside the "{".
  const empty = !clean.slice(open + 1, clean.lastIndexOf('}')).trim();
  const len = /^[^\r\n]*/.exec(text.slice(open + 1))[0].length;
  const line = clean.slice(open + 1, open + 1 + len);
  const at = line.trim() ? open + 1 : open + 1 + line.length;
  return `${text.slice(0, at)}${eol}${indent}${JSON.stringify(key)}: ${val}${empty ? '' : ','}${line.trim() ? eol : ''}${text.slice(at)}`;
}

// The same for a value inside an object: "keybindings" > "ctrl+d".
export function setIn(text, key, sub, value) {
  if (!locate(text, key).found) text = setValue(text, key, {});
  const [a, b] = locate(text, key).found;
  const inner = text.slice(a, b);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (!inner.startsWith('{')) throw new Error(`"${key}" must be { ... }`);
  const now = /^\{\s*\}$/.test(inner) ? `{${eol}    ${JSON.stringify(sub)}: ${JSON.stringify(value)}${eol}  }` : setValue(inner, sub, value, '    ');
  return text.slice(0, a) + now + text.slice(b);
}

// Change the settings file with edit(text) -> text, creating it if needed.
export function saveEdit(edit, file = configPath()) {
  ensureConfigFile(file);
  const text = edit(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, text);
  return text;
}
