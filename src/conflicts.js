import fs from 'node:fs';
import path from 'node:path';
import { sameFile } from './files.js';
import { git } from './git.js';

// Merge conflicts: git writes both versions into the file, between marks.
//   <<<<<<< HEAD          the upper version follows
//   ||||||| 1234567       (only with git's diff3 style) what both started from
//   =======               the lower version follows
//   >>>>>>> origin/main

const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const cut = (s) => (s.length > 24 ? `${s.slice(0, 23)}~` : s);

// [{ start, base, mid, end, upper, lower }]: line numbers of the marks (base
// is null without that part) and what git calls the two versions.
export function parseConflicts(lines) {
  const out = [];
  let c = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const ch = l.charCodeAt(0);
    if (ch !== 60 && ch !== 61 && ch !== 62 && ch !== 124) continue; // < = > |
    if (/^<{7}( |$)/.test(l)) c = { start: i, base: null, mid: null, end: null, upper: l.slice(8).trim(), lower: '' };
    else if (!c) continue;
    else if (/^\|{7}( |$)/.test(l) && c.mid === null && c.base === null) c.base = i;
    else if (l === '=======' && c.mid === null) c.mid = i;
    else if (/^>{7}( |$)/.test(l) && c.mid !== null) {
      out.push({ ...c, end: i, lower: l.slice(8).trim() });
      c = null;
    }
  }
  return out;
}

// The conflicts of a window, looked up again only when its text changed.
export function conflictsOf(d) {
  if (d.isDiff) return [];
  const had = d.conflictsAt;
  if (had?.rev === d.rev && had.lines === d.lines && had.n === d.lines.length) return had.list;
  const list = parseConflicts(d.lines);
  d.conflictsAt = { rev: d.rev, lines: d.lines, n: d.lines.length, list };
  return list;
}

// Which part a line is in: 'mark' | 'upper' | 'base' | 'lower' | null.
export function partOf(list, ln) {
  const c = list.find((x) => ln >= x.start && ln <= x.end);
  if (!c) return null;
  if (ln === c.start || ln === c.base || ln === c.mid || ln === c.end) return 'mark';
  if (ln > c.mid) return 'lower';
  return c.base !== null && ln > c.base ? 'base' : 'upper';
}

// The lines that stay for 'upper', 'lower' or 'both'.
export function linesOf(lines, c, what) {
  const upper = lines.slice(c.start + 1, c.base ?? c.mid);
  const lower = lines.slice(c.mid + 1, c.end);
  return what === 'upper' ? upper : what === 'lower' ? lower : [...upper, ...lower];
}

// What git is in the middle of: 'merge' | 'pick' | 'rebase' | 'stash' (a stash
// that was brought back leaves no trace, so it is what remains) | null.
export function underWay(root) {
  if (!root) return null;
  const r = git(root, ['rev-parse', '--absolute-git-dir']);
  if (!r.ok) return null;
  const has = (f) => fs.existsSync(path.join(r.out.trim(), f));
  if (has('rebase-merge') || has('rebase-apply')) return 'rebase';
  if (has('MERGE_HEAD')) return 'merge';
  if (has('CHERRY_PICK_HEAD') || has('REVERT_HEAD')) return 'pick';
  return 'stash';
}

// Git puts the branch it builds on first. In a merge that is yours; in a rebase
// or with a stash, your own work is the lower version.
const mineIsLower = (job, c) => c?.lower === 'Stashed changes' || job === 'rebase' || job === 'stash';

const entryOf = (app, file) => app.git.st?.changes.find((e) => e.code === 'U' && sameFile(app.git.abs(e), file)) || null;

function look(app) {
  if (!app.git.busy) app.git.refresh();
  return app.git.root && underWay(app.git.root);
}

