// Key bindings: which key runs which command, VS Code style, changeable in
// the settings file ("keybindings"). The global Alt+letter keys (terminals,
// windows, explorer ...) are separate: see "keys" in the settings.
//
// Each binding is a key ("ctrl+shift+k", "alt+up", "f1") and a list of
// commands; the first whose context fits runs. Contexts:
//   any       always (even in a shell)
//   noShell   anywhere but a shell (the shell keeps the key)
//   editor    a file window has the focus
//   notEditor anything but a file window

export const COMMANDS = {
  'view.toggleSidebar': { label: 'Show / hide the sidebar', when: 'any' },
  'view.toggleTerminal': { label: 'Terminal: focus, or hide when focused', when: 'any' },
  'view.redraw': { label: 'Redraw the whole screen', when: 'any' },
  'view.commandPalette': { label: 'Command palette', when: 'any' },
  'view.keys': { label: 'List all key bindings', when: 'any' },
  'view.next': { label: 'Next window (in a terminal: next terminal)', when: 'any' },
  'view.previous': { label: 'Previous window (in a terminal: previous terminal)', when: 'any' },
  'focus.left': { label: 'Focus the area to the left', when: 'any' },
  'focus.right': { label: 'Focus the area to the right', when: 'any' },
  'focus.up': { label: 'Focus the area above', when: 'notEditor' },
  'focus.down': { label: 'Focus the area below', when: 'notEditor' },
  'file.quickOpen': { label: 'Open a file by name', when: 'noShell' },
  'window.close': { label: 'Close the editor window', when: 'editor' },
  'editor.moveLineUp': { label: 'Move line(s) up', when: 'editor' },
  'editor.moveLineDown': { label: 'Move line(s) down', when: 'editor' },
  'editor.copyLineUp': { label: 'Copy line(s) up', when: 'editor' },
  'editor.copyLineDown': { label: 'Copy line(s) down', when: 'editor' },
  'editor.deleteLine': { label: 'Delete line(s)', when: 'editor' },
  'editor.toggleComment': { label: 'Comment / uncomment line(s)', when: 'editor' },
  'editor.selectNextMatch': { label: 'Select the word, then its next match', when: 'editor' },
  'editor.complete': { label: 'Show completions', when: 'editor' },
};
for (let i = 1; i <= 9; i++) COMMANDS[`window.goto${i}`] = { label: `Go to editor window ${i}`, when: 'any' };

// Chosen so Windows Terminal and the Claude panel let them through.
export const DEFAULT_BINDINGS = {
  'ctrl+b': ['view.toggleSidebar'],
  'ctrl+j': ['view.toggleTerminal'],
  'ctrl+l': ['view.redraw'],
  f1: ['view.commandPalette'],
  'ctrl+pageup': ['view.previous'],
  'ctrl+pagedown': ['view.next'],
  'alt+left': ['focus.left'],
  'alt+right': ['focus.right'],
  'alt+up': ['editor.moveLineUp', 'focus.up'],
  'alt+down': ['editor.moveLineDown', 'focus.down'],
  'alt+shift+up': ['editor.copyLineUp'],
  'alt+shift+down': ['editor.copyLineDown'],
  'ctrl+p': ['file.quickOpen'],
  'ctrl+w': ['window.close'],
  'ctrl+shift+k': ['editor.deleteLine'],
  'ctrl+/': ['editor.toggleComment'],
  'ctrl+d': ['editor.selectNextMatch'],
  'alt+/': ['editor.complete'],
  'ctrl+space': ['editor.complete'],
};
for (let i = 1; i <= 9; i++) DEFAULT_BINDINGS[`alt+${i}`] = [`window.goto${i}`];

const NAMES = { esc: 'escape', return: 'enter', del: 'delete', pgup: 'pageup', pgdn: 'pagedown', ins: 'insert', slash: '/' };

// "Ctrl+Shift+K" -> "ctrl+shift+k" (modifiers in a fixed order), or null.
export function normalizeKey(spec) {
  if (typeof spec !== 'string' || !spec.trim()) return null;
  const parts = spec.toLowerCase().replace(/\s+/g, '').split('+');
  let name = parts.pop();
  if (name === '' && parts[parts.length - 1] === '') { // "ctrl++"
    parts.pop();
    name = '+';
  }
  name = NAMES[name] || name;
  const mods = new Set(parts);
  for (const m of mods) if (!['ctrl', 'alt', 'shift'].includes(m)) return null;
  if (!name) return null;
  return ['ctrl', 'alt', 'shift'].filter((m) => mods.has(m)).concat(name).join('+');
}

// The id of a pressed key, matching normalizeKey's form.
export function keyId(k) {
  let name = k.name;
  if (k.ctrl && k.legacy && name === '_') name = '/'; // a terminal sends Ctrl+/ as Ctrl+_
  return [k.ctrl && 'ctrl', k.alt && 'alt', k.shift && 'shift', name].filter(Boolean).join('+');
}

// Defaults merged with the settings' "keybindings": { "ctrl+d": "cmd" or
// ["cmd", ...], "alt+up": null to free a key }.
export function buildBindings(user = {}) {
  const map = new Map(Object.entries(DEFAULT_BINDINGS).map(([k, v]) => [normalizeKey(k), v]));
  const warnings = [];
  for (const [spec, val] of Object.entries(user || {})) {
    const key = normalizeKey(spec);
    if (!key) {
      warnings.push(`keybindings: cannot read the key "${spec}"`);
      continue;
    }
    if (val === null || val === '') {
      map.delete(key);
      continue;
    }
    const cmds = Array.isArray(val) ? val : [val];
    const bad = cmds.filter((c) => !COMMANDS[c]);
    if (bad.length) {
      warnings.push(`keybindings: unknown command "${bad[0]}" (see "List all key bindings")`);
      continue;
    }
    map.set(key, cmds);
  }
  return { map, warnings };
}

// Commands for a pressed key. A classic terminal sends the same byte for
// Ctrl+K and Ctrl+Shift+K, so a Ctrl+Shift binding answers plain Ctrl too
// when nothing else wants it.
export function lookup(map, k) {
  const id = keyId(k);
  if (map.has(id)) return map.get(id);
  if (k.ctrl && k.legacy && !k.shift) return map.get(id.replace('ctrl+', 'ctrl+shift+')) || null;
  return null;
}

// Pretty name for a key id: "ctrl+shift+k" -> "Ctrl+Shift+K".
export function keyLabel(id) {
  return id.split('+').map((p) => (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join('+').replace('Pagedown', 'PgDn').replace('Pageup', 'PgUp');
}
