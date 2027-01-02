import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Screen } from './screen.js';
import { createInputParser, encodeForPty, isOptionSign, keyLabel, optionSetting } from './input.js';
import { T, hasTruecolor, setColors } from './theme.js';
import { THEMES } from './themes.js';
import { box, inner, tabs } from './ui.js';
import { env } from './env.js';
import { Explorer } from './explorer.js';
import { Doc, editorPrefs, visCol } from './editor.js';
import { COACH_MIN_H, COACH_ROWS } from './learn.js';
import { asAlt, arrowsAreEsc, asArrow, asLineKey, lostKey, macColumns, macNames, macTerminal, optionSigns, readLayout } from './mackeys.js';
import { winMouseInput } from './winconsole.js';
import { TermSession, termPrefs } from './terminal.js';
import { configPath, ensureConfigFile, loadConfig, normalize, parseJsonc, saveEdit, setValue } from './config.js';
import { setHidden } from './explorer.js';
import { Palette } from './palette.js';
import { LineInput } from './lineinput.js';
import { SearchView } from './search.js';
import { CopyMode } from './copymode.js';
import { GitMarks, GitView, git, gitAsync } from './git.js';
import * as conflicts from './conflicts.js';
import * as gitops from './gitops.js';
import * as runner from './runner.js';
import * as debug from './debug.js';
import * as refs from './refs.js';
import * as symbols from './symbols.js';
import * as problems from './problems.js';
import * as fixes from './fixes.js';
import * as params from './params.js';
import * as history from './history.js';
import * as claude from './claude.js';
import { Keeper, bringBack } from './recover.js';
import * as replace from './replace.js';
import { pbcopy, usesPbcopy } from './pasteboard.js';
import { DIFF_LANG } from './highlight.js';
import * as keys from './keys.js';
import { COMMANDS, DEFAULT_BINDINGS, MAC_KEYS, MAC_STYLE, buildBindings, keyLabel as bindingLabel, lookup, lookupSecond, normalizeKey, pairsFrom, startsPair } from './keybindings.js';
import { Completion, keywordsFor, prefixAt, rank, wordsOf } from './complete.js';
import { DEFAULT_SERVERS, HOW_TO, LspClient, fileOf, findDefinition, findExecutable, kindName, languageId, uriOf } from './lsp.js';
import * as snippets from './snippets.js';
import * as wtkeys from './wtkeys.js';
import * as install from './install.js';
import { fileKey, listFiles, forgetFiles, gitBranch, sameFile, setSkipped } from './files.js';
import { strWidth, truncate } from './width.js';
import { addFile } from './recent.js';
import { formatterFor, mapCursor, runFormatter } from './format.js';
import { ABOUT, SecretMarks, pwnlsCommand, scan, scanStaged } from './pwnls.js';
import { VERSION, checkLatest, isNewer, newerVersion } from './update.js';
import { ENTER_SCREEN, LEAVE_SCREEN, MOUSE_OFF, MOUSE_ON } from './session.js';

export { VERSION };
const SLOTS = 9;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Where drawing goes while no terminal is attached to a session.
const NULL_OUT = { write() {}, columns: 80, rows: 24 };

// Global keys: Ctrl+Shift+<key>, or Alt+<key> wherever Ctrl+Shift can't get through.
// The letters come from the settings file ("keys").
// Prefixes that plain Ctrl+<key> must never trigger (Ctrl+D is too common),
// and the only letters where plain Ctrl may stand in for Ctrl+Shift.
const NO_LEGACY = new Set(['detach', 'search', 'git']);
const LEGACY_LETTERS = new Set(['t', 'e', 'o', 'q']);
const CHORDS = new Set(['terminal', 'window']);

// After the T or W prefix: a digit picks slot 1-9, these keys do the rest.
const cycleT = (d) => (a) => a.cycleTerminal(d);
const cycleW = (d) => (a) => a.cycleWindow(d);
const TERM_KEYS = {
  n: (a) => a.newTerminal(),
  x: (a) => a.closeTerminal(),
  m: (a) => a.toggleMax(),
  h: (a) => a.togglePanel(),
  t: (a) => a.focusTerminal(),
  enter: (a) => a.focusTerminal(),
  again: (a) => a.focusTerminal(),
  left: cycleT(-1), right: cycleT(1), '<': cycleT(-1), '>': cycleT(1), ',': cycleT(-1), '.': cycleT(1),
  '+': (a) => a.resizePanel(0.05), '=': (a) => a.resizePanel(0.05), '-': (a) => a.resizePanel(-0.05),
  up: (a) => a.resizePanel(0.05), down: (a) => a.resizePanel(-0.05),
  s: (a) => a.toggleTermSplit(), '|': (a) => a.toggleTermSplit(),
  c: (a) => a.enterCopyMode(), '[': (a) => a.enterCopyMode(),
  o: (a) => a.otherTermPane(), tab: (a) => a.otherTermPane(),
};
const WIN_KEYS = {
  x: (a) => a.closeWindow(),
  w: (a) => a.focusEditor(),
  enter: (a) => a.focusEditor(),
  again: (a) => a.focusEditor(),
  e: (a) => a.toggleExplorer(),
  s: (a) => a.toggleEditorSplit(), '|': (a) => a.toggleEditorSplit(),
  o: (a) => a.otherEditorPane(), tab: (a) => a.otherEditorPane(),
  left: cycleW(-1), right: cycleW(1), '<': cycleW(-1), '>': cycleW(1), ',': cycleW(-1), '.': cycleW(1),
};

const ART = [
  '    _     ____    ____  ___  ___  ____   _____ ',
  '   / \\   / ___|  / ___||_ _||_ _||  _ \\ | ____|',
  '  / _ \\  \\___ \\ | |     | |  | | | | | ||  _|  ',
  ' / ___ \\  ___) || |___  | |  | | | |_| || |___ ',
  '/_/   \\_\\|____/  \\____||___||___||____/ |_____|',
];
const SHORT_TAG = 'An IDE drawn in ASCII';
const TAGLINE = 'A n   I D E   d r a w n   i n   A S C I I';

const HELP = `Asciide ${VERSION} - keyboard reference
==================================

Global keys: Alt+<key> (works in every terminal), or Ctrl+Shift+<key>
where the terminal sends it

VS Code keys
  Ctrl+B         show / hide the sidebar      Ctrl+J    terminal: focus / hide
  Alt+1-9        go to editor window N        Ctrl+W    close the editor window
  Ctrl+PgUp/PgDn previous / next window (in a terminal: previous / next terminal)
  Ctrl+P         open a file by name          F1        command palette
  Ctrl+L         redraw the whole screen (if it ever looks broken)
  Alt+Left/Right move to the area in that direction: sidebar, editor,
                 terminal, or the other half of a split (Alt+Up/Down too,
                 outside the editor)

Editing (VS Code keys)
  Alt+Up/Down        move line(s)          Alt+Shift+Up/Down  copy line(s)
  Ctrl+Shift+K       delete line(s)        Ctrl+/             comment / uncomment
  Ctrl+K Ctrl+C      comment line(s)       Ctrl+K Ctrl+U      uncomment line(s)
  Ctrl+K Ctrl+K      delete line(s), for terminals that send Ctrl+Shift+K as
                     Ctrl+K. After Ctrl+K a plain C or U works too; Esc cancels
  Shift+Alt+F        format the file with the language's usual tool
                     (Prettier, Ruff, clang-format ...); it must be installed.
                     "formatOnSave": true in the settings does it on Ctrl+S
  Ctrl+D             select the word; each further press selects its next match
                     too, and typing then changes them all. Esc: one again
  Ctrl+F2            select every match at once (Ctrl+Shift+L too, where the
                     terminal sends it)
  "acd learn" in a terminal outside Asciide is a short game to practise the keys.
  Ctrl+K L           fold the block at the cursor, or open it (a click on the "|"
                     beside a line does the same)   Ctrl+K 0 all   Ctrl+K 9 none
  F9                 set a breakpoint: F5 then stops there (Python, Node)
                     F10 next line  F11 into  Shift+F11 out  Ctrl+K V values
  for, if, def ... and Tab   the whole block; Tab goes to the next place to
                     fill in, Esc ends that. F1 > "Insert a snippet" lists them
  F1 > "Help: List all key bindings" shows every key. To change one:
  F1 > "Settings: Change keys" (Ctrl+K Ctrl+S outside a shell), Enter on the
  command, press the new key, Enter.

Mouse
  Click to focus a pane, place the cursor or open a file. Double-click
  selects a word, triple-click a line. Drag to select:
  in a terminal the selection stays inside that terminal, is copied when
  you let go, and stays marked until the next key or click. Wheel scrolls.
  Shift+drag uses your terminal app's own selection. "mouse": false in the settings turns this off.

Updates
  acd update installs the newest release; it asks first. Asciide looks for one
  once a day, "updateCheck": false in the settings turns that off.
  A session keeps running the version it was started with. When Asciide has
  been updated since, the title bar says OLD VERSION: F1 > "Restart" starts
  the session again with your files, unsaved text and layout. The shells are
  new ones, so programs running in them stop.

Completion
  Typing 2 letters of a word lists matches: words from the open files and
  the language's keywords, plus a language server's suggestions when one is
  installed (Python: pyright or pylsp). Up/Down pick, Tab or Enter accept,
  Esc closes, Alt+/ asks for it. Errors from the server show as E / W in the
  gutter, and the message in the status bar when the cursor is on that line.

Functions and classes
  Alt+J (or Ctrl+K J) lists the ones in the open file. Type part of a name,
  Enter goes there, Shift+F12 comes back. Tab lists those of the whole project.
  A name in a class is found as Class.name too. In the open file the list comes
  from the language server when there is one, otherwise from the text.

Errors (they come from a language server)
  Ctrl+K X       list all errors and warnings; type to filter, Enter goes there.
                 Most servers only report the files you have opened
  F8 / Shift+F8  go to the next / previous one, through all files
  Ctrl+K .       quick fix: what the server offers for the error at the cursor.
                 For a name Python does not know, also the import it needs, from
                 this project or Python's own library

Parameters
  "(" and "," in a call show what it takes, with the current part marked. Esc
  closes it, Ctrl+K Space asks for it. Without a language server it is found
  when a file that is open defines the function.

Definitions
  F12 goes to where the word under the cursor is defined, Shift+F12 back.
  With a language server it finds them in every file; without one, in the
  open files ("def name", "function name", "class name", "name = ...").
  Ctrl+K Ctrl+I shows what the language server knows about the word.
  Shift+Alt+F12 (or Ctrl+K R) lists every use of the word; Enter goes there,
  F4 / Shift+F4 step through them. Without a language server it looks for the
  same word as text.
  F2 renames the word in every file: it lists the changes first, and Enter on
  the top line makes them. Without a language server only in the open file.
  F1 > "Undo the last rename" takes it back in all files.

Run and build
  F5             run the project or the open file, in a separate terminal.
                 Unsaved files are saved first. With several things to run
                 (npm scripts, make targets, cargo, go, the open file) it asks
                 once and remembers the answer for the folder.
  Shift+F5       stop it               Ctrl+F5   choose again, or type a command
  F4 / Shift+F4  go to the next / previous place in your files that the output
                 names, such as an error; after a search, in the results
  In a shell F5 goes to the shell.

Claude Code
  Ctrl+K A       (outside a shell) opens your own Claude Code in a terminal and
                 puts the selected lines, or the file, into its prompt. Write
                 the question and press Enter; nothing is sent before that.
                 It asks before it changes a file, and open windows show the
                 change. Unsaved files are saved first. It must be installed.
                 When it is done or asks something while you are elsewhere,
                 the status bar says so and its tab shows (!).

  {terminal}  then 1-9    go to terminal N (an empty slot starts a new shell)
     then n      new terminal          then x    close terminal (asks if
                                       something runs in it)
     then m      maximize panel        then h    show / hide panel
     then < >    previous / next       then t    focus terminal
     then + -    taller / shorter panel
     then s      split: a second shell side by side   then o / Tab  other half
     then c      copy mode: move through the output, select, copy (see below)
  {window}  then 1-9    go to window N
     then x      close window          then < >  previous / next
     then w      focus editor          then e    focus explorer
     then s      split the editor in two              then o / Tab  other half
  {explorer}              explorer (press again to go back)
  {open}              open a file by name (fuzzy search)
  {search}              search in every file; F4 / Shift+F4 step through results
         then Tab    replace in every file: shows each change first
  {git}              git: changed files, diffs, stage, commit (press again to go back)
  {palette}              command palette
  {detach}              detach: leave everything running, come back with "acd"
  {quit}              quit ({quit} again or y to confirm)
  Esc            cancel a pending {terminal} / {window}
  Ctrl+K and then the letter does the same as Alt with it, outside a shell and
  except for O (Ctrl+O): Ctrl+K W 2 goes to window 2. Nothing to set on a Mac.

Explorer
  Up/Down j/k    move                  Right/l   expand / open
  Left/h         collapse / parent     Enter     open file, toggle folder
  a              new file (end with / for a folder)
  r / F2         rename                d / Del   delete (asks first)
  y              copy path             R         refresh
  Letters at the right are git's: M changed, A added (staged), ? new,
  R renamed, U conflict; * marks a folder with changes inside. A red ! is a
  secret that git has or would commit (needs pwnls: F1 > Scan for secrets).

Git ({git})
  Up/Down j/k    move                  Enter / d  show the diff in a window
  Space          stage / unstage       s / u      stage / unstage
  S / U          stage / unstage all   c          commit (asks for a message)
  o              open the file         r          refresh
  p              pull                  P          push (asks to publish a new branch)
  f              fetch: look for news  b          switch branch, or make one
  z              stash the changes     Z          bring a stash back
  l              history: all commits  h          history of the selected file
  Conflicts come first in the list. Enter goes through them in the file: m keeps
  yours, t theirs, b both, n / p next and previous, Ctrl+Z takes a choice back.
  Then it saves the file and marks it resolved; c commits the merge. In the
  editor Ctrl+K M does the same. < and > next to the text show the two versions.
  When you and the server both have new commits, p asks: merge or rebase.
  Nothing is ever force-pushed. Files with unsaved text stop a pull, a switch
  and a stash. A login git needs has to be given once in a terminal.
  In a history, type to filter by message, name or number; Enter shows what
  the commit changed. In the editor:
  Ctrl+K H       history of the open file, followed through renames
  Ctrl+K B       who last changed each line, and when; again turns it off
  Ctrl+K O       show the commit that last changed the line of the cursor
  Git does not trust a repository that another user owns, such as one in WSL
  opened from Windows. Asciide asks whether you do; t in the git view again.

Unsaved text
  A copy of it is kept while you type. After a crash or a power cut, opening
  the folder again brings it back, still unsaved. "keepUnsaved": false in the
  settings turns that off.

Editor windows
  Ctrl+S save    Ctrl+Z undo    Ctrl+Y redo    Tab / Shift+Tab indent
  Shift+arrows select    Ctrl+A all    Ctrl+C / X / V copy, cut, paste
  Ctrl+Shift+Up/Down select 5 lines at a time    Shift+PgUp/PgDn a page
  (Windows Terminal keeps Ctrl+Shift+Up/Down: F1 > "Keys that Windows Terminal keeps")
  A bracket or quote brings its closing one; "closeBrackets": false stops that
  Ctrl+Backspace / Ctrl+Delete a word    Ctrl+Enter a new line below, + Shift above
  Ctrl+F find (Enter / Down next, Up previous)    F3 / Shift+F3 again
  Ctrl+R replace: y / n for each match, a for all the rest. With several lines
  selected, only in them. Alt+C in find and replace: capitals always count
  Ctrl+G go to line (line or line:col), or +50 / -50 to move that far
  Alt+PgUp/PgDn 20 lines ("jumpLines" in the settings); with Shift selects
  Ctrl+Left/Right by word    Ctrl+Home/End top/bottom    PgUp/PgDn page
  Copy also goes to your computer's clipboard (OSC 52), even over SSH.

Terminals
  Every key goes to the shell.   Shift+PgUp / Shift+PgDn scrollback.

Copy mode ({terminal} then c): the terminal stops following the shell
  arrows hjkl  move       PgUp/PgDn  page        g / G  top / bottom
  w / b        by word    0 / $      line start / end
  v or Space   select     V          select whole lines   Shift+arrows too
  Ctrl+Shift+Up/Down      select 5 lines at a time
  y or Enter   copy and leave (also to your computer's clipboard)
  / text       search up (older)     n / N   next up / next down
  q or Esc     leave

Settings
  Command palette > "Settings: Open settings file" ({path}).
  Saving it applies the changes at once: shell, key letters, tab size,
  colours, panel height, hidden names.
  Command palette > "Settings: Choose colour theme" (Ctrl+K Ctrl+T outside a
  shell) previews each theme as you move; Enter keeps it, Esc goes back.

On a Mac
  Alt is the option key, marked alt, option or both. With
  one of Asciide's letters it works as Alt, though it would type a sign; "optionKeys": false in the settings lets it type.
  A letter whose Option key waits for the next one (an accent) cannot: press
  Ctrl+K and then the letter (in a shell: Ctrl+T for terminals, F1 for the
  rest). In a shell Alt+Left / Right go by word, elsewhere they move the
  focus. Or make Option always Alt; it then types no signs at all, such as @
  or [ on some keyboards:
  Terminal: Settings > Profiles > Keyboard > Use Option as Meta key.
  iTerm2: Settings > Profiles > Keys > Left Option key: Esc+.
  Apple's Terminal does not pass on every key. There, Ctrl+K then Up / Down
  moves the line, Ctrl+K then PgUp / PgDn moves 20 lines, and Alt+{terminal} or
  Alt+{window} then < > goes to the previous or next one.
  F1 to F12 need fn on most MacBooks. fn+Up / fn+Down are Page Up / Page Down,
  which a full-size keyboard has as keys; fn+Left / fn+Right are Home / End.

Why Alt?
  Most terminal apps (Windows Terminal, GNOME Terminal, kitty, ...) keep
  Ctrl+Shift+T and Ctrl+Shift+W for their own tabs, and terminals built on
  xterm.js (VS Code, browser and app-embedded terminals) send nothing at all
  for Ctrl+Shift+<letter>, so Asciide never sees them. Use Alt+<key>, or unbind
  those keys in your terminal's settings. "acd keys" shows which of Asciide's
  keys a terminal lets through.
  Ctrl+T starts the terminal keys as well. In a shell, a key that is not a
  terminal command goes on to the shell together with the Ctrl+T.
`;

// Split rect r in two side by side when sp is set and there is room. `cur`
// is the half holding the focused pane.
function splitRects(r, sp, minW) {
  if (!r || !sp || r.w < minW * 2) return { cur: r, other: null };
  const lw = Math.floor(r.w / 2);
  const left = { x: r.x, y: r.y, w: lw, h: r.h };
  const right = { x: r.x + lw, y: r.y, w: r.w - lw, h: r.h };
  return sp.right ? { cur: right, other: left } : { cur: left, other: right };
}
const ED_MIN = 24;
const TERM_MIN = 20;

