import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Doc } from './editor.js';
import { keyLabel } from './keybindings.js';
import { T } from './theme.js';
import { strWidth, truncate } from './width.js';

// "Practise the keys" (`acd learn`): small tasks in the real Asciide, on files
// in a folder of its own that goes away afterwards. A task is done when Asciide
// is in the state it asks for, so every way there counts. Keys are named as the
// user's own settings have them.

const NICE = ['Yes!', 'Well done.', 'Exactly.', 'Got it.', 'Smooth.'];
const HINT_AFTER = 10000; // from memory: how long to think before the key shows
const PAUSE = 1100;
export const COACH_ROWS = 4;
export const COACH_MIN_H = 18; // of the whole screen

const STORY = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`);
STORY[71] = 'line 72: here lies the gold';

// Fill the folder with something to open, search and change.
export function plant(dir) {
  fs.mkdirSync(path.join(dir, 'island'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'story.txt'), `${STORY.join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'practice.txt'), 'Practise the keys here.\n');
  fs.writeFileSync(path.join(dir, 'island', 'palm.txt'), 'A palm tree.\n');
  fs.writeFileSync(path.join(dir, 'island', 'cave.txt'), 'Dark in here.\nIn the corner stands a treasure chest.\n');
}

// Put a file in window 1 as it was at first, with the cursor on `line`.
function fresh(app, name, text, line = 1) {
  const p = path.join(app.cwd, name);
  fs.writeFileSync(p, text);
  app.wins[0] = Doc.load(p);
  app.winIdx = 0;
  app.wins[0].gotoLine(line);
  app.setFocus('editor');
  return app.wins[0];
}
const story = (app, line) => fresh(app, 'story.txt', `${STORY.join('\n')}\n`, line);
const practice = (app, lines, line) => fresh(app, 'practice.txt', `${lines.join('\n')}\n`, line);
const text = (d) => d.lines.join('\n').trimEnd();
const named = (app, name) => path.basename(app.curDoc()?.file || '') === name;
const count = (app) => app.terms.filter(Boolean).length;

