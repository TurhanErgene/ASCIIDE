import { env } from './env.js';
import fs from 'node:fs';
import path from 'node:path';
import xterm from '@xterm/headless';

// One embedded terminal: a real shell on a pseudo-terminal, whose output is
// parsed by xterm.js (the emulator VS Code uses) into a cell grid we draw.

const { Terminal } = xterm;

async function loadPty() {
  for (const name of ['@lydell/node-pty', 'node-pty']) {
    try {
      const mod = await import(name);
      return mod.default ?? mod;
    } catch {
      /* try the next one */
    }
  }
  throw new Error('no PTY library found: run `npm install` in the Asciide folder');
}
const pty = await loadPty();

function onPath(exe) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const p = path.join(dir, exe);
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

// Settings from the config file.
export const termPrefs = { shell: null, scrollback: 5000 };

export function defaultShell() {
  const want = env('_SHELL') || termPrefs.shell;
  if (want) {
    const [file, ...args] = Array.isArray(want) ? want : want.split(' ').filter(Boolean);
    return { file, args };
  }
  if (process.platform === 'win32') {
    const pwsh = onPath('pwsh.exe');
    return { file: pwsh || 'powershell.exe', args: ['-NoLogo'] };
  }
  return { file: process.env.SHELL || '/bin/sh', args: [] };
}

function cellStyle(c) {
  let s = '';
  if (c.isBold()) s += ';1';
  if (c.isDim()) s += ';2';
  if (c.isItalic()) s += ';3';
  if (c.isUnderline()) s += ';4';
  if (c.isBlink()) s += ';5';
  if (c.isInverse()) s += ';7';
  if (c.isInvisible()) s += ';8';
  if (c.isStrikethrough()) s += ';9';
  if (c.isFgRGB()) {
    const v = c.getFgColor();
    s += `;38;2;${(v >> 16) & 255};${(v >> 8) & 255};${v & 255}`;
  } else if (c.isFgPalette()) s += `;38;5;${c.getFgColor()}`;
  if (c.isBgRGB()) {
    const v = c.getBgColor();
    s += `;48;2;${(v >> 16) & 255};${(v >> 8) & 255};${v & 255}`;
  } else if (c.isBgPalette()) s += `;48;5;${c.getBgColor()}`;
  return s.slice(1);
}

export class TermSession {
  constructor({ cols, rows, cwd, onUpdate, onExit }) {
    const sh = defaultShell();
    this.shellName = path.basename(sh.file).replace(/\.exe$/i, '');
    this.title = '';
    this.cols = cols;
    this.rows = rows;
    this.exited = false;
    this.term = new Terminal({ cols, rows, scrollback: termPrefs.scrollback, allowProposedApi: true });
    this.proc = pty.spawn(sh.file, sh.args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Asciide', ASCIIDE: '1' },
    });
    this.proc.onData((d) => this.term.write(d, onUpdate));
    this.term.onData((d) => this.send(d)); // replies to the program's queries (cursor position etc.)
    this.term.onTitleChange((t) => {
      this.title = /\.exe$/i.test(t) ? '' : t; // Windows shells set the title to their own path
      onUpdate();
    });
    this.proc.onExit(({ exitCode }) => {
      this.exited = true;
      onExit(this, exitCode);
    });
    this.cell = this.term.buffer.active.getNullCell();
  }

  get label() {
    return this.shellName;
  }

  get appCursor() {
    return this.term.modes.applicationCursorKeysMode;
  }

  get scrolledBack() {
    const b = this.term.buffer.active;
    return b.baseY - b.viewportY;
  }

  send(data) {
    if (!this.exited && data) this.proc.write(data);
  }

  paste(text) {
    const body = text.replace(/\r?\n/g, '\r');
    this.send(this.term.modes.bracketedPasteMode ? `\x1b[200~${body}\x1b[201~` : body);
  }

  scrollLines(n) {
    this.term.scrollLines(n);
  }

  scroll(pages) {
    this.term.scrollPages(pages);
  }

  scrollToBottom() {
    this.term.scrollToBottom();
  }

  resize(cols, rows) {
    cols = Math.max(2, cols);
    rows = Math.max(1, rows);
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols;
    this.rows = rows;
    this.term.resize(cols, rows);
    if (!this.exited) {
      try {
        this.proc.resize(cols, rows);
      } catch {
        /* the shell may be exiting */
      }
    }
  }

  // Draw from buffer line `top` (default: what the shell shows). `mark`
  // may return a style for a cell (copy-mode selection).
  render(scr, r, top = this.term.buffer.active.viewportY, mark = null) {
    const buf = this.term.buffer.active;
    const cell = this.cell;
    const h = Math.min(r.h, this.rows);
    const w = Math.min(r.w, this.cols);
    for (let y = 0; y < h; y++) {
      const line = buf.getLine(top + y);
      if (!line) continue;
      for (let x = 0; x < w; x++) {
        line.getCell(x, cell);
        const cw = cell.getWidth();
        if (cw === 0) {
          scr.set(r.x + x, r.y + y, '', '');
          continue;
        }
        let ch = cell.getChars() || ' ';
        if (cw === 2 && x === w - 1) ch = ' '; // wide char cut by the pane edge
        scr.set(r.x + x, r.y + y, ch, (mark && mark(top + y, x)) || cellStyle(cell));
      }
    }
  }

  // Buffer access for copy mode.
  get lineCount() {
    return this.term.buffer.active.length;
  }

  get viewTop() {
    return this.term.buffer.active.viewportY;
  }

  lineText(y, from = 0, to = undefined) {
    const l = this.term.buffer.active.getLine(y);
    return l ? l.translateToString(true, from, to) : '';
  }

  isWrapped(y) {
    return !!this.term.buffer.active.getLine(y)?.isWrapped;
  }

  cursorPos() {
    const b = this.term.buffer.active;
    return { x: Math.min(b.cursorX, this.cols - 1), y: b.baseY + b.cursorY };
  }

  // Cursor position inside the pane, or null if hidden / scrolled away.
  cursor() {
    if (this.term._core?.coreService?.isCursorHidden) return null;
    const b = this.term.buffer.active;
    const y = b.baseY + b.cursorY - b.viewportY;
    if (y < 0 || y >= this.rows) return null;
    return { x: Math.min(b.cursorX, this.cols - 1), y };
  }

  kill() {
    if (!this.exited) {
      this.exited = true;
      try {
        this.proc.kill();
      } catch {
        /* already gone */
      }
    }
  }

  dispose() {
    this.kill();
    this.term.dispose();
  }
}