// Markup for key hints in the status bar: K('x') renders highlighted.
const K = (s) => `\u0001${s}\u0002`;

function whoLabel(cwd) {
  let user = 'user';
  try {
    user = os.userInfo().username;
  } catch {
    /* some containers have no passwd entry */
  }
  const home = os.homedir();
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const dir = home && norm(cwd).startsWith(norm(home)) ? '~' + cwd.slice(home.length) : cwd;
  return `${user}@${os.hostname().replace(/\.(local|lan|home|localdomain)$/i, '')}  ${dir.replace(/\\/g, '/')}`;
}

export class App {
  constructor({ cwd, input = process.stdin, output = process.stdout, session = null }) {
    this.cwd = cwd;
    this.input = input;
    this.output = output || NULL_OUT;
    this.attached = !!output; // is a real terminal showing us?
    this.old = false; // the code on disk is newer than the code we run
    this.session = session; // { name, detach() } when running as a background session
    this.onExit = null; // replaces process.exit (the session server uses it)
    this.scr = new Screen((s) => this.output.write(s));
    this.explorer = new Explorer(cwd);
    // Follow changes made outside Asciide (another program, the shell): re-read
    // the open folders every 2 s while the explorer is on screen.
    this.watchTimer = setInterval(() => this.safe(() => this.autoRefresh()), 2000);
    this.watchTimer.unref?.();
    this.terms = new Array(SLOTS).fill(null);
    this.termIdx = 0;
    this.wins = new Array(SLOTS).fill(null);
    this.winIdx = 0;
    this.focus = 'terminal';
    this.prevFocus = 'editor';
    this.sidebar = true;
    this.panel = true;
    this.panelMax = false;
    this.chord = null; // pending T / W prefix
    this.pair = null; // first key of a pending pair such as Ctrl+K Ctrl+C
    this.palette = null;
    this.prompt = null;
    this.textIn = null; // one-line input in the status bar
    this.search = null; // search-in-files view (kept, so F4 can step through results)
    this.searchOpen = false;
    this.places = []; // what the output of a run (F5) points at, for F4
    this.placeAt = -1;
    this.lastRun = null;
    this.stepIn = 'search'; // what F4 steps through: 'search' | 'run' | 'refs'
    this.refs = null; // { word, list, at } of the last "find every use"
    this.renamed = null; // the last rename or replace in files, to undo it
    this.replaced = null; // { q, to } of the last replace in a file
    this.copy = null; // CopyMode of the focused terminal
    this.comp = null; // open completion list in the editor
    this.hover = null; // { doc, cy, cx, lines } shown under the cursor
    this.problems = new Map(); // what language servers report, see problems.js
    this.sig = null; // the parameter hint on screen, see params.js
    this.jumps = [];
    this.breaks = new Map(); // breakpoints per file (debug.js)
    this.dbg = null; // the program being debugged // where F12 jumped from: { file, cy, cx }
    this.lsps = new Map(); // language id -> LspClient, or null when none runs
    this.lspTimer = null;
    this.sideView = 'explorer'; // what the sidebar shows: 'explorer' | 'git'
    this.git = new GitView(cwd);
    this.explorer.marks = new GitMarks(cwd, () => {
      this.requestRender();
      this.markSecrets();
    });
    this.clip = null; // { text, line }
    this.lastSearch = '';
    this.panelRatio = 0.4;
    // Side-by-side splits. `other` is the slot shown in the unfocused half;
    // `right` says whether the focused one (termIdx / winIdx) is on the right.
    this.panes = { editor: null, term: null };
    this.branch = { at: 0, name: null };
    this.note = null;
    this.kbd = 'detecting'; // 'kitty' when Ctrl+Shift is reported exactly, else 'legacy'
    this.renderTimer = null;
    this.lastRender = 0;
    this.exiting = false;
    this.keeper = null; // keeps copies of unsaved text (recover.js)
    this.news = null; // what bringing them back has to say, once somebody looks
    this.who = whoLabel(cwd);
    this.cfg = null;
    this.truecolor = hasTruecolor(); // of the terminal showing us
    this.prefix = {};
    this.mac = false; // is the keyboard a Mac's?
    this.macApp = null; // the terminal app on it
    this.keyLayout = null; // what Option types on it (mackeys.js)
    this.optionMap = null;
    this.escArrows = true; // does its terminal send Option+Right as ESC f?
    this.metaSeen = false; // Option arrives as Alt here
    const msg = this.applyConfig(loadConfig(), true);
    if (msg) this.flash(msg);
    this.coach = null; // gives the tasks in `acd learn` (learn.js)
    this.keylog = env('_KEYLOG') || null; // debug: append every parsed key to this file
  }

  // ---------------------------------------------------------------- lifecycle

  // Run in this process, drawing straight to our own terminal.
  start() {
    this.input.setRawMode(true);
    if (this.cfg?.mouse !== false) winMouseInput();
    this.input.setEncoding('utf8');
    this.input.on('data', (d) => this.feed(d));
    this.input.resume();
    this.output.on('resize', () => this.safe(() => this.resize(this.output.columns, this.output.rows)));
    process.on('SIGHUP', () => this.exit(0));
    process.on('SIGTERM', () => this.exit(0));
    process.on('uncaughtException', (e) => this.crash(e));
    this.boot(this.output.columns, this.output.rows);
    this.bringBack();
    this.attachTTY(this.output);
  }

  // Create the first shell. Works with or without a terminal attached.
  boot(cols = 80, rows = 24) {
    this.parser = createInputParser((k) => this.safe(() => this.onKey(k)));
    this.scr.resize(cols || 80, rows || 24);
    this.newTerminal(0);
    this.keeper = new Keeper(this);
  }

  // Unsaved text that a crash or a power cut left behind in this folder.
  bringBack() {
    try {
      this.news = bringBack(this);
    } catch (e) {
      this.news = `! could not bring unsaved text back from ${this.keeper.dir}: ${e.message}`;
    }
  }

  feed(d) {
    this.parser?.feed(d);
  }

  // A terminal starts showing us: take over its screen and redraw everything.
  attachTTY(out) {
    this.parser?.destroy();
    this.parser = createInputParser((k) => this.safe(() => this.onKey(k)));
    this.output = out;
    this.attached = true;
    this.chord = null;
    this.pair = null;
    out.write(ENTER_SCREEN + (this.cfg?.mouse === false ? '' : MOUSE_ON));
    this.kbd = 'detecting';
    this.useMac(out.mac ?? macTerminal());
    this.truecolor = out.truecolor ?? hasTruecolor();
    this.scr.cursorSent = null;
    this.setTheme(this.theme);
    this.scr.resize(out.columns || 80, out.rows || 24);
    this.renderNow();
    this.explorer.marks.poll(true).then(() => this.markSecrets());
    this.checkCode(true);
    this.checkUpdate();
    if (this.news) this.flash(this.news, 20000);
    this.news = null;
    clearTimeout(this.detectTimer);
    this.detectTimer = setTimeout(() => {
      if (this.kbd === 'detecting') {
        this.kbd = 'legacy';
        this.requestRender();
      }
    }, 1500);
  }

  // `mac` is the terminal app on a Mac, or false. Learn what Option types there.
  useMac(mac) {
    this.mac = !!mac;
    this.macApp = mac || null;
    this.escArrows = arrowsAreEsc(mac);
    this.metaSeen = false;
    this.applyKeys(); // "macStyle" is only for a Mac's keyboard
    if (mac) readLayout().then((l) => l && this.setLayout(l));
  }

  setLayout(l) {
    this.keyLayout = l;
    this.optionMap = l && this.cfg.optionKeys !== false ? optionSigns(l, this.cfg.optionKeys === true) : null;
  }

  // The terminal goes away; shells and windows keep running.
  detachTTY() {
    if (!this.attached) return;
    try {
      this.output.write(this.scr.resetCursor() + LEAVE_SCREEN);
    } catch {
      /* connection already gone */
    }
    this.output = NULL_OUT;
    this.attached = false;
    this.endDrag();
    this.chord = null;
    this.pair = null;
    if (this.prompt && this.curDoc()) this.curDoc().search = ''; // it may have been asking about a match
    this.prompt = null;
  }

  detach() {
    if (!this.session) return this.flash('! Asciide runs without a session here (--no-server), so there is nothing to detach from');
    this.session.detach();
  }

  safe(fn) {
    try {
      fn();
    } catch (e) {
      this.crash(e);
    }
  }

  // Draw every cell again, for when something else scribbled on the screen.
  repaint() {
    this.scr.resize(this.scr.cols, this.scr.rows);
    this.renderNow();
  }

  resize(cols = this.output.columns, rows = this.output.rows) {
    this.scr.resize(cols || 80, rows || 24);
    this.renderNow();
  }

  restore() {
    this.parser?.destroy();
    if (this.attached) {
      try {
        this.output.write(this.scr.resetCursor() + LEAVE_SCREEN);
      } catch {
        /* terminal already gone */
      }
    }
    try {
      this.input?.setRawMode?.(false);
    } catch {
      /* not a TTY any more */
    }
  }

  // After an update a running session keeps its old code: say so, once when
  // it is noticed or on coming back, and in the title bar all the time.
  checkCode(remind = false) {
    const was = this.old;
    this.old = !!this.session?.isOld?.();
    if (this.old && (!was || remind)) this.flash('Asciide was updated, this session still runs the old version   F1 > Restart');
    if (this.old !== was) this.requestRender();
  }

  // A newer release: said once per version, when somebody opens this session.
  // newerVersion() itself asks GitHub at most once a day.
  async checkUpdate() {
    const v = await newerVersion(this.cfg).catch(() => null);
    if (!v || this.old || this.exiting || this.toldUpdate === v) return;
    this.toldUpdate = v;
    this.flash(`Asciide ${v} is out (this is ${VERSION})   run: acd update`, 12000);
    this.requestRender();
  }

  // The same, asked for by the user.
  async askUpdate() {
    this.flash('asking GitHub for the latest version ...');
    try {
      const { version } = await checkLatest({ force: true });
      this.flash(version && isNewer(version, VERSION) ? `Asciide ${version} is out (this is ${VERSION})   run: acd update` : `Asciide ${VERSION} is the newest version`);
    } catch (e) {
      this.flash(`! could not ask GitHub: ${e.cause?.code || e.message}`);
    }
    this.requestRender();
  }

  autoRefresh() {
    if (this.attached) this.checkCode();
    if (this.attached) this.followDisk();
    if (!this.attached || !this.sidebar || this.sideView === 'git' || this.textIn) return;
    this.explorer.marks.poll();
    if (this.explorer.refresh()) {
      forgetFiles();
      this.requestRender();
    }
  }

  // Show in the windows what another program (a formatter in a shell, Claude
  // Code) wrote to their files. Ctrl+Z brings the old text back.
  followDisk() {
    if (this.git.busy) return; // git's own jobs do this when they are done
    const docs = this.wins.filter((d) => d?.file && d.movedOn());
    if (!docs.length) return;
    const kept = gitops.reload(this, docs);
    if (kept) this.flash(`! ${kept} changed on disk too; your unsaved text was kept, saving replaces the other`, 8000);
    this.requestRender();
  }

  // `discard` when the user agreed to lose unsaved text; otherwise (the
  // terminal was closed, the computer shuts down) it is kept.
  exit(code = 0, { discard = false } = {}) {
    if (this.exiting) return;
    this.exiting = true;
    this.keeper?.close({ discard });
    clearInterval(this.watchTimer);
    debug.end(this);
    for (const t of this.terms) t?.kill();
    for (const c of this.lsps.values()) c?.proc.kill();
    this.restore();
    (this.onExit || process.exit)(code);
  }

  crash(e) {
    if (this.exiting) return;
    this.exiting = true;
    this.keeper?.close();
    for (const t of this.terms) t?.kill();
    this.restore();
    process.stderr.write(`acd crashed: ${e?.stack || e}\n${this.keeper?.kept.size ? 'Your unsaved text is kept: open the folder again to get it back.\n' : ''}`);
    (this.onExit || process.exit)(1);
  }

  // ---------------------------------------------------------------- keys

  onKey(k) {
    if (this.keylog) {
      const { name, ctrl, alt, shift, legacy, enhanced, raw } = k;
      fs.appendFileSync(this.keylog, JSON.stringify({ name, ctrl, alt, shift, legacy, enhanced, raw, kbd: this.kbd }) + '\n');
    }
    if (k.response) return this.onResponse(k);
    if (this.mac) k = this.macKey(k);
    if (this.coach?.onKey(k)) return this.requestRender();
    if (k.name === 'mouse') {
      this.onMouse(k.mouse);
      return this.requestRender();
    }
    if (this.textIn) {
      const ti = this.textIn;
      if (!ti.onKey?.(k)) {
        const r = ti.line.handleKey(k);
        if (r === 'submit') {
          this.textIn = null;
          ti.onSubmit?.(ti.line.value);
        } else if (r === 'cancel') {
          this.textIn = null;
          ti.onCancel?.();
        } else if (r === 'change') ti.onChange?.(ti.line.value);
      }
    } else if (this.prompt) {
      if (this.prompt.onKey(k)) this.prompt = null;
    } else if (this.searchOpen) {
      const r = this.search.handleKey(k);
      if (r?.close) {
        this.searchOpen = false;
        if (r.open) this.openResult(r.open);
      } else if (r?.replace) replace.replaceAll(this);
    } else if (this.palette) {
      const r = this.palette.handleKey(k);
      if (r?.close) {
        this.palette = null;
        r.run?.run();
      }
    } else if (this.chord) {
      this.onChordKey(k);
    } else if (this.pair) {
      this.onSecondKey(k);
    } else {
      const word = this.wordKey(k);
      if (this.askMacStyle(k)) return this.requestRender();
      if (word) this.routeKey(word);
      else if (!this.vscodeKey(k)) {
        const p = this.matchPrefix(k);
        if (p) this.onPrefix(p);
        else this.routeKey(k);
      }
      if (process.platform === 'darwin') this.optionHint(k);
    }
    this.coach?.tick();
    this.requestRender();
  }

  // What a key of a Mac's keyboard means: a sign typed with Option is Alt with
  // the letter where that does something, and ESC b / f are Option with an arrow.
  macKey(k) {
    const line = asLineKey(k, this.kbd === 'kitty');
    if (line) return line;
    if (this.textIn || this.searchOpen || this.palette) return k;
    const arrow = this.escArrows && asArrow(k);
    // With Option set to be Alt, ESC f can be Alt+F too; a shell gets the word key.
    if (arrow) return this.metaSeen && !this.inShell() && !this.prompt ? k : arrow;
    if (k.alt && k.raw.length === 2 && /[a-z]/.test(k.raw[1])) this.metaSeen = true;
    const alt = asAlt(this.optionMap, k);
    if (!alt || this.pair) return k;
    return this.prompt || lookup(this.bindings, alt) || !alt.shift && this.matchPrefix(alt) ? alt : k;
  }

  // Option+Left / Right in a shell on a Mac go by word, as everywhere there,
  // unless the user bound them.
  wordKey(k) {
    if (!this.mac || !this.inShell() || !k.alt || k.ctrl || k.shift || !['left', 'right'].includes(k.name)) return null;
    if (Object.keys(this.cfg.keybindings || {}).some((s) => normalizeKey(s) === `alt+${k.name}`)) return null;
    return { ...k, raw: k.name === 'left' ? '\x1bb' : '\x1bf' };
  }

  // Option+Left / Right in the editor go by word in every other Mac app. The
  // first time one is pressed there, ask which way it should be here.
  askMacStyle(k) {
    if (!this.mac || this.cfg.macStyle !== null || this.askedStyle || this.coach) return false;
    if (this.focus !== 'editor' || !this.curDoc() || !k.alt || k.ctrl || !['left', 'right'].includes(k.name)) return false;
    if (Object.keys(this.cfg.keybindings || {}).some((s) => normalizeKey(s) === `alt+${k.name}`)) return false;
    this.askedStyle = true;
    this.ask('Option+Left / Right: go by word, as in other Mac apps?   y yes   n no, to the next pane   (F1 changes it later)', (a) => {
      if (a.name === 'y' || a.name === 'n') this.setMacStyle(a.name === 'y');
      if (!['y', 'n', 'escape'].includes(a.name)) return false;
      this.prompt = null;
      this.onKey(k); // now do what was pressed
      return true;
    });
    return true;
  }

  setMacStyle(on) {
    const err = this.editSettings((text) => setValue(text, 'macStyle', on));
    if (err) return this.flash(`! not changed: ${err}`, 8000);
    this.cfg.macStyle = on;
    this.applyKeys();
    this.flash(on ? 'Mac style: Option+arrows by word, Ctrl+A / Ctrl+E start / end of the line, Alt+A selects all' : 'Option+arrows go to the next pane', 8000);
  }

  // Said once: Option+T that types a sign leaves a new Mac user with no keys.
  optionHint(k) {
    const typing = this.textIn || this.searchOpen || this.palette || this.focus === 'terminal' || this.focus === 'editor' && this.curDoc();
    if (this.optionMap || this.toldOption || k.ctrl || k.alt || !isOptionSign(k.ch, typing)) return;
    this.toldOption = true;
    this.flash(`Option types signs here: press Ctrl+K, then the letter. Or make it Alt: ${optionSetting()}`, 15000);
  }

  // VS Code's keys, where they get through a terminal. Ctrl+B and Ctrl+J work
  // even in a shell, as in VS Code; the rest leave a shell its own keys.
  // Key bindings from keybindings.js and the settings. True when a key ran
  // a command.
  vscodeKey(k) {
    if (!this.bindings) return false;
    if (!this.inShell()) {
      this.pair = startsPair(this.bindings, k, (cmds) => this.applies(cmds));
      if (this.pair) {
        this.comp = null;
        return true;
      }
    }
    const cmds = lookup(this.bindings, k);
    if (!cmds) return false;
    for (const name of cmds) {
      if (!this.bindingApplies(COMMANDS[name].when)) continue;
      this.runCommand(name);
      // Ctrl+L also reaches a shell, so it can clear itself.
      return !(name === 'view.redraw' && this.inShell());
    }
    return false;
  }

  // The key after the first of a pair. One that is not bound cancels the pair
  // and does nothing else.
  onSecondKey(k) {
    const first = this.pair;
    this.pair = null;
    const cmds = lookupSecond(this.bindings, first, k);
    const name = cmds?.find((c) => this.bindingApplies(COMMANDS[c].when));
    if (name) return this.runCommand(name);
    const what = !cmds && this.afterCtrlK(first).find((w) => !k.ctrl && !k.alt && this.key(w).toLowerCase() === k.name);
    if (what) return this.onPrefix({ what });
    if (cmds?.some((c) => COMMANDS[c].when === 'editor')) {
      const what = COMMANDS[cmds[0]].label;
      return this.flash(`${bindingLabel(first)} then ${keyLabel(k)} works in a file: ${this.curDoc() ? 'go to the editor' : `open one with Alt+${this.key('open')}`} first   (${what[0].toLowerCase()}${what.slice(1)})`, 6000);
    }
    if (k.name === 'escape') return;
    this.flash(`${bindingLabel(first)} then ${keyLabel(k)}: nothing bound to that`);
  }