// { say: what to do, how(k): the keys, setup(app): what the check needs,
// done(app, s) }. No task counts on the one before it.
export const TASKS = [
  { id: 'explorer', say: 'Go to the list of files, the explorer.', how: (k) => k.letter('explorer'), setup: (a) => void story(a), done: (a) => a.focus === 'explorer' },
  { id: 'back', say: 'Go from the explorer back to the text.', how: (k) => `${k.letter('explorer')} again, or ${k.letter('window')} then W`, setup: (a) => (story(a), a.toggleExplorer()), done: (a) => a.focus === 'editor' },
  { id: 'terminal', say: 'Go to terminal 1.', how: (k) => `${k.letter('terminal')} then 1`, setup: (a) => void story(a), done: (a) => a.focus === 'terminal' },
  { id: 'open', say: 'Open the file palm.txt by its name.', how: (k) => `${k.letter('open')}, type palm, Enter`, setup: (a) => void story(a), done: (a) => named(a, 'palm.txt') && !a.palette },
  { id: 'window', say: 'Two files are open. Go to window 1.', how: (k) => `${k.letter('window')} then 1`, setup: (a) => { story(a); a.openPath(path.join(a.cwd, 'island', 'palm.txt')); }, done: (a) => a.focus === 'editor' && a.winIdx === 0 },
  { id: 'line', say: 'Go to line 40.', how: () => 'Ctrl+G, type 40, Enter', setup: (a) => void story(a), done: (a) => a.curDoc()?.cy === 39 && !a.textIn },
  { id: 'far', say: 'You are on line 10. Go 50 lines down from here.', how: () => 'Ctrl+G, type +50, Enter', setup: (a) => void story(a, 10), done: (a) => a.curDoc()?.cy === 59 && !a.textIn },
  { id: 'jump', say: (a) => `Move ${a.cfg.jumpLines} lines down in one go.`, how: (k, a) => `${k.cmd('editor.jumpDown')}   or F1, type "${a.cfg.jumpLines} lines down", Enter`, setup: (a) => void story(a), done: (a) => a.curDoc()?.cy === Math.min(a.cfg.jumpLines, a.curDoc().lines.length - 1) && !a.palette },
  { id: 'find', say: 'Find the word gold in this file.', how: () => 'Ctrl+F, type gold', setup: (a) => { a.lastSearch = ''; story(a); }, done: (a) => a.curDoc()?.cy === 71 && a.curDoc().search === 'gold' },
  { id: 'move', say: 'Put the lines in order: move this one up.', how: (k) => k.cmd('editor.moveLineUp'), setup: (a) => void practice(a, ['one', 'three', 'two', 'four'], 3), done: (a) => named(a, 'practice.txt') && text(a.curDoc()) === 'one\ntwo\nthree\nfour' },
  { id: 'delete', say: 'Delete the whole line the cursor is on.', how: (k, a) => (a.kbd === 'kitty' ? k.cmd('editor.deleteLine') : k.cmd('editor.deleteLine', 'ctrl+k ctrl+k')), setup: (a) => void practice(a, ['keep me', 'this line has to go', 'keep me too'], 2), done: (a) => named(a, 'practice.txt') && text(a.curDoc()) === 'keep me\nkeep me too' },
  { id: 'undo', say: 'Oh no, the line "very important" was deleted! Undo that.', how: () => 'Ctrl+Z', setup: (a) => { practice(a, ['something', 'very important', 'something else'], 2).deleteLines(); }, done: (a) => named(a, 'practice.txt') && a.curDoc().lines.includes('very important') },
  { id: 'every', say: 'Change all three cats to dog at once.', how: (k) => `${k.cmd('editor.selectNextMatch')} three times, then type dog`, setup: (a) => void practice(a, ['cat', 'one more cat', 'the last cat']), done: (a) => named(a, 'practice.txt') && text(a.curDoc()) === 'dog\none more dog\nthe last dog' },
  { id: 'save', say: 'This file has changes. Save it.', how: () => 'Ctrl+S', setup: (a) => { practice(a, ['save me']).insertText('please '); }, done: (a) => named(a, 'practice.txt') && !a.curDoc().dirty },
  { id: 'search', say: 'Some file mentions a treasure chest. Search them all and open it.', how: (k) => `${k.letter('search')}, type treasure chest, Enter`, setup: (a) => void story(a), done: (a) => named(a, 'cave.txt') && !a.searchOpen },
  { id: 'newfile', say: 'You are in the explorer. Make a new file, hello.txt.', how: () => 'a, type hello.txt, Enter', setup: (a) => {
    for (const d of ['', 'island']) fs.rmSync(path.join(a.cwd, d, 'hello.txt'), { force: true });
    story(a);
    a.explorer.refresh();
    a.toggleExplorer();
  }, done: (a) => ['', 'island'].some((d) => fs.existsSync(path.join(a.cwd, d, 'hello.txt'))) },
  { id: 'newterm', say: 'Start one more terminal.', how: (k) => `${k.letter('terminal')} then N`, setup: (a) => (story(a), { n: count(a) }), done: (a, s) => count(a) > s.n },
  { id: 'split', say: 'Split the terminal, to see two side by side.', how: (k) => `${k.letter('terminal')} then S`, setup: (a) => (story(a), a.focusTerminal()), done: (a) => !!a.panes.term },
  { id: 'closeterm', say: 'Two terminals are open. Close this one.', how: (k) => `${k.letter('terminal')} then X`, setup: (a) => { story(a); a.newTerminal(); return { n: count(a) }; }, done: (a, s) => count(a) < s.n },
  { id: 'hide', say: 'Hide the terminal, for more room to write.', how: (k) => `${k.letter('terminal')} then H`, setup: (a) => (story(a), a.focusTerminal()), done: (a) => !a.panel },
  { id: 'palette', say: 'The one to remember: open the list with every command and key.', how: (k) => k.cmd('view.commandPalette'), setup: (a) => void story(a), done: (a) => !!a.palette },
];

const shuffled = (list) => {
  const l = [...list];
  for (let i = l.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [l[i], l[j]] = [l[j], l[i]];
  }
  return l;
};