// Go through the conflicts of a window from the cursor on, asking each time.
export function walk(app, d) {
  if (!d) return;
  if (d.readOnly) return app.flash('! this window is read-only');
  let list = conflictsOf(d);
  if (!list.length) return finish(app, d);
  const entry = (look(app), entryOf(app, d.file));
  const job = entry && underWay(app.git.root);
  let i = Math.max(0, list.findIndex((c) => c.end >= d.cy));
  let rev;
  const show = () => {
    const c = list[i];
    d.extra = [];
    d.anchor = null;
    d.cy = c.start;
    d.setX(0);
    d.top = Math.max(0, c.start - 2);
    rev = d.rev;
    const [mine, theirs] = mineIsLower(job, c) ? [c.lower, c.upper] : [c.upper, c.lower];
    const name = (s) => (s ? ` (${cut(s)})` : '');
    const more = list.length > 1 ? '   n next   p previous' : '';
    app.ask(`Conflict ${i + 1} of ${list.length}: keep   m mine${name(mine)}   t theirs${name(theirs)}   b both${more}   Esc edit by hand`, onKey);
  };
  const onKey = (k) => {
    if (k.name === 'escape') {
      app.flash('Ctrl+K M goes on with the conflicts', 5000);
      return true;
    }
    if (d.rev !== rev || app.curDoc() !== d) {
      app.flash('! stopped: the file changed in the meantime');
      return true;
    }
    // look around in a long one, or take the last choice back
    const move = ['up', 'down', 'pageup', 'pagedown'].includes(k.name) && !k.ctrl && !k.alt && !k.shift;
    const undo = k.ctrl && !k.alt && k.name === 'z';
    if (move || undo) {
      d.handleKey(k, app.editorPageH());
      if (undo) {
        app.lspTouch(d);
        list = conflictsOf(d);
        if (!list.length) return true;
        i = Math.min(i, list.length - 1);
        show();
      }
      return false;
    }
    if (k.ctrl || k.alt) return false;
    if (k.name === 'n' || k.name === 'p') {
      i = (i + (k.name === 'n' ? 1 : list.length - 1)) % list.length;
      show();
      return false;
    }
    if (!['m', 't', 'b'].includes(k.name)) return false;
    const c = list[i];
    const lower = (k.name === 'm') === mineIsLower(job, c);
    choose(d, c, k.name === 'b' ? 'both' : lower ? 'lower' : 'upper');
    app.lspTouch(d);
    list = conflictsOf(d);
    if (list.length) {
      i %= list.length;
      show();
      return false;
    }
    app.prompt = null;
    finish(app, d);
    return false; // finish() may have asked something itself
  };
  show();
}

// Put the chosen lines in the place of a conflict, as one step to undo.
export function choose(d, c, what) {
  const keep = linesOf(d.lines, c, what);
  d.lastKind = '';
  if (!d.edit('conflict')) return;
  // piece by piece: too many lines at once are too many arguments
  d.lines = [...d.lines.slice(0, c.start), ...keep, ...d.lines.slice(c.end + 1)];
  if (!d.lines.length) d.lines = [''];
  d.lastKind = '';
  d.anchor = null;
  d.cy = Math.min(c.start, d.lines.length - 1);
  d.setX(0);
  d.hlFrom = 0;
}

// No conflict is left in the window: offer to save it and tell git.
function finish(app, d) {
  look(app);
  const e = d.file && entryOf(app, d.file);
  if (!e) return app.flash(d.dirty ? 'no conflicts left   Ctrl+S saves' : 'no conflicts in this file');
  app.ask(`No conflicts left in ${d.title}. ${d.dirty ? 'Save it and mark' : 'Mark'} it as resolved?   y yes   n look at it first`, (k) => {
    if (k.name === 'y') {
      if (conflictsOf(d).length) app.flash('! stopped: the file changed in the meantime');
      else {
        try {
          if (d.dirty) app.flash(d.save() || '');
          resolved(app, e, app.git.stage(e));
        } catch (err) {
          app.flash(`! not saved: ${err.message}`);
        }
      }
    } else if (k.name === 'n') app.flash('Ctrl+K M asks again', 5000);
    return ['y', 'n', 'escape'].includes(k.name);
  });
}