  // Ctrl+K then a letter does what Alt with that letter does, for keyboards
  // whose Alt (Option on a Mac) types signs. Key bindings come first.
  afterCtrlK(first) {
    if (first !== 'ctrl+k') return [];
    return Object.entries(this.prefix).filter(([l]) => !this.bindings.has(`ctrl+k ${l}`)).map(([, what]) => what);
  }

  applies(cmds) {
    return cmds.some((c) => this.bindingApplies(COMMANDS[c].when));
  }

  bindingApplies(when) {
    const inEditor = this.focus === 'editor' && !!this.curDoc();
    if (when === 'editor') return inEditor;
    if (when === 'notEditor') return !inEditor;
    if (when === 'noShell') return !this.inShell();
    if (when === 'run') return !this.inShell() || !!this.curTerm().run;
    if (when === 'paused') return !!debug.paused(this) && (!this.inShell() || !!this.curTerm().run);
    return true;
  }

  runCommand(name) {
    const d = this.curDoc();
    const ed = (f) => {
      if (!name.endsWith('Match') && !name.endsWith('Matches')) d.extra = []; // the rest work on one cursor
      const msg = f(d);
      if (d.blocked) this.flash('! this window is read-only');
      else if (msg) this.flash(msg);
      this.lspTouch(d);
    };
    const go = name.startsWith('window.goto') ? Number(name.slice(11)) : 0;
    if (go) return this.selectWindow(go - 1);
    switch (name) {
      case 'view.toggleSidebar': return this.toggleSidebar();
      case 'view.toggleTerminal':
        if (this.panel && this.focus !== 'terminal' && this.curTerm()) return this.focusTerminal();
        return this.togglePanel();
      case 'view.redraw': return this.repaint();
      case 'view.commandPalette': return void (this.palette = new Palette(this.commands()));
      case 'view.theme': return this.chooseTheme();
      case 'view.keys': return this.showKeys();
      case 'view.changeKeys': return keys.open(this);
      case 'view.next':
      case 'view.previous': {
        const dir = name === 'view.next' ? 1 : -1;
        return this.focus === 'terminal' && !this.copy ? this.cycleTerminal(dir) : this.cycleWindow(dir);
      }
      case 'focus.left': return this.moveFocus('left');
      case 'focus.right': return this.moveFocus('right');
      case 'focus.up': return this.moveFocus('up');
      case 'focus.down': return this.moveFocus('down');
      case 'file.quickOpen': return this.quickOpen();
      case 'go.symbol': return symbols.inFile(this);
      case 'errors.list': return problems.list(this);
      case 'errors.next': return problems.step(this, 1);
      case 'errors.previous': return problems.step(this, -1);
      case 'editor.fix': return void fixes.show(this, d);
      case 'editor.parameters': return params.show(this, d, { asked: true });
      case 'run.start': return runner.start(this);
      case 'debug.breakpoint': return debug.toggle(this, d);
      case 'debug.next':
      case 'debug.into':
      case 'debug.out': return debug.go(this, name.slice(6));
      case 'debug.values': return debug.values(this);
      case 'run.stop': return runner.stop(this);
      case 'run.choose': return runner.pick(this);
      case 'window.close': return this.closeWindow();
      case 'editor.moveLineUp': return ed((x) => x.moveLines(-1));
      case 'editor.moveLineDown': return ed((x) => x.moveLines(1));
      case 'editor.copyLineUp': return ed((x) => x.copyLines(-1));
      case 'editor.copyLineDown': return ed((x) => x.copyLines(1));
      case 'editor.deleteLine': return ed((x) => x.deleteLines());
      case 'editor.toggleComment': return ed((x) => x.comment());
      case 'editor.addComment': return ed((x) => x.comment('add'));
      case 'editor.removeComment': return ed((x) => x.comment('remove'));
      case 'editor.selectNextMatch': return ed((x) => x.selectNextMatch());
      case 'editor.selectAllMatches': return ed((x) => x.selectAllMatches());
      case 'editor.wordLeft':
      case 'editor.wordRight':
      case 'editor.lineStart':
      case 'editor.lineEnd': {
        this.comp = null;
        const [to, ctrl] = { wordLeft: ['left', true], wordRight: ['right', true], lineStart: ['home', false], lineEnd: ['end', false] }[name.slice(7)];
        return ed((x) => x.handleKey({ name: to, ctrl, alt: false, shift: false, raw: '' }, this.editorPageH()));
      }
      case 'editor.selectWordLeft':
      case 'editor.selectWordRight':
        this.comp = null;
        return ed((x) => x.handleKey({ name: name.slice(17).toLowerCase(), ctrl: true, alt: false, shift: true, raw: '' }, this.editorPageH()));
      case 'editor.selectAll': return ed((x) => x.selectAll());
      case 'editor.fold': return ed((x) => x.toggleFold());
      case 'editor.foldAll': return ed((x) => x.foldAll());
      case 'editor.unfoldAll': return ed((x) => x.unfoldAll());
      case 'editor.selectUp': return ed((x) => x.selectRows(-5));
      case 'editor.selectDown': return ed((x) => x.selectRows(5));
      case 'editor.jumpUp':
      case 'editor.jumpDown':
      case 'editor.jumpSelectUp':
      case 'editor.jumpSelectDown':
        this.comp = null;
        return ed((x) => x.jump(name.endsWith('Up') ? -this.cfg.jumpLines : this.cfg.jumpLines, this.editorPageH(), name.includes('Select')));
      case 'editor.format':
        if (this.focus !== 'editor' || !d) return this.flash('Shift+Alt+F formats a file: go to the editor first   (Alt+F searches)');
        return this.format(d);
      case 'editor.complete': return this.complete(d, true);
      case 'editor.definition': return this.gotoDefinition(d);
      case 'editor.back': return this.jumpBack();
      case 'editor.replace': return replace.replaceBar(this);
      case 'search.replace': return this.openSearch(true);
      case 'editor.references': return refs.find(this, d);
      case 'editor.rename': return refs.rename(this, d);
      case 'merge.solve': return conflicts.walk(this, d);
      case 'git.blame': return void history.toggleBlame(this, d);
      case 'git.lineCommit': return void history.lineCommit(this, d);
      case 'git.fileHistory': return void history.fileLog(this, d.file);
      case 'claude.ask': return claude.ask(this, d);
      case 'editor.hover': return this.showHover(d);
    }
  }

  // A read-only window listing every key binding.
  showKeys() {
    const P = 'Alt+';
    const rows = [];
    const add = (key, what) => rows.push(`  ${key.padEnd(22)} ${what}`);
    rows.push('Asciide keys', '============', '', 'Change any of these: F1 > "Settings: Change keys"', '', 'Global');
    for (const [l, what] of Object.entries(this.prefix).sort((x, y) => x[1].localeCompare(y[1]))) {
      add(`${P}${l.toUpperCase()}${what === 'terminal' || what === 'window' ? ' then 1-9' : ''}`, what);
    }
    rows.push('', 'Key bindings');
    const byKey = [...this.bindings.entries()].sort((x, y) => x[0].localeCompare(y[0]));
    for (const [key, cmds] of byKey) add(bindingLabel(key), cmds.map((c) => `${COMMANDS[c].label}  [${c}]`).join('  /  '));
    rows.push(
      '',
      'By hand, in the settings file:',
      '  "keybindings": {',
      '    "ctrl+shift+d": "editor.copyLineDown",',
      '    "ctrl+k ctrl+d": "editor.copyLineDown",   (two keys, one after the other)',
      '    "alt+up": null',
      '  }',
      '',
      'Commands you can bind:',
      ...Object.entries(COMMANDS).map(([c, v]) => `  ${c.padEnd(26)} ${v.label}`),
    );
    const doc = new Doc({ title: 'keys', text: this.mac ? macColumns(rows.join('\n')) : rows.join('\n'), readOnly: true });
    const i = this.wins.findIndex((w) => w?.title === 'keys' && w.readOnly);
    if (i >= 0) {
      this.wins[i] = doc;
      return this.selectWindow(i);
    }
    this.placeDoc(doc);
  }

  onResponse(k) {
    if (k.name === '@kitty-flags') this.kbd = 'kitty';
    else if (k.name === '@da1' && this.kbd === 'detecting') this.kbd = 'legacy';
    this.requestRender();
  }

  inShell() {
    return this.focus === 'terminal' && !!this.curTerm() && (!this.copy || !!this.copy.byMouse);
  }

  // Is this key one of the global prefixes (T W E P Q)?
  matchPrefix(k) {
    const what = Object.hasOwn(this.prefix, k.name) ? this.prefix[k.name] : null;
    if (!what) return null;
    if (k.alt && !k.ctrl) return { what };
    if (k.ctrl && k.shift && !k.alt) return { what };
    if (NO_LEGACY.has(what) || !LEGACY_LETTERS.has(k.name)) return null;
    // Ctrl+T / E / O / Q: outside a shell they are ours; inside one only T
    // listens, and hands the key to the shell when no terminal key follows.
    // (Windows Terminal reports the kitty mode but keeps Ctrl+Shift+T for
    // itself, so plain Ctrl+T must work in every mode.)
    if (k.ctrl && !k.shift && !k.alt) {
      if (!this.inShell()) return { what };
      if (CHORDS.has(what)) return { what, passthrough: k };
    }
    return null;
  }

  onPrefix(p) {
    if (CHORDS.has(p.what)) this.chord = p;
    else if (p.what === 'explorer') this.toggleExplorer();
    else if (p.what === 'palette') this.palette = new Palette(this.commands());
    else if (p.what === 'open') this.quickOpen();
    else if (p.what === 'search') this.openSearch();
    else if (p.what === 'git') this.toggleGit();
    else if (p.what === 'quit') this.askQuit();
    else if (p.what === 'detach') this.detach();
  }

  onChordKey(k) {
    const c = this.chord;
    this.chord = null;
    const plain = !k.ctrl && !k.alt;
    if (plain && k.name === 'escape') return;
    const digit = plain && /^[1-9]$/.test(k.name) ? Number(k.name) : 0;
    if (digit) return c.what === 'terminal' ? this.selectTerminal(digit - 1) : this.selectWindow(digit - 1);
    if (c.passthrough) {
      // The letters and signs of our own keys; Enter, Tab and arrows are the shell's.
      const own = c.what === 'terminal' && plain && k.name.length === 1 && Object.hasOwn(TERM_KEYS, k.name);
      if (own) return TERM_KEYS[k.name](this);
      // It was a plain Ctrl+T for the shell after all: deliver both keys.
      const t = this.curTerm();
      if (t) t.send(encodeForPty(c.passthrough, { kitty: t.kitty && this.exactKeys() }));
      return this.onKey(k);
    }
    const again = this.matchPrefix(k)?.what === c.what;
    const act = (c.what === 'terminal' ? TERM_KEYS : WIN_KEYS)[again ? 'again' : plain ? k.name : ''];
    if (act) return act(this);
    this.flash(`${this.key(c.what)} then ${keyLabel(k)}: nothing bound to that`);
  }

  routeKey(k) {
    if (this.focus === 'terminal') {
      const t = this.curTerm();
      if (!t) return;
      if (this.copy?.byMouse) {
        // Marked with the mouse: Ctrl+C copies it, Esc lets go of it, and
        // any other key lets go of it and reaches the shell.
        const text = this.copy.selectedText();
        this.copy = null;
        if (k.name === 'escape') return;
        if (k.ctrl && !k.alt && k.name === 'c' && text) {
          this.setClipboard(text);
          return this.flash(`copied ${text.length} characters from terminal ${this.termIdx + 1}`);
        }
      }
      if (t.run && k.name === 'f4' && !k.ctrl && !k.alt) {
        this.stepIn = 'run';
        return this.stepResult(k.shift ? -1 : 1);
      }
      if (this.copy) return this.copyKey(k);
      if (k.name === 'paste') {
        t.scrollToBottom();
        return t.paste(k.text);
      }
      if (k.shift && !k.ctrl && !k.alt && (k.name === 'pageup' || k.name === 'pagedown')) return t.fullScreen ? t.send(k.name === 'pageup' ? '\x1b[5~' : '\x1b[6~') : t.scroll(k.name === 'pageup' ? -1 : 1);
      if (t.run && t.exited) {
        if (k.name === 'enter' || k.name === 'escape') return this.focusEditor();
        return this.flash('it has ended   F5 runs it again   Enter goes back to the editor');
      }
      t.scrollToBottom();
      return t.send(encodeForPty(k, { appCursor: t.appCursor, kitty: t.kitty && this.exactKeys() }));
    }
    if (this.focus === 'explorer') {
      if (k.name === 'paste') return;
      if (this.sideView === 'git') return this.gitKey(k);
      if (k.name === 'f4' && !k.ctrl && !k.alt) return this.stepResult(k.shift ? -1 : 1);
      const r = this.explorer.handleKey(k);
      if (r?.open) this.openFile(r.open);
      else if (r?.action === 'add') this.explorerAdd();
      else if (r?.action === 'rename') this.explorerRename();
      else if (r?.action === 'delete') this.explorerDelete();
      else if (r?.action === 'copyPath') {
        const rel = this.rel(this.explorer.selected.path);
        this.setClipboard(rel);
        this.flash(`copied path ${rel}`);
      }
      return;
    }
    if (k.name === 'f4' && !k.ctrl && !k.alt) return this.stepResult(k.shift ? -1 : 1);
    const d = this.curDoc();
    if (!d) {
      if (k.name === 'enter') this.toggleExplorer();
      return;
    }
    if (k.ctrl && !k.alt && !k.shift) {
      if (k.name === 'c') {
        const c = d.copyText();
        this.setClipboard(c.text, c.line);
        return this.flash(c.line ? 'copied line' : `copied ${c.text.length} characters`);
      }
      if (k.name === 'x') {
        const c = d.cut();
        if (!c) return this.flash('! this window is read-only');
        this.setClipboard(c.text, c.line);
        return;
      }
      if (k.name === 'v') {
        if (!this.clip) return this.flash('clipboard is empty (your terminal pastes with its own paste key)');
        if (d.readOnly) return this.flash('! this window is read-only');
        return d.pasteClip(this.clip);
      }
      if (k.name === 'f') return this.findBar();
      if (k.name === 'g') return this.gotoLineBar();
    }
    if (k.name === 'f3' && !k.ctrl && !k.alt) {
      if (!this.lastSearch) return this.findBar();
      if (!d.find(this.lastSearch, k.shift ? -1 : 1)) this.flash(`! no match for "${this.lastSearch}"`);
      return;
    }
    if (this.hover) {
      this.hover = null;
      if (k.name === 'escape' && !k.ctrl && !k.alt && !k.shift) return;
    }
    if (k.name === 'tab' && !k.ctrl && !k.alt && !(this.comp && d.snippet) && snippets.tab(this, d, k.shift)) return params.close(this);
    if (this.comp && this.compKey(k, d)) return this.sig && params.after(this, d);
    if (this.sig && k.name === 'escape' && !k.ctrl && !k.alt && !k.shift) return params.close(this);
    if (d.snippet && k.name === 'escape' && !k.ctrl && !k.alt && !k.shift && snippets.end(d)) return;
    const msg = d.handleKey(k, this.editorPageH());
    if (msg) this.flash(msg);
    this.lspTouch(d, k.ctrl && k.name === 's');
    if (k.ctrl && !k.alt && k.name === 's') {
      this.formatSaved(d);
      this.markSecrets();
    }
    const typed = k.ch && !k.ctrl && !k.alt;
    if (typed || (this.comp && k.name === 'backspace' && !k.ctrl && !k.alt)) this.complete(d, false, typed ? k.ch : '');
    else this.comp = null;
    params.after(this, d, typed ? k.ch : '');
  }

  // Alt+Arrow: focus the area in that direction (split halves included).
  moveFocus(dir) {
    const f = this.focus;
    const sp = f === 'terminal' ? this.panes.term : f === 'editor' ? this.panes.editor : null;
    const other = f === 'terminal' ? () => this.otherTermPane() : () => this.otherEditorPane();
    if (dir === 'left') {
      if (sp && sp.right) return other();
      if (f !== 'explorer') return this.sidebar || (this.sidebar = true), this.setFocus('explorer');
    } else if (dir === 'right') {
      if (f === 'explorer') return this.setFocus(this.prevFocus === 'terminal' ? 'terminal' : 'editor');
      if (sp && !sp.right) return other();
    } else if (dir === 'up') {
      if (f === 'terminal' && !this.panelMax) return this.focusEditor();
    } else if (dir === 'down') {
      if (f === 'editor' || f === 'explorer') return this.focusTerminal();
    }
  }

  // ---------------------------------------------------------------- mouse

  // Which pane is under screen cell (x, y): { kind, rect (inner), idx, other }.
  paneAt(x, y) {
    const L = this.layout();
    const inside = (r) => r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
    if (inside(L.side)) return { kind: 'side', rect: inner(L.side) };
    for (const [kind, r, sp, min, idx] of [['editor', L.editor, this.panes.editor, ED_MIN, this.winIdx], ['term', L.panel, this.panes.term, TERM_MIN, this.termIdx]]) {
      if (!inside(r)) continue;
      const { cur, other } = splitRects(r, sp, min);
      if (inside(other)) return { kind, rect: inner(other), idx: sp.other, other: true };
      return { kind, rect: inner(cur), idx };
    }
    return null;
  }

  endDrag() {
    clearInterval(this.drag?.timer);
    this.drag = null;
  }

  // 1 for a click, 2 for a double click, 3 for a triple one, then 1 again.
  clickCount(m) {
    const c = this.lastClick;
    const again = c && c.x === m.x && c.y === m.y && Date.now() - c.at < 500;
    this.lastClick = { x: m.x, y: m.y, at: Date.now(), n: again ? (c.n % 3) + 1 : 1 };
    return this.lastClick.n;
  }