// Runs the tasks over an App: sees every key first, draws the box at the bottom.
export class Coach {
  constructor(app, { tasks = TASKS, now = Date.now, mix = shuffled } = {}) {
    Object.assign(this, { app, all: tasks, now, mix });
    this.stage = 'intro'; // intro | task | praise | end
    this.memory = false; // keys hidden at first?
    this.results = []; // { task, ok, hinted }
    this.note = '';
  }

  begin(memory, tasks = this.all) {
    this.memory = memory;
    this.tasks = memory ? this.mix(tasks) : tasks;
    this.results = [];
    this.startedAt = this.now();
    this.next();
  }

  get task() {
    return this.tasks?.[this.results.length];
  }

  next() {
    this.note = '';
    this.tidy();
    if (!this.task) {
      this.stage = 'end';
      this.seconds = Math.round((this.now() - this.startedAt) / 1000);
      return;
    }
    this.stage = 'task';
    this.since = this.now();
    this.hinted = false;
    this.state = this.task.setup(this.app) || {};
  }

  // Close what the last task left open, so that each one starts the same.
  tidy() {
    const a = this.app;
    a.textIn = a.prompt = a.chord = a.pair = a.palette = a.comp = a.hover = a.note = null;
    a.searchOpen = a.panelMax = false;
    a.panes = { editor: null, term: null };
    a.sidebar = a.panel = true;
    a.sideView = 'explorer';
    for (const t of a.terms.filter(Boolean).slice(1)) a.dropTerminal(t);
    a.wins.fill(null);
    a.winIdx = 0;
    if (!count(a)) a.newTerminal();
    a.note = null;
  }

  finish(ok) {
    this.praise = ok ? NICE[this.results.length % NICE.length] : 'Skipped. You can do the missed ones again at the end.';
    this.shown = this.task;
    this.results.push({ task: this.task, ok, hinted: this.hinted });
    this.stage = 'praise';
    this.since = this.now();
  }

  // Look whether the task is done; called after keys and now and then.
  tick() {
    if (this.stage === 'praise' && this.now() - this.since >= PAUSE) this.next();
    else if (this.stage === 'task') {
      if (this.task.done(this.app, this.state)) this.finish(true);
      else if (this.memory && !this.hinted && this.now() - this.since >= HINT_AFTER) this.hinted = true;
    }
  }

  get missed() {
    return this.results.filter((r) => !r.ok || r.hinted).map((r) => r.task);
  }

  // True when the key was for the coach and Asciide should not see it.
  onKey(k) {
    const plain = !k.ctrl && !k.alt;
    if (!this.app.textIn && !this.app.prompt && this.app.matchPrefix(k)?.what === 'quit') return this.app.exit(0, { discard: true }), true;
    if (k.name === 'mouse') {
      this.note = 'No mouse in here: this is about the keys.';
      return true;
    }
    if (this.stage === 'praise') {
      if (k.name === 'enter') this.next();
      return true;
    }
    if (this.stage === 'task') {
      this.note = '';
      if (!(k.ctrl && !k.alt && !k.shift && k.name === 'n')) return false;
      if (this.memory && !this.hinted) this.hinted = true;
      else this.finish(false);
      return true;
    }
    if (plain && (k.name === '1' || (k.name === 'enter' && this.stage === 'intro'))) this.begin(false);
    else if (plain && k.name === '2') this.begin(true);
    else if (plain && k.name === '3' && this.stage === 'end' && this.missed.length) this.begin(false, this.missed);
    else if (k.name === 'escape') this.app.exit(0, { discard: true });
    return true;
  }

  // The keys of a command as set now, or how to run it without any.
  keys() {
    const a = this.app;
    return {
      letter: (what) => {
        const l = a.key(what);
        if (!a.mac) return `Alt+${l}`;
        // Option may type signs; these work whatever the terminal is set to.
        const ctrl = ['terminal', 'explorer', 'open'].includes(what) && /^[teo]$/i.test(l);
        return `Alt+${l} (or Ctrl+${ctrl ? '' : 'K '}${l})`;
      },
      cmd: (cmd, best) => {
        const key = a.keyOf(cmd, best);
        return key ? keyLabel(key) : `${a.key('palette')} (no key is set for this)`;
      },
    };
  }