// Say how it goes on, and go back to the list for the next file.
function resolved(app, e, r) {
  const g = app.git;
  const job = underWay(g.root);
  g.refresh();
  app.explorer.marks.poll(true);
  if (!r.ok) return app.flash(`! ${r.err.split('\n')[0] || 'git failed'}`);
  const left = (g.st?.changes || []).filter((x) => x.code === 'U').length;
  if (app.sideView !== 'git' || !app.sidebar || app.focus !== 'explorer') {
    app.sideView = 'git';
    app.sidebar = true;
    app.setFocus('explorer');
  }
  g.sel = 0;
  const then = { merge: 'c commits the merge', pick: 'c commits it', rebase: 'run "git rebase --continue" in a terminal' }[job] || 'the stash is still kept too';
  app.flash(`${e.path} is resolved   ${left ? `${count(left, 'file')} to go: Enter` : `none left: ${then}`}`, 10000);
}

const onDisk = (g, e) => {
  try {
    return fs.readFileSync(g.abs(e));
  } catch {
    return null;
  }
};
const hasMarks = (g, e) => parseConflicts((onDisk(g, e)?.toString('utf8') || '').split(/\r?\n/)).length > 0;

// Enter on a file marked U in the git view.
export function open(app, e) {
  const g = app.git;
  if (g.busy) return app.flash(`! git is still ${g.busy}`);
  const buf = onDisk(g, e);
  const both = e.xy === 'UU' || e.xy === 'AA';
  if (buf && both && !buf.subarray(0, 8000).includes(0)) {
    app.openFile(g.abs(e));
    const d = app.curDoc();
    if (!sameFile(d?.file, g.abs(e))) return;
    app.focusEditor();
    if (!d.readOnly) {
      d.cy = 0;
      return walk(app, d);
    }
  }
  const act = (args) => {
    const r = args.reduce((had, a) => (had && !had.ok ? had : git(g.root, [...a, '--', e.path])), null);
    app.followDisk();
    resolved(app, e, r);
  };
  if (both) {
    const lower = mineIsLower(underWay(g.root), null);
    return app.ask(`${e.path} cannot be joined line by line: keep   m mine   t theirs   Esc neither yet`, (k) => {
      if (k.name === 'm' || k.name === 't') act([['checkout', '-q', (k.name === 'm') === lower ? '--theirs' : '--ours'], ['add']]);
      return ['m', 't', 'escape'].includes(k.name);
    });
  }
  const why = e.xy === 'DD' ? 'both sides deleted or moved it' : e.xy === 'DU' || e.xy === 'UD' ? 'one side deleted it, the other changed it' : 'one side added it here in a move';
  app.ask(`${e.path}: ${why}.   ${buf ? 'k keep the file   ' : ''}d delete it   Esc neither yet`, (k) => {
    if (k.name === 'k' && buf) act([['add']]);
    else if (k.name === 'd') act([['rm', '-q', '-f']]);
    else return k.name === 'escape';
    return true;
  });
}

// Staging a file tells git its conflict is solved. Ask when it does not look so.
export function askStage(app, entries, go) {
  const bad = entries.filter((e) => e.code === 'U' && hasMarks(app.git, e));
  if (!bad.length) return go();
  const more = bad.length > 1 ? ` and ${bad.length - 1} more` : '';
  app.ask(`${bad[0].path}${more} still has conflict marks in it. Stage anyway?   y yes   n no (Enter on it goes through them)`, (k) => {
    if (k.name === 'y') go();
    return ['y', 'n', 'escape'].includes(k.name);
  });
}

// The message git prepared for the merge under way; null when there is none.
export function mergeMessage(root) {
  if (underWay(root) !== 'merge') return null;
  try {
    const f = path.join(git(root, ['rev-parse', '--absolute-git-dir']).out.trim(), 'MERGE_MSG');
    return fs.readFileSync(f, 'utf8').split('\n')[0].trim();
  } catch {
    return '';
  }
}
