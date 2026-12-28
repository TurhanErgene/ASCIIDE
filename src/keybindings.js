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
//   run       anywhere but a shell; the terminal F5 runs things in is fine
//   paused    the same, while a program waits at a breakpoint
//
// A binding can also be two keys pressed one after the other, with a space
// between them: "ctrl+k ctrl+c". Where such a pair applies, its first key
// waits for the second. Pairs never start in a shell, which keeps its keys.

export const COMMANDS = {
  'view.toggleSidebar': { label: 'Show / hide the sidebar', when: 'any' },
  'view.toggleTerminal': { label: 'Terminal: focus, or hide when focused', when: 'any' },
  'view.redraw': { label: 'Redraw the whole screen', when: 'any' },
  'view.commandPalette': { label: 'Command palette', when: 'any' },
  'view.theme': { label: 'Choose a colour theme', when: 'any' },
  'view.keys': { label: 'List all key bindings', when: 'any' },
  'view.changeKeys': { label: 'Change the keys', when: 'any' },
  'view.next': { label: 'Next window (in a terminal: next terminal)', when: 'any' },
  'view.previous': { label: 'Previous window (in a terminal: previous terminal)', when: 'any' },
  'focus.left': { label: 'Focus the area to the left', when: 'any' },
  'focus.right': { label: 'Focus the area to the right', when: 'any' },
  'focus.up': { label: 'Focus the area above', when: 'notEditor' },
  'focus.down': { label: 'Focus the area below', when: 'notEditor' },
  'file.quickOpen': { label: 'Open a file by name', when: 'noShell' },
  'go.symbol': { label: 'Go to a function or class by name (Tab: in all files)', when: 'noShell' },
  'errors.list': { label: 'List all errors and warnings', when: 'noShell' },
  'errors.next': { label: 'Next error or warning', when: 'noShell' },
  'errors.previous': { label: 'Previous error or warning', when: 'noShell' },
  'editor.fix': { label: 'Quick fix: what can be done about the error here', when: 'editor' },
  'editor.parameters': { label: 'Show what the call at the cursor takes', when: 'editor' },
  'run.start': { label: 'Run or build the project, or the open file', when: 'run' },
  'run.stop': { label: 'Stop what F5 started', when: 'run' },
  'run.choose': { label: 'Choose what F5 runs', when: 'run' },
  'debug.breakpoint': { label: 'Set or remove a breakpoint', when: 'editor' },
  'debug.next': { label: 'Paused: go to the next line', when: 'paused' },
  'debug.into': { label: 'Paused: go into the call', when: 'paused' },
  'debug.out': { label: 'Paused: go on until this function is done', when: 'paused' },
  'debug.values': { label: 'Paused: list the values here', when: 'noShell' },
  'window.close': { label: 'Close the editor window', when: 'editor' },
  'editor.moveLineUp': { label: 'Move line(s) up', when: 'editor' },
  'editor.moveLineDown': { label: 'Move line(s) down', when: 'editor' },
  'editor.copyLineUp': { label: 'Copy line(s) up', when: 'editor' },
  'editor.copyLineDown': { label: 'Copy line(s) down', when: 'editor' },
  'editor.deleteLine': { label: 'Delete line(s)', when: 'editor' },
  'editor.toggleComment': { label: 'Comment / uncomment line(s)', when: 'editor' },
  'editor.addComment': { label: 'Comment line(s)', when: 'editor' },
  'editor.removeComment': { label: 'Uncomment line(s)', when: 'editor' },
  'editor.selectNextMatch': { label: 'Select the word, then also its next match', when: 'editor' },
  'editor.selectAllMatches': { label: 'Select every match of the word', when: 'editor' },
  'editor.selectUp': { label: 'Select 5 lines up', when: 'editor' },
  'editor.selectDown': { label: 'Select 5 lines down', when: 'editor' },
  'editor.jumpUp': { label: 'Go 20 lines up ("jumpLines" in the settings)', when: 'editor' },
  'editor.jumpDown': { label: 'Go 20 lines down', when: 'editor' },
  'editor.jumpSelectUp': { label: 'Select 20 lines up', when: 'editor' },
  'editor.jumpSelectDown': { label: 'Select 20 lines down', when: 'editor' },
  'editor.wordLeft': { label: 'Move one word left', when: 'editor' },
  'editor.wordRight': { label: 'Move one word right', when: 'editor' },
  'editor.selectWordLeft': { label: 'Select one word left', when: 'editor' },
  'editor.selectWordRight': { label: 'Select one word right', when: 'editor' },
  'editor.selectAll': { label: 'Select all', when: 'editor' },
  'editor.fold': { label: 'Fold the block here, or open it', when: 'editor' },
  'editor.foldAll': { label: 'Fold everything', when: 'editor' },
  'editor.unfoldAll': { label: 'Open every fold', when: 'editor' },
  'editor.lineStart': { label: 'Move to the start of the line', when: 'editor' },
  'editor.lineEnd': { label: 'Move to the end of the line', when: 'editor' },
  'editor.format': { label: 'Format the file', when: 'any' },
  'editor.complete': { label: 'Show completions', when: 'editor' },
  'editor.definition': { label: 'Go to definition', when: 'editor' },
  'editor.back': { label: 'Go back to where you jumped from', when: 'editor' },
  'editor.replace': { label: 'Find and replace in the file', when: 'editor' },
  'search.replace': { label: 'Find and replace in all files', when: 'noShell' },
  'editor.references': { label: 'Find every use of the word', when: 'editor' },
  'editor.rename': { label: 'Rename the word everywhere', when: 'editor' },
  'merge.solve': { label: 'Go through the merge conflicts: keep mine, theirs or both', when: 'editor' },
  'git.blame': { label: 'Show / hide who last changed each line', when: 'editor' },
  'git.lineCommit': { label: 'Show the commit that last changed this line', when: 'editor' },
  'git.fileHistory': { label: 'List the commits that changed this file', when: 'editor' },
  'claude.ask': { label: 'Ask Claude Code about the selected lines, or the file', when: 'noShell' },
  'editor.hover': { label: 'Show information about the word under the cursor', when: 'editor' },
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
  'ctrl+k up': ['editor.jumpUp'],
  'ctrl+k down': ['editor.jumpDown'],
  // For Apple's Terminal, which drops Alt+PgUp.
  'ctrl+k pageup': ['editor.jumpUp'],
  'ctrl+k pagedown': ['editor.jumpDown'],
  'alt+shift+up': ['editor.copyLineUp'],
  'alt+shift+down': ['editor.copyLineDown'],
  'ctrl+p': ['file.quickOpen'],
  'alt+j': ['go.symbol'],
  'ctrl+k ctrl+j': ['go.symbol'],
  'ctrl+k j': ['go.symbol'],
  f8: ['errors.next'],
  'shift+f8': ['errors.previous'],
  'ctrl+k x': ['errors.list'],
  'ctrl+k ctrl+x': ['errors.list'],
  'ctrl+k .': ['editor.fix'],
  'ctrl+.': ['editor.fix'], // VS Code's key; few terminals can send it
  'ctrl+k space': ['editor.parameters'],
  'ctrl+shift+space': ['editor.parameters'],
  'ctrl+k l': ['editor.fold'],
  'ctrl+k ctrl+l': ['editor.fold'],
  'ctrl+k 0': ['editor.foldAll'],
  'ctrl+k 9': ['editor.unfoldAll'],
  'ctrl+w': ['window.close'],
  'ctrl+shift+k': ['editor.deleteLine'],
  'ctrl+/': ['editor.toggleComment'],
  'ctrl+k ctrl+c': ['editor.addComment'],
  'ctrl+k c': ['editor.addComment'],
  'ctrl+k ctrl+u': ['editor.removeComment'],
  'ctrl+k u': ['editor.removeComment'],
  // For terminals that cannot tell Ctrl+Shift+K from Ctrl+K.
  'ctrl+k ctrl+k': ['editor.deleteLine'],
  'ctrl+k ctrl+t': ['view.theme'],
  'ctrl+k ctrl+s': ['view.changeKeys'],
  'alt+pageup': ['editor.jumpUp'],
  'alt+pagedown': ['editor.jumpDown'],
  'alt+shift+pageup': ['editor.jumpSelectUp'],
  'alt+shift+pagedown': ['editor.jumpSelectDown'],
  'ctrl+shift+up': ['editor.selectUp'],
  'ctrl+shift+down': ['editor.selectDown'],
  'alt+shift+f': ['editor.format'],
  'ctrl+shift+i': ['editor.format'], // VS Code's key on Linux
  'ctrl+d': ['editor.selectNextMatch'],
  'ctrl+shift+l': ['editor.selectAllMatches'],
  'ctrl+f2': ['editor.selectAllMatches'], // the same, where Ctrl+Shift+L is sent as Ctrl+L
  'alt+/': ['editor.complete'],
  f5: ['run.start'],
  'shift+f5': ['run.stop'],
  'ctrl+f5': ['run.choose'],
  f9: ['debug.breakpoint'],
  f10: ['debug.next'],
  f11: ['debug.into'],
  'shift+f10': ['debug.into'], // where F11 makes the window fill the screen
  'shift+f11': ['debug.out'],
  'ctrl+k v': ['debug.values'],
  'ctrl+k ctrl+v': ['debug.values'],
  f12: ['editor.definition'],
  'shift+f12': ['editor.back'],
  'alt+shift+f12': ['editor.references'],
  'ctrl+k ctrl+r': ['editor.references'],
  'ctrl+k r': ['editor.references'],
  'ctrl+r': ['editor.replace'],
  'ctrl+h': ['editor.replace'], // VS Code's key; most terminals send it as Backspace
  'ctrl+shift+h': ['search.replace'],
  f2: ['editor.rename'],
  'ctrl+k ctrl+i': ['editor.hover'],
  'ctrl+k i': ['editor.hover'],
  'ctrl+k m': ['merge.solve'],
  'ctrl+k ctrl+b': ['git.blame'],
  'ctrl+k b': ['git.blame'],
  'ctrl+k ctrl+o': ['git.lineCommit'],
  'ctrl+k o': ['git.lineCommit'],
  'ctrl+k ctrl+h': ['git.fileHistory'],
  'ctrl+k h': ['git.fileHistory'],
  'ctrl+k ctrl+a': ['claude.ask'],
  'ctrl+k a': ['claude.ask'],
  'ctrl+space': ['editor.complete'],
};
for (let i = 1; i <= 9; i++) DEFAULT_BINDINGS[`alt+${i}`] = [`window.goto${i}`];

