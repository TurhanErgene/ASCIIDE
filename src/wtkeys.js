import fs from 'node:fs';
import path from 'node:path';
import { locate, parseJsonc, setValue } from './config.js';

// Windows Terminal keeps some of the editor's keys for scrolling its own
// window, which does nothing in a program that fills the screen, so they never
// get here. Its settings can hand them over; that is only done when asked.
export const KEYS = ['ctrl+shift+up', 'ctrl+shift+down', 'ctrl+shift+home', 'ctrl+shift+end', 'ctrl+shift+k'];

export const inWindowsTerminal = (e = process.env, platform = process.platform) => platform === 'win32' && !!e.WT_SESSION;

export function settingsFile(base = process.env.LOCALAPPDATA) {
  if (!base) return null;
  const all = [
    ...['WindowsTerminal', 'WindowsTerminalPreview'].map((n) => path.join(base, 'Packages', `Microsoft.${n}_8wekyb3d8bbwe`, 'LocalState', 'settings.json')),
    path.join(base, 'Microsoft', 'Windows Terminal', 'settings.json'),
  ];
  return all.find((f) => fs.existsSync(f)) || null;
}

// The settings text with those keys let through; a key the user has set
// themselves stays theirs. The rest of the text is left as it is.
export function free(text) {
  const now = parseJsonc(text);
  const taken = [...[now.keybindings, now.actions].flatMap((l) => (Array.isArray(l) ? l : []))]
    .flatMap((b) => b?.keys ?? []).map((k) => String(k).toLowerCase());
  const add = KEYS.filter((k) => !taken.includes(k)).map((keys) => ({ id: null, keys }));
  if (!add.length) return text;
  const { found } = locate(text, 'keybindings');
  if (!found) return setValue(text, 'keybindings', add);
  if (!Array.isArray(now.keybindings)) throw new Error('"keybindings" is not a list');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const rows = add.map((b) => `${eol}        ${JSON.stringify(b)}`).join(',');
  const at = found[0] + 1;
  return `${text.slice(0, at)}${rows}${now.keybindings.length ? ',' : eol}${text.slice(at)}`;
}

export function offer(app, file = settingsFile()) {
  if (!file) return app.flash('! no settings file of Windows Terminal found');
  app.ask('Windows Terminal keeps Ctrl+Shift+Up / Down / Home / End / K for itself. Change its settings so that they work here?   y yes   n no', (k) => {
    if (k.name === 'y') {
      try {
        const text = fs.readFileSync(file, 'utf8');
        const next = free(text);
        if (next === text) app.flash('its settings already say what these keys do: nothing changed', 8000);
        else {
          parseJsonc(next);
          const copy = `${file}.before-asciide`;
          if (!fs.existsSync(copy)) fs.writeFileSync(copy, text);
          fs.writeFileSync(file, next);
          app.flash('done: these keys now reach Asciide (the old settings are beside it, as settings.json.before-asciide)', 10000);
        }
      } catch (e) {
        app.flash(`! not changed: ${e.message}`, 8000);
      }
    }
    return ['y', 'n', 'escape'].includes(k.name);
  });
}
