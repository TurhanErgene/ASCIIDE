import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findExecutable } from './lsp.js';
import { quote } from './run.js';
import { saveAll } from './runner.js';

// Claude Code beside the editor. Asciide runs the program the user installed,
// as it is, in a terminal of its own, and types the place in the code into its
// prompt. The user writes the question, sends it, and answers what Claude Code
// asks before it changes a file. Logins and requests are Claude Code's own.

const WSL = process.env.WSL_DISTRO_NAME;
const INSTALL = 'https://code.claude.com/docs/en/setup';

// The command line, or null when it is not installed.
export function command(setting) {
  if (Array.isArray(setting)) return setting.map((s) => quote(s)).join(' ');
  const own = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  // Its installer puts it there; a session older than that has no such PATH.
  const exe = findExecutable('claude') || (fs.existsSync(own) ? own : null);
  return exe && quote(exe);
}

// "@src/a.js#L3-9 ", the way Claude Code writes a place in a file.
export function reference(rel, sel) {
  let to = '';
  if (sel) {
    const last = sel.b.cx === 0 && sel.b.cy > sel.a.cy ? sel.b.cy - 1 : sel.b.cy;
    to = `#L${sel.a.cy + 1}${last > sel.a.cy ? `-${last + 1}` : ''}`;
  }
  const s = rel + to;
  return /\s/.test(s) ? `@"${s}" ` : `@${s} `;
}

// Is its input box on the screen? Before that come questions (a theme, a
// login, "do you trust this folder") that must not get our text.
export function ready(lines) {
  return lines.some((l, i) => i > 0 && /^[│|\s]*[>❯](?!\s*\d+\.)(\s|$)/.test(l) && /[─-]{10}/.test(lines[i - 1]));
}

const paneOf = (app) => app.terms.find((t) => t?.tool?.id === 'claude' && !t.exited) || null;

// Show the pane, starting Claude Code if it is not running. Null when it cannot.
function pane(app) {
  const have = paneOf(app);
  if (have) {
    app.selectTerminal(app.terms.indexOf(have));
    return have;
  }
  if (app.cfg?.claude === false) return app.flash('! Claude Code is turned off in the settings ("claude": false)'), null;
  const cmd = command(app.cfg?.claude);
  if (!cmd) return app.flash(`! Claude Code is not installed ${WSL ? `in ${WSL} (the one in Windows does not count)` : 'here'}: ${INSTALL}`, 10000), null;
  app.newTerminal(undefined, null, { id: 'claude', name: 'claude', cmd });
  return paneOf(app);
}

export function open(app) {
  pane(app);
}

// Ctrl+K A: put the selected lines, or the file, into its prompt.
export function ask(app, d) {
  if (!d?.file) return d ? app.flash('! this window has no file: save it first') : open(app);
  const go = () => {
    if (!saveAll(app, 'not handed over')) return; // it reads the files on disk
    const text = reference(app.rel(d.file), d.selRange());
    const t = pane(app);
    if (t) hand(app, t, text);
  };
  if (!app.explorer.secrets?.has({ path: d.file })) return go();
  app.ask(`${path.basename(d.file)} holds a SECRET. Let Claude Code read it?   y yes   n no`, (k) => {
    if (k.name === 'y') go();
    return ['y', 'n', 'escape'].includes(k.name);
  });
}

function hand(app, t, text) {
  clearInterval(app.handing);
  const t0 = Date.now();
  let told = false;
  const look = () => {
    if (t.exited || !app.terms.includes(t) || app.exiting) return true;
    if (t.bracketed && ready(t.screenLines())) {
      t.scrollToBottom();
      t.paste(text);
      app.flash(`${text.trim()} is in the prompt: write your question and press Enter`, 6000);
      app.requestRender();
      return true;
    }
    if (!told && Date.now() - t0 > 6000) {
      told = true;
      app.flash('answer Claude Code first; your code goes into its prompt after that', 10000);
      app.requestRender();
    }
    return false;
  };
  if (look()) return;
  app.handing = setInterval(() => {
    try {
      if (look()) clearInterval(app.handing);
    } catch (e) {
      clearInterval(app.handing);
      app.flash(`! ${e.message}`);
    }
  }, 150);
  app.handing.unref?.();
}