// On a Mac: Apple's Terminal sends Alt+Up as Up, so moving a line needs these.
export const MAC_KEYS = {
  'ctrl+k up': ['editor.moveLineUp'],
  'ctrl+k down': ['editor.moveLineDown'],
};

// What "macStyle" in the settings changes, on a Mac.
export const MAC_STYLE = {
  'alt+left': ['editor.wordLeft', 'focus.left'],
  'alt+right': ['editor.wordRight', 'focus.right'],
  'alt+shift+left': ['editor.selectWordLeft'],
  'alt+shift+right': ['editor.selectWordRight'],
  'ctrl+a': ['editor.lineStart'],
  'ctrl+e': ['editor.lineEnd'],
  'alt+a': ['editor.selectAll'],
};

const NAMES = { esc: 'escape', return: 'enter', del: 'delete', pgup: 'pageup', pgdn: 'pagedown', ins: 'insert', slash: '/' };
const MODS = { option: 'alt', opt: 'alt' }; // as a Mac calls it

// "Ctrl+Shift+K" -> "ctrl+shift+k" (modifiers in a fixed order), or null.
// Two keys in a row stay two: "Ctrl+K Ctrl+C" -> "ctrl+k ctrl+c".
export function normalizeKey(spec) {
  if (typeof spec !== 'string' || !spec.trim()) return null;
  // Spaces around a joining "+" mean nothing; any other space separates keys.
  const keys = spec.trim().replace(/([^+\s])\s*\+\s*(?=\S)/g, '$1+').split(/\s+/).map(normalizeOne);
  return keys.length > 2 || keys.includes(null) ? null : keys.join(' ');
}

