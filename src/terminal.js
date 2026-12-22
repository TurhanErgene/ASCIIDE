import { env } from './env.js';
import fs from 'node:fs';
import path from 'node:path';
import xterm from '@xterm/headless';
import { shellCommand } from './run.js';
import { paneColors } from './theme.js';
import { truncate } from './width.js';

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
  // The library comes as one package per system. A copy installed on Windows
  // and started from WSL (through /mnt/c) only has the Windows one.
  const root = new URL('..', import.meta.url);
  const want = `node-pty-${process.platform}-${process.arch}`;
  let have = [];
  try {
    have = fs.readdirSync(new URL('node_modules/@lydell/', root)).filter((n) => n.startsWith('node-pty-'));
  } catch {
    /* not installed at all */
  }
  if (have.length && !have.includes(want))
    throw new Error(
      `this copy of Asciide was installed for another system (it has ${have.join(', ')}, this is ${process.platform}-${process.arch}).\n` +
        '     From WSL, install it inside Linux too: npm install -g asciide'
    );
  throw new Error('no terminal library found: run `npm install` in the Asciide folder');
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
  const hex = (v) => `#${v.toString(16).padStart(6, '0')}`;
  const fg = c.isFgRGB() ? hex(c.getFgColor()) : c.isFgPalette() ? c.getFgColor() : null;
  const bg = c.isBgRGB() ? hex(c.getBgColor()) : c.isBgPalette() ? c.getBgColor() : null;
  const col = paneColors(fg, bg);
  if (col) s += `;${col}`;
  return s.slice(1);
}

export class TermSession {
  // With `run` ({ name, cmd, dir }) it holds that command instead of a shell,
  // and stays when it ends; with `tool` ({ id, name, cmd }) a program to work in.
  constructor({ cols, rows, cwd, onUpdate, onExit, run = null, tool = null }) {
    const sh = run || tool ? shellCommand((run || tool).cmd) : defaultShell();
    this.run = run;
    this.tool = tool;
    this.onUpdate = onUpdate;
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
      cwd: run?.dir || cwd,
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
    if (this.run) return `${truncate(this.run.name, 24)}${this.exited ? (this.run.code === 0 ? ' ok' : ' !') : ''}`;
    return this.tool?.name || this.shellName;
  }

  // Does the program take pasted text as one piece?
  get bracketed() {
    return this.term.modes.bracketedPasteMode;
  }

  // What is on its screen now, scrolled back or not.
  screenLines() {
    const top = this.term.buffer.active.baseY;
    return Array.from({ length: this.rows }, (_, y) => this.lineText(top + y));
  }

  // Add a line of our own below the output, then call `then`.
  note(text, bad, then) {
    this.term.write('', () => {
      const nl = this.term.buffer.active.cursorX ? '\r\n' : '';
      this.term.write(`\x1b[0m${nl}\x1b[${bad ? 31 : 2}m${text}\x1b[0m`, then);
    });
  }

  // The output with wrapped lines joined.
  allLines() {
    const out = [];
    for (let y = 0; y < this.lineCount; y++) {
      if (this.isWrapped(y) && out.length) out[out.length - 1] += this.lineText(y);
      else out.push(this.lineText(y));
    }
    return out;
  }

  // On Windows the library keeps a thread and a pipe for a program that ended
  // by itself, until kill(). That also kills by process id, which may belong
  // to another program by now: without an id it only closes the console.
  release() {
    const agent = this.proc._agent;
    if (process.platform !== 'win32' || !agent || !('_innerPid' in agent)) return;
    agent._innerPid = 0;
    try {
      this.proc.kill();
    } catch {
      /* already closed */
    }
  }

  // Close the program; onExit still tells when it is gone.
  end() {
    if (this.exited) return;
    try {
      this.proc.kill();
    } catch {
      /* already gone */
    }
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
    this.send(this.bracketed ? `\x1b[200~${body}\x1b[201~` : body);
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
    if (this.exited) this.release();
    this.kill();
    this.term.dispose();
  }
}