  onMouse(m) {
    if (this.textIn || this.prompt || this.searchOpen || this.palette) return this.endDrag();
    if (m.wheel) return this.mouseWheel(m);
    if (!m.move && !m.release) this.pair = null; // a click cancels a pending Ctrl+K
    if (m.button !== 0 && !m.release) return; // left button only
    const drag = this.drag;
    if (m.release) {
      this.endDrag();
      if (drag?.click && !drag.moved && !this.copy && drag.on.wantsMouse) {
        // A plain click is for the program; a drag still marks text to copy.
        const at = [m.x - drag.rect.x, m.y - drag.rect.y];
        drag.on.sendMouse(0, ...at);
        drag.on.sendMouse(0, ...at, true);
      }
      if (drag?.kind === 'term' && this.copy?.anchor) {
        // Copied, and it stays marked until the next key or click.
        const text = this.copy.selectedText();
        this.copy.byMouse = true;
        if (text) {
          this.setClipboard(text);
          this.flash(`copied ${text.length} characters from terminal ${this.termIdx + 1}`);
        }
      }
      return;
    }
    if (m.move) {
      if (!drag || (!drag.moved && m.x === drag.x && m.y === drag.y)) return;
      drag.moved = true;
      this.mouseDrag(drag, m);
      // Held above or below the pane: keep scrolling, as no more events come.
      clearInterval(drag.timer);
      if (m.y < drag.rect.y || m.y >= drag.rect.y + drag.rect.h) {
        drag.timer = setInterval(() => {
          this.safe(() => this.mouseDrag(drag, m));
          this.requestRender();
        }, 50);
        drag.timer.unref?.();
      }
      return;
    }
    this.endDrag();
    this.comp = null;
    const clicks = this.clickCount(m);
    const p = this.paneAt(m.x, m.y);
    if (!p) return;
    const row = m.y - p.rect.y;
    const col = m.x - p.rect.x;
    if (p.kind === 'side') {
      this.sidebar = true;
      this.setFocus('explorer');
      if (this.sideView === 'git' || row < 0) return;
      const i = this.explorer.top + row;
      const n = this.explorer.rows[i];
      if (!n || row >= this.explorer.pageH) return;
      this.explorer.sel = i;
      if (n.dir) {
        if (n !== this.explorer.root) this.explorer.toggle(n);
      } else this.openFile(n.path);
      return;
    }
    if (p.kind === 'editor') {
      if (p.other) this.otherEditorPane();
      else this.focusEditor();
      const d = this.curDoc();
      if (!d || row < 0 || row >= p.rect.h) return;
      const mark = d.gutter(p.rect.w) - 2; // the "|" beside a line: folds it
      if (col >= mark && col < mark + 2 && clicks === 1 && d.rowOf(d.top) + row < d.rowCount) return void d.toggleFold(d.lineOf(d.rowOf(d.top) + row));
      this.drag = { kind: 'editor', rect: p.rect, x: m.x, y: m.y, on: d };
      this.mouseToDoc(d, p.rect, m, m.shift);
      if (clicks === 2) d.selectWord();
      else if (clicks === 3) d.selectLine();
      return;
    }
    const had = !p.other && this.inShell() && !this.copy; // a first click only moves the focus
    if (p.other) this.otherTermPane();
    else this.focusTerminal();
    const t = this.curTerm();
    if (!t || row < 0 || row >= p.rect.h) return;
    this.copy = null;
    const start = { x: Math.max(0, Math.min(col, t.cols - 1)), y: t.viewTop + row };
    this.drag = { kind: 'term', rect: p.rect, start, x: m.x, y: m.y, on: t, click: had && clicks === 1 };
    if (clicks > 1) {
      this.copy = new CopyMode(t);
      if (clicks === 2) this.copy.selectWord(start);
      else this.copy.selectLine(start);
    }
  }

  // Place the cursor at the mouse in a file window (extend = keep the anchor).
  mouseToDoc(d, r, m, extend) {
    d.extra = [];
    const gw = d.gutter(r.w);
    const ln = d.lineOf(Math.max(0, d.rowOf(d.top) + m.y - r.y));
    const want = Math.max(0, m.x - r.x - gw + d.scrollX);
    const line = d.lines[ln];
    let i = 0;
    while (i < line.length && visCol(line, i + 1) <= want) i++;
    if (extend && !d.anchor) d.anchor = { cy: d.cy, cx: d.cx };
    if (!extend) d.anchor = null;
    d.cy = ln;
    d.setX(i);
  }

  mouseDrag(drag, m) {
    const r = drag.rect;
    if (drag.kind === 'editor') {
      const d = this.curDoc();
      if (!d || d !== drag.on) return this.endDrag();
      if (!d.anchor) d.anchor = { cy: d.cy, cx: d.cx };
      this.mouseToDoc(d, r, { x: m.x, y: Math.max(r.y - 1, Math.min(r.y + r.h, m.y)) }, true);
      if (d.anchor.cy === d.cy && d.anchor.cx === d.cx) d.anchor = null;
      return;
    }
    const t = this.curTerm();
    if (!t || t !== drag.on) return this.endDrag();
    if (!this.copy) {
      this.copy = new CopyMode(t);
      this.copy.anchor = { ...drag.start };
    }
    const c = this.copy;
    c.x = Math.max(0, Math.min(t.cols - 1, m.x - r.x));
    c.y = Math.max(0, Math.min(c.last, c.top + m.y - r.y)); // past the edge: scrolls
  }

  mouseWheel(m) {
    const p = this.paneAt(m.x, m.y);
    if (!p) return;
    const n = 3 * m.wheel;
    if (p.kind === 'side') {
      if (this.sideView !== 'git') this.explorer.sel = Math.max(0, Math.min(this.explorer.rows.length - 1, this.explorer.sel + n));
    } else if (p.kind === 'editor') {
      const d = p.other ? this.wins[p.idx] : this.curDoc();
      if (!d) return;
      d.scroll(n);
      // The cursor stays on screen; a selection stays while its end does.
      const top = d.rowOf(d.top);
      const cy = d.lineOf(Math.max(top, Math.min(top + p.rect.h - 1, d.rowCount - 1, d.rowOf(d.cy))));
      if (cy === d.cy) return;
      d.cy = cy;
      d.setX(Math.min(d.cx, d.line().length));
      if (this.drag?.on !== d) d.anchor = null;
    } else {
      const t = this.terms[p.idx];
      if (!t) return;
      if (this.copy?.byMouse) this.copy = null;
      if (this.copy?.t === t) this.copy.y = Math.max(0, Math.min(this.copy.last, this.copy.y + n));
      else t.wheel(m.wheel, m.x - p.rect.x, m.y - p.rect.y, process.platform !== 'win32');
    }
  }

  // ---------------------------------------------------------------- completion

  // The language server for a document's language, started on first use;
  // null when none is installed (or the settings turn it off).
  lspFor(d) {
    if (!d?.file || !d.lang || d.readOnly || this.cfg?.lsp === false || env('_NO_LSP') === '1') return null;
    const id = d.lang.id;
    let c = this.lsps.get(id);
    if (c === undefined) {
      c = null;
      const servers = this.cfg?.lsp?.[id] ? [this.cfg.lsp[id]] : DEFAULT_SERVERS[id] || [];
      for (const [cmd, ...args] of servers) {
        const exe = findExecutable(cmd);
        if (!exe) continue;
        c = new LspClient({
          cmd: exe,
          args,
          root: this.cwd,
          onDiagnostics: (p) => this.onDiagnostics(p, c),
          onExit: () => {
            if (this.lsps.get(id) !== c) return;
            this.lsps.set(id, null);
            problems.forget(this, c);
            if (!this.exiting) this.flash(`! ${cmd} stopped - completions from open files only`);
          },
        });
        c.name = cmd;
        this.flash(`${cmd} started: completions and errors for this language`);
        break;
      }
      if (!c && (id === 'py' || id === 'js')) this.flash('no language server for errors and hints: Ctrl+K I offers to install one');
      this.lsps.set(id, c);
    }
    if (c && !c.dead) {
      c.sync(d, languageId(d.lang, d.file));
      return c;
    }
    return null;
  }

  // After an edit, tell the language server soon (so errors update).
  // Format Document. The text changes in one undo step, and only if nothing
  // was typed in the meantime; after a save the result is saved as well.
  async format(d, { saved = false } = {}) {
    if (d.readOnly || !d.file) return saved ? undefined : this.flash(d.readOnly ? '! this window is read-only' : '! save the file first, so its type is known');
    const f = formatterFor(d.file, this.cwd, this.cfg?.format);
    if (f.missing) return saved ? undefined : this.flash(`! ${f.missing}`);
    if (d.formatting) return;
    const before = d.lines.join('\n');
    if (!saved) this.flash(`formatting with ${f.name} ...`);
    d.formatting = true;
    let text;
    try {
      text = await runFormatter(f, before, d.file);
    } catch (e) {
      this.flash(`! ${saved ? 'saved, but ' : ''}not formatted, ${f.name}: ${e.message}`);
      return this.requestRender();
    } finally {
      d.formatting = false;
    }
    if (this.exiting || !this.wins.includes(d)) return;
    this.safe(() => {
      if (d.lines.join('\n') !== before) {
        if (!saved) this.flash('! not formatted: the text changed in the meantime');
      } else if (text === before) {
        if (!saved) this.flash('already formatted');
      } else {
        const at = mapCursor(d.lines, d, text.split('\n'));
        const row = d.cy - d.top;
        d.setText(text);
        d.cy = at.cy;
        d.setX(at.cx);
        d.top = Math.max(0, at.cy - row);
        this.comp = null;
        let msg = `formatted with ${f.name}`;
        if (saved) {
          try {
            msg = d.save() || `saved ${d.title}, ${msg}`;
          } catch (e) {
            msg = `! formatted, but not saved: ${e.message}`;
          }
        }
        this.flash(msg);
        this.lspTouch(d, saved);
      }
      this.requestRender();
    });
  }

  // "formatOnSave": the file is on disk already, so a formatter that fails
  // loses nothing.
  formatSaved(d) {
    if (this.cfg?.formatOnSave && !d.dirty) this.format(d, { saved: true });
  }

  lspTouch(d, saved) {
    if (!this.lsps.get(d.lang?.id)) return;
    clearTimeout(this.lspTimer);
    const go = () => {
      const c = this.lspFor(d);
      if (c && saved) c.saved(d);
    };
    if (saved) return go();
    this.lspTimer = setTimeout(() => this.safe(go), 400);
    this.lspTimer.unref?.();
  }

  onDiagnostics({ uri, diagnostics }, by) {
    const file = fileOf(uri);
    if (!file) return;
    problems.report(this, file, diagnostics || [], by);
    this.requestRender();
  }