function normalizeOne(spec) {
  const parts = spec.toLowerCase().split('+');
  let name = parts.pop();
  if (name === '' && parts[parts.length - 1] === '') { // "ctrl++"
    parts.pop();
    name = '+';
  }
  name = NAMES[name] || name;
  const mods = new Set(parts.map((m) => MODS[m] || m));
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
// ["cmd", ...], "alt+up": null to free a key }. Binding or freeing a single
// key also drops the default pairs that start with it.
export function buildBindings(user = {}, style = null) {
  const map = new Map(Object.entries({ ...DEFAULT_BINDINGS, ...style }).map(([k, v]) => [normalizeKey(k), v]));
  const warnings = [];
  const own = new Set();
  const dropPairs = (first) => {
    for (const key of [...map.keys()]) if (key.startsWith(`${first} `) && !own.has(key)) map.delete(key);
  };
  for (const [spec, val] of Object.entries(user || {})) {
    const key = normalizeKey(spec);
    if (!key) {
      warnings.push(`keybindings: cannot read the key "${spec}"`);
      continue;
    }
    if (val === null || val === '') {
      map.delete(key);
      dropPairs(key);
      continue;
    }
    const cmds = Array.isArray(val) ? val : [val];
    const bad = cmds.filter((c) => !COMMANDS[c]);
    if (bad.length) {
      warnings.push(`keybindings: unknown command "${bad[0]}" (see "List all key bindings")`);
      continue;
    }
    map.set(key, cmds);
    own.add(key);
    dropPairs(key);
  }
  return { map, warnings };
}

// Commands for a pressed key. A classic terminal sends the same byte for
// Ctrl+K and Ctrl+Shift+K, so a Ctrl+Shift binding answers plain Ctrl too
// when nothing else wants it.
const unshifted = (k) => k.ctrl && k.legacy && !k.shift;

export function lookup(map, k) {
  const id = keyId(k);
  if (map.has(id)) return map.get(id);
  if (k.sign) return map.get(keyId({ ...k, name: k.sign, shift: false })) || null;
  if (unshifted(k)) return map.get(id.replace('ctrl+', 'ctrl+shift+')) || null;
  return null;
}

// The pairs that start with the key id `first`: [[second key id, commands]].
export function pairsFrom(map, first) {
  return [...map].filter(([key]) => key.startsWith(`${first} `)).map(([key, cmds]) => [key.slice(first.length + 1), cmds]);
}

// The id of the first key of a pair if `k` starts one, else null.
// `applies(cmds)` says whether a pair can run here.
export function startsPair(map, k, applies) {
  const id = keyId(k);
  const any = (first) => pairsFrom(map, first).some(([, cmds]) => applies(cmds));
  if (any(id)) return id;
  const shifted = id.replace('ctrl+', 'ctrl+shift+');
  return unshifted(k) && !map.has(id) && any(shifted) ? shifted : null;
}

// Commands for `k` pressed as the second key after `first`, or null.
export function lookupSecond(map, first, k) {
  const pairs = new Map(pairsFrom(map, first));
  // "C" counts as "c", so Caps Lock does not get in the way.
  const plain = k.shift && !k.ctrl && !k.alt && k.name.length === 1;
  return lookup(pairs, k) || (plain ? lookup(pairs, { ...k, shift: false }) : null);
}

// Pretty name for a key id: "ctrl+shift+k" -> "Ctrl+Shift+K".
export function keyLabel(id) {
  if (id.includes(' ')) return id.split(' ').map(keyLabel).join(' ');
  return id.split('+').map((p) => (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join('+').replace('Pagedown', 'PgDn').replace('Pageup', 'PgUp');
}