  // [title, line, line]
  lines() {
    const quit = `Alt+${this.app.key('quit')} leaves`;
    if (this.stage === 'intro') {
      return ['PRACTISE THE KEYS', this.app.mac ? `${this.all.length} small tasks, in files of their own. Alt is your option key.` : `${this.all.length} small tasks in the real Asciide. Nothing here touches your own files.`, '1  show me the keys      2  from memory, a hint after a while      Esc  leave'];
    }
    if (this.stage === 'end') {
      const good = this.results.length - this.missed.length;
      const time = `${Math.floor(this.seconds / 60)}:${String(this.seconds % 60).padStart(2, '0')}`;
      const again = this.missed.length ? `      3  only the ${this.missed.length} I missed` : '';
      return [`DONE  ${good} of ${this.results.length}  in ${time}`, good < this.results.length ? 'The rest come with practice. F1 always shows every command and its key.' : this.memory ? 'All of them from memory. You know Asciide!' : 'All done. Now try it from memory.', `1  with the keys      2  from memory${again}      Esc  leave`];
    }
    const { results: r, tasks } = this;
    if (this.stage === 'praise') return [`TASK ${r.length} OF ${tasks.length}`, this.praise, `It was: ${this.how(this.shown)}`];
    const t = this.task;
    const hidden = this.memory && !this.hinted;
    return [`TASK ${r.length + 1} OF ${tasks.length}`, typeof t.say === 'function' ? t.say(this.app) : t.say, this.note || (hidden ? 'Which keys?' : `Press ${this.how(t)}`), `Ctrl+N ${hidden ? 'hint' : 'skip'}   ${quit}`];
  }

  how(t) {
    return t.how(this.keys(), this.app);
  }

  render(scr, y) {
    const W = scr.cols;
    const [title, one, two, foot = ''] = this.lines().map((l) => this.app.names(l));
    scr.fill(0, y, W, COACH_ROWS, ' ', T.overlay);
    for (const yy of [y, y + COACH_ROWS - 1]) {
      scr.fill(1, yy, W - 2, 1, '=', T.overlayBorder);
      for (const x of [0, W - 1]) scr.set(x, yy, '+', T.overlayBorder);
    }
    for (const yy of [y + 1, y + 2]) for (const x of [0, W - 1]) scr.set(x, yy, '|', T.overlayBorder);
    const x = 2 + scr.text(2, y, `[ ${title} ]`, T.overlayBorder);
    if (this.tasks && this.stage !== 'end') {
      const bar = ` ${this.results.map((r) => (!r.ok ? '-' : r.hinted ? 'o' : '*')).join('')}${'.'.repeat(this.tasks.length - this.results.length)} `;
      if (x + strWidth(bar) + 3 < W) scr.text(W - 2 - strWidth(bar), y, bar, T.overlayBorder);
    }
    scr.text(2, y + 1, truncate(one, W - 4), T.overlay);
    scr.text(2, y + 2, truncate(two, W - 4), this.stage === 'task' ? T.overlaySel : T.overlayDim);
    if (foot) scr.text(2, y + 3, truncate(` ${foot} `, W - 4), T.overlayDim);
  }
}

// `acd learn`: resolves with the exit code once the user leaves.
export async function runLearn() {
  const { App } = await import('./app.js');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'asciide-practice-'));
  plant(dir);
  process.env.ASCIIDE_NO_LSP = '1'; // no language servers for a few lines of text
  return new Promise((resolve) => {
    const app = new App({ cwd: dir });
    app.coach = new Coach(app);
    app.onExit = async (code) => {
      clearInterval(timer);
      try {
        // Not rmSync: Windows holds the folder until our shell has ended, and
        // that needs this process to go on meanwhile.
        await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      } catch {
        /* something still has it open; the system clears it */
      }
      resolve(code);
    };
    const timer = setInterval(() => app.safe(() => (app.coach.tick(), app.requestRender())), 250);
    app.start();
    // Nothing in here is worth bringing back after a crash.
    app.keeper?.close({ discard: true });
    app.keeper = null;
    app.coach.tidy();
    app.requestRender();
  });
}
