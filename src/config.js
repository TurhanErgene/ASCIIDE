import { env } from './env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COLOR_NAMES } from './theme.js';

// User settings: ~/.config/asciide/config.json (or $XDG_CONFIG_HOME, or
// $ASCIIDE_CONFIG). JSON with // comments and trailing commas allowed.

export const DEFAULTS = {
  shell: null,
  keys: { terminal: 't', window: 'w', explorer: 'e', open: 'o', search: 'f', git: 'g', palette: 'p', detach: 'd', quit: 'q' },
  tabSize: 4,
  insertSpaces: true,
  panelHeight: 0.4,
  sidebar: true,
  sidebarWidth: null,
  exclude: [],
  mouse: true, // click, drag to select (and copy), wheel to scroll; false leaves the mouse to the terminal app
  keybindings: {}, // key -> command, or null to free the key (see keybindings.js)
  lsp: {}, // language id -> [command, ...args]; false turns language servers off
  scrollback: 5000,
  colors: {},
};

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

  // Your own key bindings: key -> command, or null to free a key. F1, then
  // "Help: List all key bindings" shows every key and command. Two keys
  // pressed one after the other work too: "ctrl+k ctrl+d".
  // "keybindings": { "ctrl+shift+d": "editor.copyLineDown", "alt+up": null },

  // Language servers for completions and errors, by language. Leave out to
  // use the defaults (Python: pyright, else pylsp), or false for none.
  // "lsp": { "py": ["pylsp"], "js": ["typescript-language-server", "--stdio"] },

  // Lines each terminal keeps for Shift+PgUp.
  "scrollback": 5000,

  // Colours: a number from the 256-colour palette (0-255) or "#rrggbb".
  // Names: ${COLOR_NAMES.join(' ')}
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
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      // only a comma that ends a list counts; comments were blanked already
      if (text[j] === '}' || text[j] === ']') out[i] = ' ';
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
  num('panelHeight', 0.15, 0.85);
  num('sidebarWidth', 12, 120, true);
  num('scrollback', 0, 200000);
  if (cfg.tabSize) cfg.tabSize = Math.round(cfg.tabSize);
  for (const k of ['insertSpaces', 'sidebar']) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] === 'boolean') cfg[k] = raw[k];
    else warn.push(`"${k}" must be true or false`);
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
  if (raw.exclude !== undefined) {
    if (Array.isArray(raw.exclude) && raw.exclude.every((s) => typeof s === 'string')) cfg.exclude = raw.exclude;
    else warn.push('"exclude" must be a list of names');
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
