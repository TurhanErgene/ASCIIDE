import { env } from './env.js';
import fs from 'node:fs';
import path from 'node:path';
import xterm from '@xterm/headless';
import { shellCommand } from './run.js';
import { paneColors } from './theme.js';
import { truncate } from './width.js';
import { VERSION } from './update.js';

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

// What tells programs which terminal app they are in. Ours is Asciide; what the
// outer one left behind would make them use features that are not here.
const OUTER = /^(TERM_PROGRAM.*|TERM_SESSION_ID|LC_TERMINAL.*|ITERM_.*|KITTY_.*|WEZTERM_.*|GHOSTTY_.*|ALACRITTY_.*|KONSOLE_.*|VTE_VERSION|WT_SESSION|WT_PROFILE_ID)$/;
export function shellEnv(e = process.env) {
  const out = Object.fromEntries(Object.entries(e).filter(([k]) => !OUTER.test(k)));
  if (out.ASCIIDE_POOL) {
    delete out.ASCIIDE_POOL; // Asciide's own, see scan.js
    delete out.UV_THREADPOOL_SIZE;
  }
  return { ...out, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Asciide', TERM_PROGRAM_VERSION: VERSION, ASCIIDE: '1' };
}

// Claude Code tells its state in the title: "✳ ..." when it waits for the user,
// a turning circle (or dots, in older versions) while it works. Null: not it.
export function claudeState(title) {
  if (/^✳ /.test(title)) return 'waiting';
  return /^[◐◑◒◓\u2800-\u28ff] /.test(title) ? 'working' : null;
}

const SHELLS = /^-?(ba|z|fi|da|k|tc|c|nu|a)?sh$|^(nu|xonsh|elvish|pwsh|powershell|cmd)$/i;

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
  constructor({ cols, rows, cwd, onUpdate, onExit, run = null, tool = null, exactKeys = () => false, onWaiting = () => {} }) {
    const sh = run || tool ? shellCommand(run?.exec || (run || tool).cmd) : defaultShell();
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
      env: { ...shellEnv(), ...run?.env },
    });
    this.kittyKeys(exactKeys);
    this.proc.onData((d) => this.term.write(d, onUpdate));
    this.term.onData((d) => this.send(d)); // replies to the program's queries (cursor position etc.)
    this.term.onTitleChange((t) => {
      this.title = /\.exe$/i.test(t) ? '' : t; // Windows shells set the title to their own path
      this.watchClaude(onWaiting);
      onUpdate();
    });
    this.proc.onExit(({ exitCode }) => {
      this.exited = true;
      onExit(this, exitCode);
    });
    this.cell = this.term.buffer.active.getNullCell();
  }

  // The kitty keyboard protocol, as far as "tell keys apart" (flag 1). A
  // program asks whether it is there (CSI ? u); it is where the terminal
  // showing us has it too. The normal and the full screen keep their own.
  kittyKeys(exactKeys) {
    const stacks = { normal: [0], alternate: [0] };
    const now = () => stacks[this.term.buffer.active.type];
    const on = (prefix, f) => this.term.parser.registerCsiHandler({ prefix, final: 'u' }, (p) => (f(now(), p), true));
    on('?', (s) => exactKeys() && this.send(`\x1b[?${s.at(-1)}u`));
    on('>', (s, [flags]) => {
      s.push(flags & 1);
      if (s.length > 32) s.splice(1, 1);
    });
    on('<', (s, [n]) => {
      s.splice(Math.max(1, s.length - (n || 1)));
    });
    on('=', (s, [flags, how = 1]) => {
      const bit = flags & 1;
      s[s.length - 1] = how === 3 ? s.at(-1) & ~bit : how === 2 ? s.at(-1) | bit : bit;
    });
    this.keyStack = now;
  }

  // Did the program ask for exact keys?
  get kitty() {
    return this.keyStack().at(-1) === 1;
  }

  // Does the program draw the full screen (no history of ours to scroll)?
  get fullScreen() {
    return this.term.buffer.active.type === 'alternate';
  }

  // Does the program want to know about the mouse?
  get wantsMouse() {
    return !this.exited && this.term.modes.mouseTrackingMode !== 'none';
  }

  // Tell it about a mouse button (64 / 65: wheel up / down) at a cell.
  sendMouse(button, x, y, release = false) {
    x = Math.max(0, Math.min(this.cols - 1, x)) + 1;
    y = Math.max(0, Math.min(this.rows - 1, y)) + 1;
    const enc = this.term._core?.coreMouseService?.activeEncoding;
    if (enc !== 'DEFAULT') return this.send(`\x1b[<${button};${x};${y}${release ? 'm' : 'M'}`);
    if (x < 96 && y < 96) this.send(`\x1b[M${String.fromCharCode(32 + (release ? 3 : button), 32 + x, 32 + y)}`);
  }

  // The wheel over the pane: for the program if it takes the mouse, as arrow
  // keys if it only fills the screen (less, man), else through the output.
  // `arrows` is false on Windows, whose console may not tell us that a program
  // takes the mouse: arrows would then go through its history.
  wheel(dir, x, y, arrows = true) {
    if (this.wantsMouse) return this.sendMouse(dir < 0 ? 64 : 65, x, y);
    if (this.fullScreen && arrows) return this.send(`\x1b${this.appCursor ? 'O' : '['}${dir < 0 ? 'A' : 'B'}`.repeat(3));
    this.scrollLines(3 * dir);
  }

  // Call `tell` when Claude Code stops working: it is done, or has a question.
  // It may only be between two steps, so wait a moment first.
  watchClaude(tell) {
    const now = claudeState(this.title);
    if (now === this.claude) return;
    const was = this.claude;
    this.claude = now;
    if (now === 'working') this.stoppedWork = false;
    clearTimeout(this.waitTimer);
    if (now !== 'waiting' || (was !== 'working' && !this.stoppedWork)) return;
    this.stoppedWork = true;
    this.waitTimer = setTimeout(() => {
      this.stoppedWork = false;
      if (!this.exited) tell(this);
    }, 1000);
    this.waitTimer.unref?.();
  }

  // The program that closing the terminal would stop, or null for a shell at
  // its prompt. Windows does not name it, so there only some are known.
  get running() {
    if (this.exited) return null;
    if (this.claude) return 'Claude Code';
    if (this.run || this.tool) return (this.run || this.tool).name;
    if (process.platform === 'win32') return this.fullScreen ? 'a program' : null;
    let name = '';
    try {
      name = path.basename(this.proc.process || '');
    } catch {
      /* it is ending */
    }
    return !name || name.replace(/^-/, '') === this.shellName || SHELLS.test(name) ? null : name;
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
    clearTimeout(this.waitTimer);
    if (this.exited) this.release();
    this.kill();
    this.term.dispose();
  }
}