  // Ask the language server too; merges its items into the list when they
  // arrive. Returns true while that is pending.
  lspComplete(d, c, local) {
    const s = this.lspFor(d);
    if (!s) return false;
    const p = c.prefix.toLowerCase();
    s.completion(d, d.cy, d.cx).then((items) => {
      if (this.comp !== c) return;
      const mine = items
        .map((it) => ({ it, insert: it.textEdit?.newText ?? it.insertText ?? it.label }))
        .filter(({ it, insert }) => !p || (it.filterText ?? insert).toLowerCase().startsWith(p))
        .sort((a, b) => (a.it.sortText ?? a.it.label).localeCompare(b.it.sortText ?? b.it.label))
        .slice(0, 200)
        .map(({ it, insert }) => ({ label: it.label, insert: insert.replace(/\$\{?\d+(:[^}]*)?\}?/g, ''), kind: kindName(it.kind), from: it.additionalTextEdits?.length ? it.labelDetails?.description || it.detail : '', edits: it.additionalTextEdits }));
      const snip = local.filter((it) => it.run);
      c.setItems([...snip, ...mine, ...local.filter((it) => !it.run)]);
      if (!c.items.length) this.comp = null;
      this.requestRender();
    }, () => {
      if (this.comp === c && !c.items.length) this.comp = null;
      this.requestRender();
    });
    return true;
  }

  // ---------------------------------------------------------------- definitions

  // The word under (or just before) the cursor, or ''.
  wordAt(d) {
    const line = d.lines[d.cy] || '';
    let a = d.cx;
    let b = d.cx;
    const w = (ch) => ch && /[\p{L}\p{N}_$]/u.test(ch);
    if (!w(line[a]) && w(line[a - 1])) a = b = a - 1;
    while (w(line[a - 1])) a--;
    while (w(line[b])) b++;
    return line.slice(a, b);
  }

  // F12: ask the language server; without one, look for "def name",
  // "function name", "class name", "name = ..." in the open files.
  gotoDefinition(d) {
    const word = this.wordAt(d);
    if (!word) return this.flash('! no word under the cursor');
    const from = { file: d.file, cy: d.cy, cx: d.cx };
    const s = this.lspFor(d);
    const byText = () => {
      const hit = findDefinition(word, [d, ...this.wins.filter((w) => w && w !== d)]);
      if (!hit) return this.flash(`! no definition of ${word} found${s ? '' : ' in the open files (a language server finds more)'}`);
      this.jumpTo(hit, from);
    };
    if (!s) return byText();
    this.flash(`looking for ${word} ...`);
    s.definition(d, d.cy, d.cx).then((loc) => {
      if (!loc) return byText();
      this.jumpTo(loc, from);
      this.flash('');
    }, byText).finally(() => this.requestRender());
  }

  // Open a file at line/col (0-based), remembering where we came from.
  jumpTo(loc, from) {
    if (from) {
      this.jumps.push(from);
      if (this.jumps.length > 50) this.jumps.shift();
    }
    if (loc.doc) this.selectWindow(this.wins.indexOf(loc.doc));
    else this.openFile(loc.file);
    const d = this.curDoc();
    if (!d || (loc.doc ? d !== loc.doc : !sameFile(d.file, loc.file))) return;
    const y = Math.max(0, Math.min(loc.line, d.lines.length - 1));
    d.anchor = null;
    d.extra = [];
    d.cy = y;
    d.setX(Math.min(loc.col, d.lines[y].length));
    d.centerNext = true;
    this.focus = 'editor';
    this.requestRender();
  }

  jumpBack() {
    const j = this.jumps.pop();
    if (!j) return this.flash('nothing to go back to (F12 jumps, Shift+F12 comes back)');
    this.jumpTo({ file: j.file, line: j.cy, col: j.cx });
  }

  // Ctrl+K Ctrl+I: the language server's information about the word.
  showHover(d) {
    const at = { cy: d.cy, cx: d.cx };
    if (d.lang && !this.lsps.get(d.lang.id)) this.lsps.delete(d.lang.id); // installed since we looked?
    const s = this.lspFor(d);
    if (!s) return this.noServer(d, at);
    s.hover(d, d.cy, d.cx).then((text) => {
      if (this.curDoc() !== d || d.cy !== at.cy || d.cx !== at.cx) return;
      if (!text) return this.flash('nothing known about this');
      this.hover = { doc: d, ...at, text };
    }, (e) => this.flash(`! ${e.message}`)).finally(() => this.requestRender());
  }

  // Say what a language server is and how to get this language's.
  noServer(d, at) {
    const how = HOW_TO[d.lang?.id];
    if (!how) return this.flash('Asciide knows no language server for this kind of file: "lsp" in the settings adds one');
    if (this.cfg?.lsp === false) return this.flash('language servers are off in the settings ("lsp": false)');
    if (install.offer(this, d.lang.id)) return;
    const text = [
      'No language server for this language found.',
      '',
      'It is a separate program that understands the code: it gives',
      'information like this, errors as you type, better completions,',
      'and a rename that reaches every file. To get it, in a terminal:',
      '',
      `  ${how}`,
      '',
      'Then press the same keys here again. Esc closes this.',
    ].join('\n');
    this.hover = { doc: d, ...at, text };
  }

  drawHover(c, area) {
    const maxW = Math.min(area.w, 72);
    const lines = [];
    for (const raw of this.hover.text.split('\n')) {
      let l = raw.replace(/\t/g, '  ');
      do {
        lines.push(l.slice(0, maxW - 2));
        l = l.slice(maxW - 2);
      } while (l);
    }
    const n = Math.min(lines.length, 12, area.h - 1);
    const w = Math.min(maxW, Math.max(...lines.slice(0, n).map((l) => l.length)) + 2);
    const x = Math.max(area.x, Math.min(c.x, area.x + area.w - w));
    const below = c.y + 1 + n <= area.y + area.h;
    const y0 = below ? c.y + 1 : Math.max(area.y, c.y - n);
    for (let i = 0; i < n; i++) {
      this.scr.fill(x, y0 + i, w, 1, ' ', T.overlay);
      this.scr.text(x + 1, y0 + i, lines[i], i === n - 1 && lines.length > n ? T.overlayDim : T.overlay);
    }
    if (lines.length > n) this.scr.text(x + w - 4, y0 + n - 1, '...', T.overlayDim);
  }

  // Keys while the list is open; true when used.
  compKey(k, d) {
    const c = this.comp;
    const plain = !k.ctrl && !k.alt && !k.shift;
    if (!plain && !(k.name === 'tab' && !k.ctrl && !k.alt)) return false;
    if (k.name === 'up') return c.move(-1), true;
    if (k.name === 'down') return c.move(1), true;
    if (k.name === 'pageup') return c.move(-8), true;
    if (k.name === 'pagedown') return c.move(8), true;
    if (k.name === 'escape') return (this.comp = null), true;
    if ((k.name === 'tab' && !k.shift) || k.name === 'enter') {
      const it = c.selected;
      this.comp = null;
      if (!it) return false; // empty list: the key does its usual job
      if (it.run) return it.run(), true;
      d.anchor = { cy: d.cy, cx: c.start };
      d.insertText(it.insert ?? it.label);
      if (it.edits?.length) this.flash(fixes.alongside(this, d, it.edits) ? `imported from ${it.from}` : `! not imported from ${it.from}: that would go below this line`);
      return true;
    }
    return false;
  }

  // Open or refresh the list for the word at the cursor. manual: asked for
  // with Alt+/ or Ctrl+Space; trig: the character just typed.
  complete(d, manual, trig = '') {
    if (d.readOnly || d.anchor || d.extra.length) return void (this.comp = null);
    const { start, prefix } = prefixAt(d.line(), d.cx);
    const member = trig === '.' && this.lspFor?.(d);
    if (!manual && !member && prefix.length < 2) return void (this.comp = null);
    const c = new Completion(d, d.cy, start, prefix);
    const words = wordsOf(this.wins.filter((w) => w && (w === d || !w.readOnly))); // not the help or a diff
    for (const w of keywordsFor(d.lang)) if (!words.has(w)) words.set(w, 1);
    const local = [...snippets.starting(this, d, start, prefix), ...(prefix ? rank(prefix, words).slice(0, 200) : [])];
    c.setItems(local);
    this.comp = c;
    const pending = this.lspComplete?.(d, c, local);
    if (!c.items.length && !pending) {
      this.comp = null;
      if (manual) this.flash('no suggestions');
    }
  }

  // ---------------------------------------------------------------- actions

  curTerm() {
    return this.terms[this.termIdx];
  }

  curDoc() {
    return this.wins[this.winIdx];
  }

  setFocus(f) {
    if (f !== this.focus) {
      this.prevFocus = this.focus;
      this.focus = f;
    }
  }

  flash(text, ms = 3500) {
    text = this.names(text);
    const error = text.startsWith('! ');
    this.note = { text: error ? text.slice(2) : text, error, until: Date.now() + ms };
    setTimeout(() => this.requestRender(), ms + 100).unref?.();
  }

  ask(text, onKey) {
    this.prompt = { text, onKey };
  }

  selectTerminal(i) {
    this.panel = true;
    if (this.panes.term && i === this.panes.term.other && this.terms[i]) return this.otherTermPane();
    if (this.terms[i]) this.termIdx = i;
    else return this.newTerminal(i);
    this.setFocus('terminal');
  }

  newTerminal(slot = this.terms.findIndex((t) => !t), run = null, tool = null) {
    if (slot < 0) return this.flash('! all 9 terminal slots are in use');
    this.panel = true;
    const { cols, rows } = this.termSize();
    try {
      this.terms[slot] = this.makeTerm({
        cols,
        rows,
        cwd: this.cwd,
        run,
        tool,
        onUpdate: () => this.requestRender(),
        onExit: (s, code) => this.onTermExit(s, code),
        onWaiting: (s) => this.claudeWaits(s),
      });
    } catch (e) {
      return this.flash(`! could not start ${(run || tool)?.name || 'a shell'}: ${e.message}`);
    }
    this.termIdx = slot;
    this.setFocus('terminal');
  }

  enterCopyMode() {
    const t = this.curTerm();
    if (!t) return this.flash('no terminal to copy from');
    this.panel = true;
    this.setFocus('terminal');
    this.copy = new CopyMode(t);
  }

  copyKey(k) {
    const c = this.copy;
    const r = c.handleKey(k);
    if (!r) return;
    if (r.note) return this.flash(r.note);
    if (r.ask === 'search') {
      return this.askText({
        label: 'search up',
        value: c.query,
        hint: 'Enter find   then n older, N newer',
        onSubmit: (q) => {
          if (q && !c.find(q, -1)) this.flash(`! "${q}" not found`);
        },
      });
    }
    if (r.exit) {
      this.copy = null;
      if (r.copy !== undefined) {
        if (!r.copy) return this.flash('nothing to copy');
        this.setClipboard(r.copy);
        this.flash(`copied ${r.copy.length} characters from terminal ${this.termIdx + 1}`);
      }
    }
  }

  // Can programs in a terminal pane get keys in the kitty form? The console of
  // Windows between us and them drops it, so there they get the classic bytes.
  exactKeys(platform = process.platform) {
    return this.kbd === 'kitty' && platform !== 'win32';
  }

  makeTerm(opts) {
    return new TermSession({ exactKeys: () => this.exactKeys(), ...opts });
  }

  closeTerminal() {
    const t = this.curTerm();
    if (!t) return this.flash('no terminal to close');
    const what = t.running;
    if (!what) return this.dropTerminal(t);
    this.ask(`${what} is running in terminal ${this.termIdx + 1}. Close it anyway?   y yes   n no`, (k) => {
      if (k.name === 'y' && !k.ctrl && !k.alt) this.dropTerminal(t);
      return ['y', 'n', 'escape'].includes(k.name);
    });
  }

  dropTerminal(t) {
    const i = this.terms.indexOf(t);
    if (i < 0) return; // it ended by itself meanwhile
    const current = i === this.termIdx;
    this.terms[i] = null;
    t.dispose();
    this.flash(`terminal ${i + 1} closed`);
    if (current) this.pickTerminal();
    this.compactTerms(i);
  }

  // Claude Code stopped working in a terminal the user is not in: mark its tab
  // until they go there, and say so.
  claudeWaits(t) {
    const i = this.terms.indexOf(t);
    if (i < 0 || (this.attached && this.focus === 'terminal' && t === this.curTerm())) return;
    t.waiting = true;
    this.flash(`Claude Code in terminal ${i + 1} is done or has a question   Alt+${this.key('terminal')} then ${i + 1} goes there`, 10000);
    this.requestRender();
  }

  termLabel(t) {
    return t.label + (t.waiting ? ' (!)' : '');
  }

  // Close the gap a closed terminal left: 3 becomes 2, and so on.
  compactTerms(i) {
    if (this.terms[i]) return;
    this.terms.splice(i, 1);
    this.terms.push(null);
    if (this.termIdx > i) this.termIdx--;
    const sp = this.panes.term;
    if (sp && sp.other > i) sp.other--;
  }

  onTermExit(s, code) {
    const i = this.terms.indexOf(s);
    if (i < 0) return;
    if (s.run) return runner.finished(this, s, code);
    const { done } = s.tool || {};
    if (done && code) {
      // what went wrong stays to be read
      s.note(`[failed with code ${code}   close it with ${this.names(`Alt+${this.key('terminal')} x`)}]`, true, () => (done(code), this.requestRender()));
      return;
    }
    this.terms[i] = null;
    s.dispose();
    this.flash(`terminal ${i + 1} exited${code ? ` with code ${code}` : ''}`);
    if (i === this.panes.term?.other) this.panes.term = null;
    if (i === this.termIdx) this.pickTerminal();
    this.compactTerms(i);
    if (done) {
      this.focusEditor();
      done(0);
    }
    this.requestRender();
  }

  // After a terminal goes away: move to the nearest open slot.
  pickTerminal() {
    const sp = this.panes.term;
    const order = [...Array(SLOTS).keys()].sort((a, b) => Math.abs(a - this.termIdx) - Math.abs(b - this.termIdx) || a - b);
    const i = order.find((j) => this.terms[j] && j !== sp?.other);
    if (i !== undefined) return void (this.termIdx = i);
    if (sp && this.terms[sp.other]) {
      // the focused half closed: the other half takes the whole panel
      this.termIdx = sp.other;
      this.panes.term = null;
      return;
    }
    this.panes.term = null;
    this.panelMax = false;
    if (this.focus === 'terminal') this.setFocus('editor');
  }

  focusTerminal() {
    if (!this.curTerm()) this.pickTerminal();
    if (!this.curTerm()) return this.newTerminal();
    this.panel = true;
    this.setFocus('terminal');
  }

  // Next / previous terminal, the other half of a split included.
  cycleTerminal(d) {
    const open = this.terms.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
    if (!open.length) return this.flash('no terminals open');
    const pos = Math.max(0, open.indexOf(this.termIdx));
    const next = open[(pos + d + open.length) % open.length];
    if (next === this.panes.term?.other) return this.otherTermPane();
    this.selectTerminal(next);
  }

  toggleMax() {
    this.panel = true;
    this.panelMax = !this.panelMax;
    if (this.panelMax) this.focusTerminal();
  }

  togglePanel() {
    this.panel = !this.panel;
    this.panelMax = false;
    if (this.panel) this.focusTerminal();
    else if (this.focus === 'terminal') this.setFocus('editor');
  }

  selectWindow(i) {
    if (!this.wins[i]) return this.flash(`window ${i + 1} is empty - open a file from the explorer (${this.key('explorer')})`);
    if (this.panes.editor && i === this.panes.editor.other) return this.otherEditorPane();
    this.winIdx = i;
    this.panelMax = false;
    this.setFocus('editor');
  }

  focusEditor() {
    this.panelMax = false;
    this.setFocus('editor');
  }

  cycleWindow(d) {
    const open = this.wins.map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
    if (!open.length) return this.flash('no windows open');
    if (!open.includes(this.winIdx)) return this.selectWindow(open[0]);
    const pos = open.indexOf(this.winIdx);
    const next = open[(pos + d + open.length) % open.length];
    if (next === this.panes.editor?.other) return this.otherEditorPane();
    this.selectWindow(next);
  }

  placeDoc(doc) {
    const slot = this.wins.findIndex((d) => !d);
    if (slot < 0) return this.flash(`! all 9 windows are in use - close one with ${this.key('window')} then x`);
    this.wins[slot] = doc;
    this.selectWindow(slot);
  }

  // Open a file from the command line ("acd notes.txt"), in the editor.
  openPath(p) {
    this.openFile(p);
    if (this.curDoc()?.file === p) {
      this.panelMax = false;
      this.setFocus('editor');
    }
  }

  openFile(p) {
    const have = this.wins.findIndex((d) => sameFile(d?.file, p));
    if (have >= 0) return this.selectWindow(have);
    let doc;
    try {
      doc = Doc.load(p);
    } catch (e) {
      return this.flash(`! cannot open ${path.basename(p)}: ${e.code || e.message}`);
    }
    this.placeDoc(doc);
    if (this.session && this.wins.includes(doc) && p !== configPath()) addFile(p, this.cwd);
    if (!this.wins.includes(doc)) return;
    const known = this.problems.get(fileKey(p));
    if (known) doc.setDiagnostics(known.list);
    this.lspFor(doc); // start the language server early, for errors
  }

  // How to write a global key on screen. Alt+ gets through everywhere, while
  // Ctrl+Shift+T/W are often the terminal app's own tab keys.
  mod() {
    return this.names('Alt+');
  }

  // The key of a command to show: one that the terminal in use lets through,
  // the user's own before those from the start.
  keyOf(cmd, best = null) {
    const all = keys.keysOf(this.bindings, cmd);
    const own = (id) => !Object.hasOwn(DEFAULT_BINDINGS, id);
    const have = [...all.filter(own), ...all.filter((id) => !own(id))];
    return have.includes(best) ? best : have.find((id) => !lostKey(this.macApp, id)) ?? have[0] ?? null;
  }

  // Key names in a text, as they are on the keyboard in use.
  names(text) {
    return this.mac ? macNames(text) : text;
  }

  openHelp() {
    const have = this.wins.findIndex((d) => d && d.title === 'keys' && !d.file);
    if (have >= 0) return this.selectWindow(have);
    const text = HELP.replace(/\{(\w+)\}/g, (_, w) => (w === 'path' ? configPath().replace(/\\/g, '/') : this.key(w)));
    this.placeDoc(new Doc({ title: 'keys', text: this.mac ? macColumns(text).replace('d / Del', 'd      ') : text, readOnly: true }));
  }

  closeWindow() {
    const d = this.curDoc();
    if (!d) return this.flash('no window to close');
    const close = () => {
      const sp = this.panes.editor;
      this.wins[this.winIdx] = null;
      // for the server the file on disk counts again, not a text just discarded
      if (d.file && !this.wins.some((w) => sameFile(w?.file, d.file))) this.lsps.get(d.lang?.id)?.close(uriOf(d.file));
      const i = this.wins.findIndex((w, j) => w && j !== sp?.other);
      if (i >= 0) this.winIdx = i;
      else if (sp) {
        // nothing left for this half: the other half takes the whole editor
        this.winIdx = sp.other;
        this.panes.editor = null;
      }
      this.flash(`closed ${d.title}`);
    };
    if (!d.dirty) return close();
    this.ask(`${d.title} has unsaved changes:   s save   d discard   esc cancel`, (k) => {
      if (k.name === 's') {
        try {
          d.save();
          close();
        } catch (e) {
          this.flash(`! ${e.message}`);
        }
        return true;
      }
      if (k.name === 'd') {
        close();
        return true;
      }
      return k.name === 'escape' || k.name === 'n';
    });
  }

  // Upper-case letter of a global key, for hints.
  key(what) {
    return (this.cfg?.keys[what] || '?').toUpperCase();
  }

  // Apply loaded settings. Returns a message for the status bar, or null.
  applyConfig({ cfg, warnings = [], error = null }, first = false) {
    if (!cfg) return `! ${error}`;
    this.cfg = cfg;
    this.setTheme(cfg.theme);
    editorPrefs.tabSize = cfg.tabSize;
    editorPrefs.insertSpaces = cfg.insertSpaces;
    editorPrefs.closeBrackets = cfg.closeBrackets;
    termPrefs.shell = cfg.shell;
    termPrefs.scrollback = cfg.scrollback;
    this.setLayout(this.keyLayout);
    warnings = [...warnings, ...this.applyKeys()];
    setHidden(cfg.exclude);
    setSkipped(cfg.exclude);
    this.panelRatio = cfg.panelHeight;
    if (this.attached) this.output?.write(cfg.mouse === false ? MOUSE_OFF : MOUSE_ON);
    if (first) this.sidebar = cfg.sidebar;
    else {
      this.explorer.refresh();
      this.scr.resize(this.scr.cols, this.scr.rows); // repaint everything in the new colours
    }
    if (error) return `! ${error}`;
    if (warnings.length) return `! settings: ${warnings[0]}${warnings.length > 1 ? ` (and ${warnings.length - 1} more)` : ''}`;
    return first ? null : 'settings applied';
  }

  applyKeys() {
    this.prefix = Object.fromEntries(Object.entries(this.cfg.keys).map(([what, l]) => [l, what]));
    const kb = buildBindings(this.cfg.keybindings, this.mac ? { ...MAC_KEYS, ...(this.cfg.macStyle && MAC_STYLE) } : null);
    this.bindings = kb.map;
    // Asciide's own Alt+J gives way to a letter chosen in "keys".
    if (this.prefix.j && !Object.keys(this.cfg.keybindings || {}).some((s) => normalizeKey(s) === 'alt+j')) {
      this.bindings.delete('alt+j');
      this.bindings.delete('ctrl+k j');
    }
    return kb.warnings;
  }

  // Show a theme (with the user's own colours on top), without saving it.
  setTheme(name) {
    this.theme = name;
    setColors(this.cfg.colors, name, this.truecolor);
    this.scr.setLook(T.base, T.cursor);
  }

  // Pick a theme from a list, shown live while moving through it.
  chooseTheme() {
    const was = this.theme;
    const items = Object.entries(THEMES).map(([name, t]) => ({ name, label: `${name.padEnd(11)}${t.about}`, run: () => this.saveTheme(name) }));
    this.palette = new Palette(items, {
      title: 'COLOUR THEME',
      note: ' themes',
      width: 46,
      current: items.find((it) => it.name === was),
      onPick: (it) => this.setTheme(it.name),
      onCancel: () => this.setTheme(was),
    });
    if ('NO_COLOR' in process.env) this.flash('NO_COLOR is set, so themes make no difference here');
  }

  saveTheme(name) {
    this.setTheme(name);
    this.cfg.theme = name;
    const err = this.editSettings((text) => setValue(text, 'theme', name));
    this.flash(err ? `! theme ${name} is on, but not saved: ${err}` : `theme ${name} - saved in the settings`);
  }

  // Change the settings file with edit(text) -> text, and use the keys in it.
  // Returns what went wrong, or null.
  editSettings(edit) {
    const file = configPath();
    // The settings may be open in a window: keep it in step, unsaved edits too.
    const d = this.wins.find((w) => w?.file && path.resolve(w.file) === file);
    let text;
    let shown;
    try {
      if (d?.dirty) shown = edit(d.lines.join('\n'));
    } catch (e) {
      return `the settings window has an error in it: ${e.message}`;
    }
    try {
      text = saveEdit(edit, file);
    } catch (e) {
      return `${file}: ${e.message}`;
    }
    if (d) {
      const dirty = d.dirty;
      d.setText(shown ?? text);
      d.dirty = dirty;
      d.movedOn(); // our own change is not news
    }
    const { cfg } = normalize(parseJsonc(text));
    this.cfg.keys = cfg.keys;
    this.cfg.keybindings = cfg.keybindings;
    this.applyKeys();
    return null;
  }

  openSettings() {
    const file = configPath();
    let made = false;
    try {
      made = ensureConfigFile(file);
    } catch (e) {
      return this.flash(`! cannot create ${file}: ${e.message}`);
    }
    this.openFile(file);
    const d = this.curDoc();
    if (d?.file === file) {
      d.onSave = () => this.applyConfig(loadConfig(file));
      if (made) this.flash('new settings file - change what you like, Ctrl+S applies it');
    }
  }

  reloadSettings() {
    this.flash(this.applyConfig(loadConfig()) || 'settings applied');
  }

  toggleTermSplit() {
    this.panel = true;
    this.panelMax = false;
    if (this.panes.term) {
      this.panes.term = null;
      this.setFocus('terminal');
      return this.flash('terminal panel joined - the other shell keeps running in its slot');
    }
    if (!this.curTerm()) return this.newTerminal();
    const other = this.termIdx;
    const free = this.terms.findIndex((t) => !t);
    const spare = this.terms.findIndex((t, i) => t && i !== other);
    if (free < 0 && spare < 0) return this.flash('! no free terminal slot to split into');
    this.panes.term = { other, right: true };
    if (free >= 0) this.newTerminal(free);
    else {
      this.termIdx = spare;
      this.setFocus('terminal');
    }
    if (!this.terms[this.termIdx] || this.termIdx === other) {
      this.termIdx = other;
      this.panes.term = null;
    }
  }

  otherTermPane() {
    const sp = this.panes.term;
    if (!sp) return this.focusTerminal();
    [this.termIdx, sp.other] = [sp.other, this.termIdx];
    sp.right = !sp.right;
    this.panel = true;
    this.setFocus('terminal');
  }

  toggleEditorSplit() {
    this.panelMax = false;
    const sp = this.panes.editor;
    if (sp) {
      if (!this.wins[this.winIdx] && this.wins[sp.other]) this.winIdx = sp.other;
      this.panes.editor = null;
      this.setFocus('editor');
      return this.flash('editor joined');
    }
    const open = this.wins.map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
    const other = this.winIdx;
    const next = open.find((i) => i > other) ?? open.find((i) => i !== other);
    this.panes.editor = { other, right: true };
    this.winIdx = next ?? -1;
    this.setFocus('editor');
    if (next === undefined) this.flash(`split: open a file (${this.key('explorer')} or ${this.key('open')}) or pick a window (${this.key('window')} then 1-9) for this half`);
  }

  otherEditorPane() {
    const sp = this.panes.editor;
    if (!sp) return this.focusEditor();
    [this.winIdx, sp.other] = [sp.other, this.winIdx];
    sp.right = !sp.right;
    this.panelMax = false;
    this.setFocus('editor');
  }

  askText(opts) {
    this.textIn = { ...opts, line: new LineInput(opts.value || '') };
  }

  // Copy to Asciide's clipboard and, via OSC 52, to the clipboard of the
  // computer running the terminal (works over SSH where the terminal allows it).
  setClipboard(text, line = false) {
    this.clip = { text, line };
    if (text.length < 100000) this.output.write(`\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`);
    if (usesPbcopy()) pbcopy(text);
  }

  quickOpen() {
    const { files, partial } = listFiles(this.cwd);
    const items = files.map((f) => {
      const rel = this.rel(f);
      return { label: rel, match: rel, base: path.basename(rel).toLowerCase(), run: () => this.openFile(f) };
    });
    const boost = (it, q) => (it.base.includes(q) ? 20 : it.base.startsWith(q[0]) ? 2 : 0);
    this.palette = new Palette(items, { title: 'OPEN FILE', note: partial ? '+ (stopped early)' : ' files', boost });
  }

  openSearch(replacing = false) {
    if (!this.search) this.search = new SearchView({ root: this.cwd, rel: (p) => this.rel(p), onChange: () => this.requestRender(), unsaved: () => new Map(this.wins.filter((w) => w?.dirty && w.file).map((w) => [w.file, w.lines.join('\n')])) });
    const d = this.focus === 'editor' ? this.curDoc() : null;
    const sel = d?.selRange() ? d.selText() : '';
    if (sel && !sel.includes('\n') && sel !== this.search.query) {
      this.search.input = new LineInput(sel);
      this.search.schedule(0);
    } else if (this.search.query && this.search.state !== 'searching') this.search.schedule(0); // files may have changed
    this.search.setReplacing(replacing);
    this.searchOpen = true;
    this.stepIn = 'search';
  }

  // Open a search result with the match selected.
  openResult(r) {
    if (!r) return;
    this.openFile(r.file);
    const d = this.curDoc();
    if (!sameFile(d?.file, r.file)) return;
    const y = Math.min(r.line - 1, d.lines.length - 1);
    d.anchor = { cy: y, cx: Math.min(r.col, d.lines[y].length) };
    d.cy = y;
    d.setX(Math.min(r.col + r.len, d.lines[y].length));
    d.centerNext = true;
    this.focusEditor();
  }

  stepResult(dir) {
    if (this.stepIn === 'run') return runner.step(this, dir);
    if (this.stepIn === 'refs') return refs.step(this, dir);
    if (!this.search?.results.length) return this.flash(`no search results - Alt+${this.key('search')} searches every file`);
    this.openResult(this.search.step(dir));
    this.flash(`result ${this.search.sel + 1} of ${this.search.results.length}   F4 next   Shift+F4 previous`);
  }

  explorerBase() {
    const n = this.explorer.selected;
    return n.dir ? n.path : path.dirname(n.path);
  }

  explorerAdd() {
    const base = this.explorerBase();
    const where = this.rel(base);
    this.askText({
      label: `new in ${where === '.' ? './' : where + '/'}`,
      hint: 'name, or name/ for a folder',
      onSubmit: (v) => {
        const name = v.trim();
        if (!name) return;
        const folder = /[\\/]$/.test(name);
        const target = path.resolve(base, name);
        try {
          if (folder) fs.mkdirSync(target, { recursive: true });
          else {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, '', { flag: 'wx' });
          }
        } catch (e) {
          return this.flash(`! ${e.code === 'EEXIST' ? `${name} already exists` : e.message}`);
        }
        forgetFiles();
        this.explorer.refresh();
        this.explorer.reveal(target);
        if (folder) this.flash(`created folder ${this.rel(target)}`);
        else this.openFile(target);
      },
    });
  }

  explorerRename() {
    const n = this.explorer.selected;
    if (n === this.explorer.root) return this.flash('! the workspace folder itself cannot be renamed here');
    this.askText({
      label: 'rename to',
      value: n.name,
      onSubmit: (v) => {
        const name = v.trim();
        if (!name || name === n.name) return;
        const target = path.resolve(path.dirname(n.path), name);
        const sameFile = target.toLowerCase() === n.path.toLowerCase();
        if (fs.existsSync(target) && !sameFile) return this.flash(`! ${name} already exists`);
        try {
          fs.renameSync(n.path, target);
        } catch (e) {
          return this.flash(`! ${e.message}`);
        }
        for (const d of this.wins) {
          if (d?.file && (d.file === n.path || d.file.startsWith(n.path + path.sep))) d.setFile(target + d.file.slice(n.path.length));
        }
        forgetFiles();
        this.explorer.refresh();
        this.explorer.reveal(target);
        this.flash(`renamed to ${this.rel(target)}`);
      },
    });
  }

  explorerDelete() {
    const n = this.explorer.selected;
    if (n === this.explorer.root) return this.flash('! the workspace folder itself cannot be deleted here');
    const what = this.rel(n.path) + (n.dir ? '/ and everything in it' : '');
    this.ask(`Delete ${what}? It does not go to a trash.   y delete   n keep`, (k) => {
      if (k.name !== 'y') return k.name === 'n' || k.name === 'escape';
      try {
        fs.rmSync(n.path, { recursive: true });
      } catch (e) {
        this.flash(`! ${e.message}`);
        return true;
      }
      this.wins.forEach((d, i) => {
        if (d?.file && !d.dirty && (d.file === n.path || d.file.startsWith(n.path + path.sep))) this.wins[i] = null;
      });
      forgetFiles();
      this.explorer.refresh();
      this.flash(`deleted ${this.rel(n.path)}`);
      return true;
    });
  }

  findBar() {
    const d = this.curDoc();
    if (!d) return;
    const origin = { cy: d.cy, cx: d.cx, anchor: d.anchor };
    const update = (q) => {
      d.search = q;
      if (!q) return;
      d.anchor = null;
      d.cy = origin.cy;
      d.setX(origin.cx);
      d.find(q, 1, true);
    };
    const preset = d.selRange() && !d.selText().includes('\n') ? d.selText() : this.lastSearch;
    this.askText({
      label: 'find',
      value: preset,
      hint: 'Enter/Down next  Up prev  Tab replace  Esc close',
      info: () => (d.search ? replace.about(d.countMatches(d.search)) : ''),
      onChange: update,
      onKey: (k) => {
        const q = this.textIn.line.value;
        if (replace.caseKey(k)) {
          update(q);
          return true;
        }
        if (k.name === 'tab') {
          if (q) replace.askWith(this, d, q);
          return true;
        }
        if ((k.name === 'enter' || k.name === 'down' || k.name === 'f3') && !k.shift) {
          if (q && !d.find(q, 1)) this.flash(`! no match for "${q}"`);
          this.lastSearch = q;
          return true;
        }
        if (k.name === 'up' || (k.name === 'f3' && k.shift)) {
          if (q && !d.find(q, -1)) this.flash(`! no match for "${q}"`);
          this.lastSearch = q;
          return true;
        }
        return false;
      },
      onCancel: () => {
        this.lastSearch = d.search || this.lastSearch;
        d.search = '';
      },
    });
    if (preset) update(preset);
  }

  jumpLines(dir) {
    const d = this.curDoc();
    if (!d) return this.flash('no file open');
    this.focusEditor();
    d.jump(dir * this.cfg.jumpLines, this.editorPageH());
  }

  gotoLineBar() {
    const d = this.curDoc();
    if (!d) return;
    this.askText({
      label: 'go to line',
      hint: `1-${d.lines.length}, line:col, or +50 / -50 from here`,
      onSubmit: (v) => {
        const by = v.trim().match(/^[+-]\d+$/);
        if (by) return d.jump(Number(by[0]), this.editorPageH());
        const m = v.trim().match(/^(\d+)(?:[:,](\d+))?$/);
        if (!m) return this.flash('! type a line number, like 42 or 42:7, or +50 / -50 to move that far');
        d.gotoLine(Number(m[1]), m[2] ? Number(m[2]) : 1);
      },
    });
  }

  resizePanel(delta) {
    this.panel = true;
    this.panelMax = false;
    this.panelRatio = clamp(this.panelRatio + delta, 0.15, 0.85);
    this.flash(`terminal panel ${Math.round(this.panelRatio * 100)}% of the height`);
  }

  save() {
    const d = this.curDoc();
    if (!d) return this.flash('no window to save');
    try {
      this.flash(d.save() || `saved ${d.title}`);
      this.formatSaved(d);
      this.markSecrets();
    } catch (e) {
      this.flash(`! ${e.message}`);
    }
  }

  toggleExplorer() {
    if (this.focus === 'explorer' && this.sideView === 'explorer') return this.setFocus(this.prevFocus === 'explorer' ? 'editor' : this.prevFocus);
    this.sideView = 'explorer';
    this.sidebar = true;
    this.setFocus('explorer');
  }

  toggleGit() {
    if (this.focus === 'explorer' && this.sideView === 'git') return this.setFocus(this.prevFocus === 'explorer' ? 'editor' : this.prevFocus);
    this.sideView = 'git';
    this.sidebar = true;
    this.setFocus('explorer');
    this.git.refresh();
    if (this.git.distrust) gitops.askTrust(this, this.git.distrust);
  }

  // From the command list: show the git view, where questions and news appear.
  gitDo(what) {
    this.sideView = 'git';
    this.sidebar = true;
    this.setFocus('explorer');
    return gitops[what](this);
  }

  gitKey(k) {
    const g = this.git;
    const before = g.files();
    const was = g.selected;
    const next = before[g.sel + 1];
    const r = g.handleKey(k);
    if (!r) return;
    if (g.busy && !['diff', 'open', 'refreshed', 'log', 'fileLog'].includes(r.action)) return this.flash(`! git is still ${g.busy}`);
    const after = (res, ok) => {
      g.refresh();
      // keep the cursor on the file that came next, so s s s walks the list
      const files = g.files();
      const i = next ? files.findIndex((f) => f.path === next.path && f.staged === next.staged) : -1;
      if (i >= 0) g.sel = i;
      g.sel = Math.max(0, Math.min(g.sel, files.length - 1));
      this.flash(res.ok ? ok : `! ${res.err.split('\n')[0] || 'git failed'}`);
    };
    switch (r.action) {
      case 'diff': return was.code === 'U' ? conflicts.open(this, was) : this.showDiff(was);
      case 'open': return this.openFile(g.abs(was));
      case 'stage': return conflicts.askStage(this, [was], () => after(g.stage(was), `staged ${was.path}`));
      case 'unstage': return after(g.unstage(was), `unstaged ${was.path}`);
      case 'stageAll': return conflicts.askStage(this, before, () => after(git(g.root, ['add', '-A']), 'staged everything'));
      case 'unstageAll': {
        let res = git(g.root, ['reset', '-q']);
        if (!res.ok) res = git(g.root, ['rm', '-r', '--cached', '-q', '.']);
        return after(res, 'unstaged everything');
      }
      case 'commit': return this.gitCommit();
      case 'push': case 'pull': case 'fetch': case 'branches': case 'stash': case 'stashes':
        return gitops[r.action](this);
      case 'trust': return gitops.askTrust(this, g.distrust);
      case 'log': return void history.log(this);
      case 'fileLog': return void history.fileLog(this, g.abs(was));
      case 'refreshed': return this.flash('git status refreshed');
    }
  }

  // Show a diff in a read-only window, reusing the previous diff window.
  showDiff(e) {
    if (!e) return;
    const doc = new Doc({ title: `diff ${path.basename(e.path)}`, text: this.git.diff(e), readOnly: true });
    doc.lang = DIFF_LANG;
    doc.isDiff = true;
    const i = this.wins.findIndex((d) => d?.isDiff);
    if (i >= 0) {
      this.wins[i] = doc;
      if (i !== this.winIdx && i !== this.panes.editor?.other) this.winIdx = i;
    } else {
      this.placeDoc(doc);
      if (!this.wins.includes(doc)) return;
    }
    this.panelMax = false;
    this.setFocus('explorer'); // keep browsing the list; W then N scrolls the diff
  }

  // Keep the marks for secrets up to date, in git repositories only (a home
  // folder would take forever). Quiet, and less often where a scan is slow.
  markSecrets() {
    if (!this.attached || this.exiting || !this.explorer.marks.root || this.secretTimer) return;
    const cmd = pwnlsCommand(this.cfg?.pwnls);
    if (!cmd) return void (this.explorer.secrets = null);
    this.secretTimer = setTimeout(async () => {
      const t0 = Date.now();
      try {
        this.showSecrets((await scan(cmd, this.cwd, 60000)).found);
      } catch {
        /* said when the user asks for a scan */
      }
      this.secretNext = Date.now() + (Date.now() - t0) * 10;
      this.secretTimer = null;
    }, Math.max(800, (this.secretNext || 0) - Date.now()));
    this.secretTimer.unref?.();
  }

  showSecrets(found) {
    this.explorer.secrets = new SecretMarks(found, this.cwd);
    this.requestRender();
  }

  // F1 > Scan for secrets: list what pwnls finds.
  async scanSecrets() {
    if (this.cfg?.pwnls === false) return this.flash('! scanning is turned off in the settings ("pwnls": false)');
    const cmd = pwnlsCommand(this.cfg?.pwnls);
    if (!cmd) {
      const have = this.wins.findIndex((d) => d && d.title === 'secrets' && !d.file);
      return have >= 0 ? this.selectWindow(have) : this.placeDoc(new Doc({ title: 'secrets', text: ABOUT, readOnly: true }));
    }
    this.flash('looking for secrets with pwnls ...', 120000);
    try {
      const { found, skipped } = await scan(cmd, this.cwd);
      const left = skipped ? `   not checked: ${skipped}` : '';
      this.showSecrets(found);
      if (!found.length) return this.flash(`no secrets found${left}`, 8000);
      this.flash(`${found.length} secret${found.length === 1 ? '' : 's'} found${left}`, 8000);
      const order = { committed: 0, exposed: 1, safe: 2 };
      const say = { committed: 'STAGED OR IN GIT', exposed: 'git would commit it', safe: 'not in git' };
      const items = found.sort((a, b) => order[a.state] - order[b.state]).map((f) => ({
        label: `${this.rel(f.path)}${f.line ? `:${f.line}` : ''}  ${f.kind}`,
        keys: say[f.state],
        run: () => {
          this.openPath(f.path);
          if (f.line && this.curDoc()?.file === f.path) this.curDoc().gotoLine(f.line);
        },
      }));
      this.palette = new Palette(items, { title: 'SECRETS', note: ' found by pwnls' });
    } catch (e) {
      this.flash(`! pwnls could not scan: ${e.message}`, 8000);
    } finally {
      this.requestRender();
    }
  }

  // Before a commit: ask when pwnls sees a secret in it. Resolves to
  // { go, note }.
  async checkStaged(root) {
    const cmd = pwnlsCommand(this.cfg?.pwnls);
    if (!cmd) return { go: true, note: '' };
    let found;
    try {
      found = await scanStaged(cmd, root);
    } catch (e) {
      return { go: true, note: `   (not checked for secrets: ${e.message})` };
    }
    if (!found.length) return { go: true, note: '' };
    const [f] = found;
    const more = found.length > 1 ? ` and ${found.length - 1} more` : '';
    this.git.busy = ''; // detaching here drops the question, and the commit
    return new Promise((resolve) => {
      this.ask(`Commit a SECRET?   y yes   n no   ${f.path}${f.line ? `:${f.line}` : ''} (${f.kind})${more}`, (k) => {
        const go = k.name === 'y';
        if (!go && k.name !== 'n' && k.name !== 'escape') return false;
        if (!go) this.flash('nothing committed   F1 > Scan for secrets lists them');
        resolve({ go, note: '' });
        return true;
      });
      this.requestRender();
    });
  }

  gitCommit() {
    const g = this.git;
    if (g.busy) return this.flash(`! git is still ${g.busy}`);
    g.refresh();
    if (!g.root) return this.flash('! not a git repository');
    const clash = g.st?.changes.find((e) => e.code === 'U');
    if (clash) return this.flash(`! ${clash.path} still has a conflict: Enter on it goes through them`);
    const merge = conflicts.mergeMessage(g.root);
    // keeping your side everywhere leaves nothing staged, and still ends a merge
    if (!g.st?.staged.length && merge === null) return this.flash('! nothing staged - Space or s stages a file, S stages everything');
    const n = g.st.staged.length;
    this.askText({
      label: 'commit message',
      value: merge || '',
      hint: `${n} staged file${n === 1 ? '' : 's'}   Enter commit   Esc cancel`,
      onSubmit: async (msg) => {
        if (!msg.trim()) return this.flash('! empty message - nothing committed');
        g.busy = 'committing...';
        this.requestRender();
        try {
          const { go, note } = await this.checkStaged(g.root);
          if (!go) {
            g.busy = '';
            return this.requestRender();
          }
          const r = await gitAsync(g.root, ['commit', '-q', '-m', msg]);
          g.busy = '';
          g.refresh();
          this.branch.at = 0;
          history.staleBlame(this);
          this.flash(r.ok ? `committed: ${msg}${note}` : `! commit failed: ${(r.err || r.out).split('\n')[0]}`);
        } catch (e) {
          g.busy = '';
          this.flash(`! commit failed: ${e.message}`);
        }
        this.requestRender();
      },
    });
  }

  toggleSidebar() {
    this.sidebar = !this.sidebar;
    if (this.sidebar) this.setFocus('explorer');
    else if (this.focus === 'explorer') this.setFocus(this.prevFocus === 'explorer' ? 'editor' : this.prevFocus);
  }

  askRestart() {
    if (!this.session?.restart) return this.flash('! Asciide runs without a session here (--no-server): quit and start it again');
    const shells = this.terms.filter((t) => t && !t.exited).length;
    const what = shells ? `Programs in the ${shells === 1 ? 'shell' : `${shells} shells`} stop; f` : 'F';
    this.ask(`Restart Asciide? ${what}iles stay open, unsaved text too   y yes   n no`, (k) => {
      if (k.name === 'y') {
        try {
          this.session.restart();
        } catch (e) {
          this.flash(`! not restarted, could not keep the open files: ${e.message}`);
        }
        return true;
      }
      return k.name === 'n' || k.name === 'escape';
    });
  }

  // What a restart brings back: files (with unsaved text), shells by number
  // (new ones) and the layout.
  snapshot() {
    const docs = this.wins.map((d) => {
      if (!d || d.readOnly) return null;
      const { file, title, eol, cy, cx, top, dirty } = d;
      return { file, title, eol, cy, cx, top, dirty, text: dirty || !file ? d.lines.join('\n') : null };
    });
    const { winIdx, termIdx, panes, focus, sidebar, panel, panelMax, panelRatio } = this;
    return { docs, shells: this.terms.map(Boolean), winIdx, termIdx, panes, focus, sidebar, panel, panelMax, panelRatio };
  }

  restoreSnapshot(s) {
    const lost = [];
    s.docs.forEach((w, i) => {
      if (!w) return;
      let d;
      try {
        d = w.file ? Doc.load(w.file) : new Doc({ title: w.title });
      } catch {
        if (w.text === null) return void lost.push(w.title);
        d = new Doc({ file: w.file, title: w.title }); // gone from disk, but we have the text
      }
      if (w.text !== null) {
        // Text that was unsaved wins, even where the file cannot be edited now.
        if (d.readOnly) d = new Doc({ file: w.file, title: w.title });
        d.setText(w.text);
        d.eol = w.eol;
        d.dirty = w.dirty;
      }
      d.cy = clamp(w.cy, 0, d.lines.length - 1);
      d.setX(clamp(w.cx, 0, d.line().length));
      d.top = clamp(w.top, 0, d.lines.length - 1);
      if (d.file === configPath()) d.onSave = () => this.applyConfig(loadConfig(d.file));
      this.wins[i] = d;
      this.lspFor(d);
    });
    s.shells.forEach((on, i) => {
      if (on && !this.terms[i]) this.newTerminal(i);
      else if (!on && this.terms[i]) {
        this.terms[i].dispose();
        this.terms[i] = null;
      }
    });
    const { winIdx, termIdx, panes, focus, sidebar, panel, panelMax, panelRatio } = s;
    Object.assign(this, { winIdx, termIdx, panes, sidebar, panel, panelMax, panelRatio });
    if (!this.wins[winIdx]) this.winIdx = Math.max(0, this.wins.findIndex(Boolean));
    if (this.panes.editor?.other === this.winIdx) this.panes.editor = null;
    this.setFocus(focus);
    this.flash(lost.length ? `! restarted, but could not open ${lost.join(', ')} again` : 'restarted');
  }

  askQuit() {
    const dirty = this.wins.filter((d) => d?.dirty).length;
    const shells = this.terms.filter((t) => t && !t.exited).length;
    const parts = [];
    if (dirty) parts.push(`${dirty} unsaved window${dirty > 1 ? 's' : ''}`);
    if (shells) parts.push(`${shells} shell${shells > 1 ? 's' : ''}`);
    const det = this.session ? '   d detach (keep running)' : '';
    this.ask(`Quit Asciide${parts.length ? ` and close ${parts.join(' and ')}` : ''}?   y yes${det}   n no`, (k) => {
      if (k.name === 'y' || this.matchPrefix(k)?.what === 'quit') {
        this.exit(0, { discard: true });
        return true;
      }
      if (this.session && k.name === 'd' && !k.ctrl && !k.alt) {
        this.detach();
        return true;
      }
      return k.name === 'n' || k.name === 'escape';
    });
  }

  // The palette's list. A key in it that the user changed shows as it is now.
  commands() {
    return this.boundCommands().map((it) => ({ ...it, keys: this.names(it.keys) }));
  }

  boundCommands() {
    return this.commandList().map((it) => {
      const id = normalizeKey(it.keys);
      const cmd = Object.hasOwn(DEFAULT_BINDINGS, id) ? DEFAULT_BINDINGS[id][0] : null;
      if (!cmd || (this.bindings.get(id)?.includes(cmd) && !lostKey(this.macApp, id))) return it;
      const key = this.keyOf(cmd);
      return { ...it, keys: key ? bindingLabel(key) : '' };
    });
  }

  // Run an editor command from the list of commands.
  inEditor(cmd) {
    if (!this.curDoc()) return this.flash('no file open');
    this.focusEditor();
    this.runCommand(cmd);
  }

  commandList() {
    const P = 'Alt+';
    const [Tk, Wk] = [this.key('terminal'), this.key('window')];
    const goKey = this.keyOf('go.symbol', 'alt+j') || '';
    return [
      { label: 'Terminal: New terminal', keys: `${P}${Tk} n`, run: () => this.newTerminal() },
      { label: 'Terminal: Close terminal', keys: `${P}${Tk} x`, run: () => this.closeTerminal() },
      { label: 'Terminal: Focus terminal', keys: `${P}${Tk} t`, run: () => this.focusTerminal() },
      { label: 'Terminal: Maximize / restore panel', keys: `${P}${Tk} m`, run: () => this.toggleMax() },
      { label: 'Terminal: Show / hide panel', keys: `${P}${Tk} h`, run: () => this.togglePanel() },
      { label: 'Terminal: Next terminal', keys: `${P}${Tk} >`, run: () => this.cycleTerminal(1) },
      { label: 'Terminal: Previous terminal', keys: `${P}${Tk} <`, run: () => this.cycleTerminal(-1) },
      { label: 'Window: Focus editor', keys: `${P}${Wk} w`, run: () => this.focusEditor() },
      { label: 'Window: Close window', keys: `${P}${Wk} x`, run: () => this.closeWindow() },
      { label: 'Window: Next window', keys: `${P}${Wk} >`, run: () => this.cycleWindow(1) },
      { label: 'Window: Previous window', keys: `${P}${Wk} <`, run: () => this.cycleWindow(-1) },
      { label: 'Terminal: Split / join panel', keys: `${P}${Tk} s`, run: () => this.toggleTermSplit() },
      { label: 'Terminal: Other half of the split', keys: `${P}${Tk} o`, run: () => this.otherTermPane() },
      { label: 'Window: Split / join editor', keys: `${P}${Wk} s`, run: () => this.toggleEditorSplit() },
      { label: 'Window: Other half of the split', keys: `${P}${Wk} o`, run: () => this.otherEditorPane() },
      { label: 'Terminal: Copy mode (select and copy output)', keys: `${P}${Tk} c`, run: () => this.enterCopyMode() },
      { label: 'Terminal: Taller panel', keys: `${P}${Tk} +`, run: () => this.resizePanel(0.05) },
      { label: 'Terminal: Shorter panel', keys: `${P}${Tk} -`, run: () => this.resizePanel(-0.05) },
      { label: 'File: Open file by name', keys: `${P}${this.key('open')}`, run: () => this.quickOpen() },
      { label: 'Go to a function or class in this file', keys: 'Alt+J', run: () => symbols.inFile(this) },
      { label: 'Go to a function or class in the project', keys: goKey && `${bindingLabel(goKey)} Tab`, run: () => symbols.inProject(this) },
      { label: 'File: Save', keys: 'Ctrl+S', run: () => this.save() },
      { label: 'File: Format document', keys: 'Shift+Alt+F', run: () => (this.curDoc() ? this.format(this.curDoc()) : this.flash('no file open')) },
      { label: 'File: New file', keys: 'a (explorer)', run: () => this.explorerAdd() },
      { label: 'File: Rename', keys: 'r (explorer)', run: () => this.explorerRename() },
      { label: 'File: Delete', keys: 'd (explorer)', run: () => this.explorerDelete() },
      { label: 'Edit: Find', keys: 'Ctrl+F', run: () => this.findBar() },
      { label: 'Search: Find in all files', keys: `${P}${this.key('search')}`, run: () => this.openSearch() },
      { label: 'Edit: Find and replace', keys: 'Ctrl+R', run: () => replace.replaceBar(this) },
      { label: 'Search: Replace in all files', keys: `${P}${this.key('search')} Tab`, run: () => this.openSearch(true) },
      { label: 'Search: Next result', keys: 'F4', run: () => this.stepResult(1) },
      { label: 'Search: Previous result', keys: 'Shift+F4', run: () => this.stepResult(-1) },
      { label: 'Edit: Go to line, or +50 / -50 lines from here', keys: 'Ctrl+G', run: () => (this.curDoc() ? this.gotoLineBar() : this.flash('no file open')) },
      { label: `Edit: Go ${this.cfg.jumpLines} lines down`, keys: 'Alt+PgDn', run: () => this.jumpLines(1) },
      { label: `Edit: Go ${this.cfg.jumpLines} lines up`, keys: 'Alt+PgUp', run: () => this.jumpLines(-1) },
      { label: 'Edit: Move the line up', keys: 'Alt+Up', run: () => (this.curDoc() ? (this.focusEditor(), this.runCommand('editor.moveLineUp')) : this.flash('no file open')) },
      { label: 'Edit: Move the line down', keys: 'Alt+Down', run: () => (this.curDoc() ? (this.focusEditor(), this.runCommand('editor.moveLineDown')) : this.flash('no file open')) },
      { label: 'Edit: Fold the block here, or open it', keys: 'Ctrl+K L', run: () => this.inEditor('editor.fold') },
      { label: 'Edit: Fold everything', keys: 'Ctrl+K 0', run: () => this.inEditor('editor.foldAll') },
      { label: 'Edit: Open every fold', keys: 'Ctrl+K 9', run: () => this.inEditor('editor.unfoldAll') },
      { label: 'Edit: Select all', keys: this.mac && this.cfg.macStyle ? 'Alt+A' : 'Ctrl+A', run: () => this.inEditor('editor.selectAll') },
      ...(this.mac ? [{ label: `Settings: Mac style for moving in text (now ${this.cfg.macStyle ? 'on' : 'off'})`, keys: '', run: () => this.setMacStyle(!this.cfg.macStyle) }] : []),
      { label: 'Edit: Insert a snippet', keys: 'its word, Tab', run: () => (this.curDoc() ? (this.focusEditor(), snippets.list(this, this.curDoc())) : this.flash('no file open')) },
      ...(wtkeys.inWindowsTerminal() ? [{ label: 'Settings: Keys that Windows Terminal keeps (Ctrl+Shift+Up / Down)', keys: '', run: () => wtkeys.offer(this) }] : []),
      { label: 'Settings: Install a language server (errors, hints)', keys: '', run: () => install.list(this) },
      { label: 'Edit: Find every use of the word', keys: 'Shift+Alt+F12', run: () => refs.find(this, this.curDoc()) },
      { label: 'Edit: Rename the word everywhere', keys: 'F2', run: () => refs.rename(this, this.curDoc()) },
      { label: 'Edit: Undo the last rename or replace in files', keys: '', run: () => refs.undo(this) },
      { label: 'Errors: List all errors and warnings', keys: 'Ctrl+K X', run: () => problems.list(this) },
      { label: 'Errors: Next', keys: 'F8', run: () => problems.step(this, 1) },
      { label: 'Errors: Previous', keys: 'Shift+F8', run: () => problems.step(this, -1) },
      { label: 'Errors: Quick fix', keys: 'Ctrl+K .', run: () => (this.curDoc() ? (this.focusEditor(), void fixes.show(this, this.curDoc())) : this.flash('no file open')) },
      { label: 'Edit: Show what the call at the cursor takes', keys: 'Ctrl+K Space', run: () => (this.curDoc() ? (this.focusEditor(), params.show(this, this.curDoc(), { asked: true })) : this.flash('no file open')) },
      { label: 'Run: Run or build (project or open file)', keys: 'F5', run: () => runner.start(this) },
      { label: 'Run: Stop', keys: 'Shift+F5', run: () => runner.stop(this) },
      { label: 'Debug: Set or remove a breakpoint', keys: 'F9', run: () => this.inEditor('debug.breakpoint') },
      { label: 'Debug: Remove every breakpoint', keys: '', run: () => debug.clear(this) },
      ...(debug.paused(this) ? [['Go to the next line', 'F10', 'next'], ['Go into the call', 'F11', 'into'], ['Go on until this function is done', 'Shift+F11', 'out'], ['List the values here', 'Ctrl+K V', 'values']].map(([l, keys, c]) => ({ label: `Debug: ${l}`, keys, run: () => debug.paused(this) && this.runCommand(`debug.${c}`) })) : []),
      { label: 'Run: Choose what F5 runs', keys: 'Ctrl+F5', run: () => runner.pick(this) },
      { label: 'Claude Code: Ask about the selected lines, or the file', keys: 'Ctrl+K A', run: () => claude.ask(this, this.curDoc()) },
      { label: 'Claude Code: Open', keys: '', run: () => claude.open(this) },
      { label: 'View: Explorer', keys: `${P}${this.key('explorer')}`, run: () => this.toggleExplorer() },
      { label: 'Git: Changes (status, diff, stage)', keys: `${P}${this.key('git')}`, run: () => this.toggleGit() },
      { label: 'Git: Commit staged files', keys: 'c (git)', run: () => this.gitCommit() },
      { label: 'Git: Stage everything', keys: 'S (git)', run: () => (this.git.refresh(), this.git.root && conflicts.askStage(this, this.git.files(), () => (git(this.git.root, ['add', '-A']), this.git.refresh()))) },
      { label: 'Git: Go through the merge conflicts in this file', keys: 'Ctrl+K M', run: () => (this.curDoc() ? conflicts.walk(this, (this.focusEditor(), this.curDoc())) : this.flash('no file is open')) },
      { label: 'Git: Push', keys: 'P (git)', run: () => this.gitDo('push') },
      { label: 'Git: Pull', keys: 'p (git)', run: () => this.gitDo('pull') },
      { label: 'Git: Fetch', keys: 'f (git)', run: () => this.gitDo('fetch') },
      { label: 'Git: Switch or create a branch', keys: 'b (git)', run: () => this.gitDo('branches') },
      { label: 'Git: Stash the changes', keys: 'z (git)', run: () => this.gitDo('stash') },
      { label: 'Git: Bring back a stash', keys: 'Z (git)', run: () => this.gitDo('stashes') },
      { label: 'Git: History (all commits)', keys: 'l (git)', run: () => void history.log(this) },
      { label: 'Git: History of this file', keys: 'Ctrl+K H', run: () => void history.fileLog(this, this.curDoc()?.file) },
      { label: 'Git: Who changed each line (blame)', keys: 'Ctrl+K B', run: () => (this.curDoc() ? void history.toggleBlame(this, this.curDoc()) : this.flash('no file open')) },
      { label: 'Git: Commit that last changed this line', keys: 'Ctrl+K O', run: () => (this.curDoc() ? void history.lineCommit(this, this.curDoc()) : this.flash('no file open')) },
      { label: 'Git: Abort merge', keys: '', run: () => this.gitDo('abortMerge') },
      { label: 'Git: Scan for secrets (API keys, .env files)', keys: '', run: () => this.scanSecrets() },
      { label: 'View: Show / hide sidebar', keys: 'Ctrl+B', run: () => this.toggleSidebar() },
      { label: 'View: Redraw the screen', keys: 'Ctrl+L', run: () => this.repaint() },
      { label: 'Explorer: Refresh', keys: 'R', run: () => (forgetFiles(), this.explorer.refresh(), this.explorer.marks.poll(true)) },
      { label: 'Help: Keyboard reference', keys: '', run: () => this.openHelp() },
      { label: 'Help: Practise the keys (a short game)', keys: '', run: () => this.flash(this.coach ? 'you are in it' : `detach (Alt+${this.key('detach')}), then run: acd learn`, 10000) },
      { label: 'Help: List all key bindings', keys: '', run: () => this.showKeys() },
      { label: 'Settings: Open settings file', keys: '', run: () => this.openSettings() },
      { label: 'Settings: Change keys', keys: 'Ctrl+K Ctrl+S', run: () => keys.open(this) },
      { label: 'Settings: Choose colour theme', keys: 'Ctrl+K Ctrl+T', run: () => this.chooseTheme() },
      { label: 'Settings: Reload settings', keys: '', run: () => this.reloadSettings() },
      { label: 'Asciide: Detach (keep everything running)', keys: `${P}${this.key('detach')}`, run: () => this.detach() },
      { label: 'Asciide: Restart (run the newest version, keep files open)', keys: '', run: () => this.askRestart() },
      { label: `Asciide: Check for updates (this is ${VERSION})`, keys: '', run: () => this.askUpdate() },
      { label: 'Asciide: Quit', keys: `${P}${this.key('quit')}`, run: () => this.askQuit() },
    ];
  }

  // ---------------------------------------------------------------- layout

  layout() {
    const W = this.scr.cols;
    const H = this.scr.rows;
    const y = 1;
    const h = H - 2 - (this.coach ? COACH_ROWS : 0);
    const L = { side: null, editor: null, panel: null };
    let sw = 0;
    const want = this.cfg?.sidebarWidth ? Math.min(this.cfg.sidebarWidth, W - 30) : clamp(Math.round(W * 0.22), 24, 36);
    if (this.sidebar) sw = W < 70 ? (this.focus === 'explorer' ? W : 0) : want;
    if (sw) L.side = { x: 0, y, w: sw, h };
    const rx = sw;
    const rw = W - sw;
    if (rw < 10) return L;
    const ph = !this.panel ? 0 : this.panelMax ? h : clamp(Math.round(h * this.panelRatio), 5, h - 5);
    const eh = h - ph;
    if (eh > 0) L.editor = { x: rx, y, w: rw, h: eh };
    if (ph > 0) L.panel = { x: rx, y: y + eh, w: rw, h: ph };
    return L;
  }

  termSize() {
    const p = splitRects(this.layout().panel, this.panes.term, TERM_MIN).cur;
    return p ? { cols: Math.max(2, p.w - 2), rows: Math.max(1, p.h - 2) } : { cols: 80, rows: 24 };
  }

  editorPageH() {
    const e = this.layout().editor;
    return e ? Math.max(1, e.h - 2) : 10;
  }

  fixFocus() {
    const hv = this.hover;
    if (hv && (this.focus !== 'editor' || this.curDoc() !== hv.doc || hv.doc.cy !== hv.cy || hv.doc.cx !== hv.cx)) this.hover = null;
    const c = this.comp;
    if (c && (this.focus !== 'editor' || this.curDoc() !== c.doc || c.doc.cy !== c.line || c.doc.cx < c.start)) this.comp = null;
    const es = this.panes.editor;
    if (es) {
      if (es.other >= 0 && !this.wins[es.other]) es.other = -1;
      if (this.winIdx >= 0 && !this.wins[this.winIdx]) this.winIdx = -1;
      if (es.other < 0 && this.winIdx < 0) this.panes.editor = null;
    }
    if (!this.panes.editor && !this.wins[this.winIdx]) {
      const i = this.wins.findIndex(Boolean);
      if (i >= 0) this.winIdx = i;
    }
    const ts = this.panes.term;
    if (ts && (!this.terms[ts.other] || ts.other === this.termIdx)) this.panes.term = null;
    if (this.copy && (this.copy.t !== this.curTerm() || this.focus !== 'terminal')) this.copy = null;
    if (!this.terms[this.termIdx]) {
      const i = this.terms.findIndex(Boolean);
      if (i >= 0) this.termIdx = i;
    }
    if (this.focus === 'terminal' && (!this.curTerm() || !this.panel)) {
      this.panelMax = false;
      this.focus = 'editor';
    }
    if (this.focus === 'explorer' && !this.sidebar) this.focus = 'editor';
    if (this.focus === 'editor' && this.panelMax) this.panelMax = false;
  }

  // ---------------------------------------------------------------- drawing

  requestRender() {
    if (this.renderTimer || this.exiting || !this.attached) return;
    const wait = Math.max(0, 16 - (Date.now() - this.lastRender));
    this.renderTimer = setTimeout(() => {
      this.renderTimer = null;
      this.safe(() => this.renderNow());
    }, wait);
  }

  renderNow() {
    if (this.exiting || !this.attached) return;
    this.lastRender = Date.now();
    const scr = this.scr;
    scr.clear();
    const W = scr.cols;
    const H = scr.rows;
    const minH = this.coach ? COACH_MIN_H : 12;
    if (W < 40 || H < minH) {
      scr.text(0, 0, truncate(`Asciide needs at least 40x${minH} (now ${W}x${H})`, W), T.error);
      return scr.flush(null);
    }
    this.fixFocus();
    history.keepBlame(this);
    const L = this.layout();
    if (L.panel) {
      const { cur, other } = splitRects(L.panel, this.panes.term, TERM_MIN);
      this.terms.forEach((t, i) => {
        const r = other && i === this.panes.term.other ? other : cur;
        t?.resize(r.w - 2, r.h - 2);
      });
    }
    this.drawTitle(W);
    let cursor = null;
    if (L.side) this.drawExplorer(L.side);
    if (L.editor) cursor = this.drawEditor(L.editor) ?? cursor;
    if (L.panel) cursor = this.drawPanel(L.panel) ?? cursor;
    const pane = { x: 0, y: 1, w: W, h: H - 2 };
    if (this.sig && cursor && this.focus === 'editor' && !this.hover) params.render(this, cursor, pane, !!this.comp?.items.length && cursor.y + 1 + Math.min(8, this.comp.items.length) > H - 1);
    if (this.comp && cursor && this.focus === 'editor') this.comp.render(scr, cursor, { x: 0, y: 1, w: W, h: H - 2 });
    else if (this.hover && cursor && this.focus === 'editor') this.drawHover(cursor, { x: 0, y: 1, w: W, h: H - 2 });
    const statusCursor = this.drawStatus(W, H);
    if (this.searchOpen) cursor = this.search.render(scr, (s) => this.names(s));
    else if (this.palette) cursor = this.palette.render(scr);
    else if (this.textIn) cursor = statusCursor;
    else if (this.prompt || this.chord || this.pair) cursor = null;
    this.coach?.render(scr, H - 1 - COACH_ROWS);
    scr.flush(cursor);
  }

  drawTitle(W) {
    const s = this.scr;
    s.fill(0, 0, W, 1, ' ', T.bar);
    let x = s.text(0, 0, ' ASCIIDE ', T.brand);
    x += s.text(x, 0, ` ${SHORT_TAG}`, T.bar);
    if (this.session && W > 60) x += s.text(x + 2, 0, `[${this.session.id ? `${this.session.id}:` : ''}${this.session.name}]`, T.barKey) + 2;
    if (this.old && W > 60) x += s.text(x + 1, 0, ' OLD VERSION: F1 > Restart ', T.chord) + 1;
    if (Date.now() - this.branch.at > 3000) this.branch = { at: Date.now(), name: gitBranch(this.cwd) };
    const git = this.branch.name ? `  git:${this.branch.name}` : '';
    const room = W - x - 3;
    if (room > 8) {
      // Tight: first the user and computer go, then the end of the folder.
      let who = this.who;
      if (strWidth(who + git) > room) who = who.slice(who.indexOf('  ') + 2);
      if (room - strWidth(git) > 8) who = truncate(who, room - strWidth(git));
      const r = truncate(who + git, room) + ' ';
      s.text(W - strWidth(r), 0, r, T.barDim);
    }
  }

  drawExplorer(r) {
    const f = this.focus === 'explorer';
    const isGit = this.sideView === 'git';
    box(this.scr, r, f);
    const items = [{ label: 'EXPLORER', active: !isGit }, { label: 'GIT', active: isGit }];
    tabs(this.scr, r, items, f, `${this.key('explorer')} ${this.key('git')}`);
    if (isGit) this.git.render(this.scr, inner(r), f, (p) => this.rel(p));
    else this.explorer.render(this.scr, inner(r), f);
  }

  drawEditor(r) {
    const f = this.focus === 'editor';
    const sp = this.panes.editor;
    const { cur, other } = splitRects(r, sp, ED_MIN);
    const c = this.drawEditorPane(cur, this.winIdx, f, !!sp);
    if (other) this.drawEditorPane(other, sp.other, false, true);
    return c;
  }

  drawEditorPane(r, idx, f, split) {
    box(this.scr, r, f);
    const items = [];
    this.wins.forEach((d, i) => {
      if (d) items.push({ label: `${i + 1}:${d.title}${d.dirty ? '*' : ''}`, active: i === idx });
    });
    const Wk = this.key('window');
    tabs(this.scr, r, items.length ? items : [{ label: 'WELCOME', active: true }], f, split ? `${Wk} s o` : `${Wk} 1-9`);
    const d = this.wins[idx];
    if (d) {
      debug.attach(this, d);
      return d.render(this.scr, inner(r), f);
    }
    const ir = inner(r);
    if (split && items.length) {
      const lines = ['this half is empty', '', `${Wk} then 1-9   show a window here`, `${this.key('explorer')} or ${this.key('open')}       open a file into it`];
      lines.forEach((l, k) => this.scr.text(ir.x + 2, ir.y + 1 + k, truncate(l, ir.w - 3), k ? T.dim : T.text));
    } else this.drawWelcome(ir);
    return null;
  }

  drawPanel(r) {
    const f = this.focus === 'terminal';
    const sp = this.panes.term;
    const { cur, other } = splitRects(r, sp, TERM_MIN);
    const c = this.drawTermPane(cur, this.termIdx, f);
    if (other) this.drawTermPane(other, sp.other, false);
    return c;
  }

  drawTermPane(r, idx, f) {
    box(this.scr, r, f);
    const items = [];
    if (f && this.attached && this.terms[idx]) this.terms[idx].waiting = false; // the user is there now
    this.terms.forEach((t, i) => {
      if (t) items.push({ label: `${i + 1}:${this.termLabel(t)}`, active: i === idx });
    });
    const t = this.terms[idx];
    const back = t?.scrolledBack || 0;
    const hint = this.copy?.t === t ? (this.copy.byMouse ? 'SELECTED' : 'COPY MODE') : back ? `scrollback -${back}` : `${this.key('terminal')} 1-9`;
    tabs(this.scr, r, items.length ? items : [{ label: 'TERMINAL', active: true }], f, hint);
    const ir = inner(r);
    if (!t) {
      const msg = `no terminal open - ${this.mod()}${this.key('terminal')} then 1`;
      this.scr.text(ir.x + Math.max(0, Math.floor((ir.w - msg.length) / 2)), ir.y + Math.floor(ir.h / 2), truncate(msg, ir.w), T.dim);
      return null;
    }
    if (this.copy?.t === t) {
      const c = this.copy.render(this.scr, ir);
      return f ? c : null;
    }
    t.render(this.scr, ir);
    if (!f) return null;
    const c = t.cursor();
    return c ? { x: ir.x + c.x, y: ir.y + c.y } : null;
  }

  drawWelcome(r) {
    const s = this.scr;
    const cs = (w) => `${this.mod()}${this.key(w)}`;
    const rows = [
      [cs('terminal'), '1-9', 'terminals', 'n new  s split  m max  h hide'],
      [cs('window'), '1-9', 'windows', 'x close  s split  < > cycle'],
      [cs('explorer'), '', 'explorer', 'a new  r rename  d delete'],
      [cs('open'), '', 'open file', 'fuzzy search by name'],
      [cs('search'), '', 'search', 'in every file, F4 next result'],
      [cs('git'), '', 'git', 'commit, push, branches'],
      [cs('palette'), '', 'commands', 'all of them, with their keys'],
      [cs('quit'), '', 'quit', ''],
    ];
    if (this.session) rows.splice(7, 0, [cs('detach'), '', 'detach', 'keeps running; "acd" brings it back']);
    const f1 = `F1${this.mac ? ' (or fn+F1)' : ''} finds every command and its key`;
    const footer = process.platform === 'darwin' ? 'Alt = option key. Or press Ctrl+K, then the letter' : 'Ctrl+Shift+<key> works too where the terminal app does not use it itself';
    const keyW = Math.max(...rows.map((row) => row[0].length)) + 1;
    const wide = r.w >= keyW + 51;
    const rowW = (wide ? 49 : 20) + keyW;
    const showArt = r.h >= ART.length + rows.length + 3 && r.w >= ART[0].length + 2;
    const showTag = showArt && r.h >= ART.length + rows.length + 6;
    const total = (showArt ? ART.length + 1 : 0) + (showTag ? 2 : 0) + rows.length + 3;
    let y = r.y + Math.max(0, Math.floor((r.h - total) / 2));
    const center = (w) => r.x + Math.max(0, Math.floor((r.w - w) / 2));
    if (showArt) {
      for (const l of ART) s.text(center(l.length), y++, l, T.art);
      y++;
    }
    if (showTag) {
      const tag = r.w >= TAGLINE.length + 2 ? TAGLINE : SHORT_TAG;
      s.text(center(tag.length), y++, tag, T.text);
      y++;
    }
    const x0 = center(rowW);
    for (const [key, arg, name, more] of rows) {
      if (y >= r.y + r.h) break;
      let x = x0;
      x += s.text(x, y, key.padEnd(keyW), T.key, r.x + r.w - x);
      x += s.text(x, y, arg.padEnd(5), T.key, r.x + r.w - x);
      x += s.text(x, y, name.padEnd(11), T.text, r.x + r.w - x);
      if (wide) s.text(x, y, more, T.dim, r.x + r.w - x);
      y++;
    }
    y++;
    for (const [line, style] of [[f1, T.text], [footer, T.dim]]) {
      if (y < r.y + r.h) s.text(center(Math.min(line.length, r.w)), y++, truncate(line, r.w), style);
    }
  }

  // Draw text containing K() key markers; returns columns used.
  drawHint(x, y, maxW, markup, base = T.bar) {
    let used = 0;
    let key = false;
    for (const part of this.names(markup).split(/([\u0001\u0002])/)) {
      if (part === '\u0001') key = true;
      else if (part === '\u0002') key = false;
      else if (part) used += this.scr.text(x + used, y, part, key ? T.barKey : base, maxW - used);
    }
    return used;
  }

  hintWidth(markup) {
    return strWidth(this.names(markup).replace(/[\u0001\u0002]/g, ''));
  }

  chordHint(c) {
    const tail = ` ${K('esc')} cancel, any other key goes to the shell`;
    if (c.what === 'terminal') {
      const open = this.terms.map((t, i) => (t ? `${K(i + 1)}:${this.termLabel(t)}` : '')).filter(Boolean).join(' ');
      const free = this.terms.some((t) => !t) ? `  ${K('1-9')} empty = new shell ` : ' ';
      return open + free + ` ${K('n')} new ${K('x')} close ${K('s')} split ${K('o')} other ${K('c')} copy ${K('m')} max ${K('h')} hide ${K('+')}${K('-')} size ${K('esc')}${c.passthrough ? ' cancel, others: to the shell' : ''}`;
    }
    const open = this.wins.map((d, i) => (d ? `${K(i + 1)}:${d.title}` : '')).filter(Boolean).join(' ') || 'no windows open yet';
    return open + (c.passthrough ? ` ${tail}` : `   ${K('x')} close ${K('s')} split ${K('o')} other ${K('<')}${K('>')} cycle ${K('e')} explorer ${K('esc')}`);
  }

  // What can follow the first key of a pair; each command once, by the
  // shortest key that runs it.
  pairHint(first) {
    const keys = new Map();
    for (const [key, cmds] of pairsFrom(this.bindings, first)) {
      const c = cmds.find((x) => this.bindingApplies(COMMANDS[x].when));
      if (c && !(keys.get(c)?.length <= key.length)) keys.set(c, key);
    }
    const list = [...keys].map(([c, key]) => `${K(bindingLabel(key))} ${COMMANDS[c].label.toLowerCase().replace(/^go 20\b/, `go ${this.cfg.jumpLines}`)}`);
    const letters = this.afterCtrlK(first).map((w) => this.key(w)).join(' ');
    if (letters) list[process.platform === 'darwin' ? 'unshift' : 'push'](`${K(letters)} as with Alt`);
    return list.join('   ') + `   ${K('esc')} cancel`;
  }

  context() {
    if (this.focus === 'terminal') {
      const t = this.curTerm();
      if (!t) return '';
      if (this.copy?.byMouse) return 'copied   Esc or any key lets go of the selection';
      if (this.copy) return this.copy.status();
      if (t.run && !t.scrolledBack) return `${t.exited ? 'ended' : 'running'}: ${t.run.cmd}`;
      return (t.title || t.shellName) + (t.scrolledBack ? this.names('    [scrollback - Shift+PgDn or type to return]') : '');
    }
    if (this.focus === 'explorer' && this.sideView === 'git') {
      const st = this.git.st;
      if (!st) return this.git.error || '';
      const e = this.git.selected;
      return `${st.staged.length} staged, ${st.changes.length} changed${e ? `    ${e.staged ? 'staged' : 'changed'}: ${e.path}` : ''}`;
    }
    if (this.focus === 'explorer') return this.rel(this.explorer.selected?.path || this.cwd);
    const d = this.curDoc();
    if (!d) return `Enter or ${this.mod()}${this.key('explorer')}: browse files    ${this.mod()}${this.key('terminal')} then 1-9: terminals`;
    const dg = d.diags.get(d.cy);
    if (dg) return `${dg.sev === 1 ? 'error' : dg.sev === 2 ? 'warning' : 'note'}: ${dg.msg}`;
    const by = d.blame?.rev === d.rev && d.blame.lines[d.cy];
    if (by) return history.describe(by);
    return `${d.file ? this.rel(d.file) : d.title}${d.dirty ? ' *' : ''}    ${d.status()}`;
  }

  rel(p) {
    const r = path.relative(this.cwd, p);
    if (!r) return '.';
    return (r.startsWith('..') || path.isAbsolute(r) ? p : r).replace(/\\/g, '/');
  }

  // Status bar keys for what has the focus; null means the global ones.
  focusHints(P, k, room = Infinity) {
    const sk = (w) => `${P}${k(w)}`;
    if (this.focus === 'explorer' && this.sideView === 'git') return `${K('Enter')} diff ${K('Space')} stage ${K('c')} commit ${K('p')} pull ${K('P')} push ${K('b')} branch  ${sk('explorer')} files ${K('Ctrl+B')} hide  `;
    if (this.focus === 'explorer') return `${K('Enter')} open ${K('a')} new ${K('r')} rename ${K('d')} delete  ${sk('open')} find file ${K('Ctrl+B')} hide ${K('F1')} cmds  `;
    if (this.focus === 'terminal' && !this.copy && this.curTerm()?.run) return `${K('F5')} run again ${K('Shift+F5')} stop ${K('Ctrl+F5')} choose ${K('F4')} next error ${K('Ctrl+J')} hide ${K('F1')} cmds  `;
    if (this.focus === 'terminal' && !this.copy) return `${sk('terminal')} then ${K('n')} new ${K('s')} split ${K('c')} copy ${K('x')} close${lostKey(this.macApp, 'ctrl+pageup') ? ` ${K('>')} next ` : `  ${K('Ctrl+PgUp/Dn')} switch`} ${K('Ctrl+J')} hide ${K('F1')} cmds  `;
    if (this.focus === 'editor' && this.curDoc()) {
      const hints = [['Ctrl+S', 'save'], ['F5', 'run'], ['Ctrl+F', 'find'], ['Ctrl+G', 'line'], ['Ctrl+W', 'close'], ['Alt+1-9', 'window'], ['Ctrl+J', 'term'], ['Ctrl+B', 'side'], ['F1', 'cmds']];
      if (conflicts.conflictsOf(this.curDoc()).length) hints.unshift(['Ctrl+K M', 'solve conflicts']);
      const text = () => `${hints.map(([key, what]) => `${K(key)} ${what}`).join(' ')}  `;
      // In a narrow window the ones that F1 lists as well go first.
      for (const what of ['side', 'window', 'close', 'term', 'save', 'run']) {
        if (this.hintWidth(text()) < room) break;
        hints.splice(hints.findIndex((h) => h[1] === what), 1);
      }
      return text();
    }
    return null;
  }

  drawStatus(W, H) {
    const s = this.scr;
    const y = H - 1;
    s.fill(0, y, W, 1, ' ', T.bar);
    if (this.textIn) {
      const ti = this.textIn;
      let x = s.text(0, y, ` ${ti.label} `, T.chord) + 1;
      const extra = [ti.info?.(), ti.hint && this.names(ti.hint)].filter(Boolean).join('   ');
      const ew = extra && W - x > 50 ? Math.min(strWidth(extra) + 2, W - x - 30) : 0;
      if (ew) s.text(W - ew, y, truncate(extra, ew - 1), T.barDim);
      const fw = W - x - ew - 1;
      s.fill(x, y, fw, 1, ' ', T.input);
      return ti.line.render(s, x + 1, y, fw - 2, T.input);
    }
    if (this.prompt) {
      const x = s.text(0, y, ' ? ', T.chord);
      s.text(x + 1, y, truncate(this.names(this.prompt.text), W - x - 2), T.flash);
      return;
    }
    if (this.chord) {
      const x = s.text(0, y, ` ${this.key(this.chord.what)} > `, T.chord);
      this.drawHint(x + 1, y, W - x - 2, this.chordHint(this.chord));
      return;
    }
    if (this.pair) {
      const x = s.text(0, y, ` ${this.names(bindingLabel(this.pair))} > `, T.chord);
      this.drawHint(x + 1, y, W - x - 2, this.pairHint(this.pair));
      return;
    }
    const badge =
      this.focus === 'explorer' ? (this.sideView === 'git' ? ' GIT ' : ' EXPLORER ')
      : this.focus === 'terminal' ? ` ${this.copy && !this.copy.byMouse ? 'COPY' : 'TERMINAL'} ${this.termIdx + 1} `
      : this.curDoc() ? ` WINDOW ${this.winIdx + 1} `
      : this.panes.editor ? ' EDITOR '
      : ' WELCOME ';
    let x = s.text(0, y, badge, T.mode[this.focus]) + 1;
    const P = 'Alt+';
    const k = (w) => K(this.key(w));
    const note = this.note && this.note.until > Date.now() ? this.note : null;
    if (!note && debug.paused(this) && (this.focus === 'editor' || this.focus === 'terminal' && this.curTerm()?.run)) return void this.drawHint(x, y, W - x, debug.status(this, K));
    const text = note ? note.text : this.context();
    const need = strWidth(text) + 2;
    // A message, an error under the cursor or who changed the line needs the room more than key hints.
    const focusLong = note || this.focus === 'editor' && (this.curDoc()?.diags.get(this.curDoc().cy) || this.curDoc()?.blame) ? null : this.focusHints(P, k, W - x - Math.min(need, 28));
    const long = focusLong || `${P} ${k('terminal')} term ${k('window')} win ${k('explorer')} files ${k('search')} find ${k('git')} git ${k('palette')} cmds ${this.session ? `${k('detach')} detach ` : ''}${k('quit')} quit  `;
    const short = `${P}${k('terminal')}${k('window')}${k('explorer')}${k('search')}${k('git')}${k('palette')}${this.session ? k('detach') : ''}${k('quit')} `;
    const kbd = `kbd:${this.kbd}  `;
    let rw = 0;
    if (focusLong && W - x > this.hintWidth(long) + Math.min(need, 12)) {
      rw = this.hintWidth(long);
      this.drawHint(W - rw, y, rw, long);
    } else if (W - x > this.hintWidth(long) + kbd.length + Math.max(30, need)) {
      rw = kbd.length + this.hintWidth(long);
      const rx = W - rw;
      s.text(rx, y, kbd, T.barDim);
      this.drawHint(rx + kbd.length, y, rw - kbd.length, long);
    } else if (W - x > this.hintWidth(short) + Math.min(need, 40)) {
      rw = this.hintWidth(short);
      this.drawHint(W - rw, y, rw, short);
    }
    s.text(x, y, truncate(text, Math.max(0, W - x - rw - 1)), note ? (note.error ? T.error : T.flash) : T.bar);
  }
}
