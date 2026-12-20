import fs from 'node:fs';
import path from 'node:path';
import { T } from './theme.js';
import { truncate } from './width.js';

// File tree of the workspace folder, read lazily as folders are expanded.

function node(p, dir, depth, parent) {
  return { path: p, name: path.basename(p) || p, dir, depth, parent, expanded: false, children: null, error: null };
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

const BASE_HIDDEN = ['.git', '.hg', '.svn', '.DS_Store'];
let HIDDEN = new Set(BASE_HIDDEN);

// Extra names to hide (the "exclude" setting).
export function setHidden(names = []) {
  HIDDEN = new Set([...BASE_HIDDEN, ...names]);
}

function load(n) {
  try {
    const entries = fs.readdirSync(n.path, { withFileTypes: true });
    n.children = entries
      .filter((e) => !HIDDEN.has(e.name))
      .map((e) => {
        const p = path.join(n.path, e.name);
        return node(p, e.isDirectory() || (e.isSymbolicLink() && isDir(p)), n.depth + 1, n);
      })
      .sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    n.error = null;
  } catch (e) {
    n.children = [];
    n.error = e.code || 'unreadable';
  }
}

export class Explorer {
  constructor(root) {
    this.root = node(path.resolve(root), true, 0, null);
    this.root.expanded = true;
    load(this.root);
    this.sel = 0;
    this.top = 0;
    this.pageH = 10;
    this.marks = null; // GitMarks, when the app has them
    this.secrets = null; // SecretMarks, when pwnls looked
    this.rebuild();
  }

  rebuild() {
    this.rows = [];
    const walk = (n) => {
      this.rows.push(n);
      if (n.dir && n.expanded) for (const c of n.children) walk(c);
    };
    walk(this.root);
    this.sel = Math.max(0, Math.min(this.sel, this.rows.length - 1));
  }

  get selected() {
    return this.rows[this.sel];
  }

  toggle(n, open = !n.expanded) {
    if (!n.dir) return;
    if (open) this.reload(n); // read it fresh: it may have changed since
    n.expanded = open;
    this.rebuild();
  }

  // Re-read one folder, keeping the state (open, loaded) of entries that stay.
  reload(n) {
    if (!n.children) return load(n);
    const old = new Map(n.children.map((c) => [c.name, c]));
    load(n);
    n.children = n.children.map((c) => {
      const o = old.get(c.name);
      return o && o.dir === c.dir ? Object.assign(o, { depth: c.depth, error: c.error }) : c;
    });
  }

  // Re-read every open folder. Returns true when what is shown changed.
  refresh() {
    const keepPath = this.selected?.path;
    const before = this.rows.map((r) => r.path + (r.error || '')).join('\n');
    const again = (n) => {
      if (!n.dir || !n.expanded) return;
      this.reload(n);
      for (const c of n.children) again(c);
    };
    again(this.root);
    this.rebuild();
    const i = this.rows.findIndex((r) => r.path === keepPath);
    if (i >= 0) this.sel = i;
    return this.rows.map((r) => r.path + (r.error || '')).join('\n') !== before;
  }

  // Expand the folders leading to p and select it.
  reveal(p) {
    const rel = path.relative(this.root.path, p);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return;
    let n = this.root;
    for (const part of rel.split(/[\\/]/).filter(Boolean)) {
      if (!n.children) load(n);
      n.expanded = true;
      const c = n.children.find((x) => x.name === part);
      if (!c) break;
      n = c;
    }
    this.rebuild();
    const i = this.rows.indexOf(n);
    if (i >= 0) this.sel = i;
  }

  // Returns { open: path } or { action: 'add' | 'rename' | 'delete' | 'copyPath' }.
  handleKey(k) {
    if (k.ctrl || k.alt) return null;
    const n = this.selected;
    if (k.name === 'a') return { action: 'add' };
    if ((k.name === 'r' && !k.shift) || k.name === 'f2') return { action: 'rename' };
    if (k.name === 'd' || k.name === 'delete') return { action: 'delete' };
    if (k.name === 'y') return { action: 'copyPath' };
    if (k.name === 'r' && k.shift) {
      this.refresh();
      return null;
    }
    const move = (d) => {
      this.sel = Math.max(0, Math.min(this.rows.length - 1, this.sel + d));
    };
    switch (k.name) {
      case 'up': case 'k': move(-1); break;
      case 'down': case 'j': move(1); break;
      case 'pageup': move(-(this.pageH - 1)); break;
      case 'pagedown': move(this.pageH - 1); break;
      case 'home': case 'g': this.sel = k.shift && k.name === 'g' ? this.rows.length - 1 : 0; break;
      case 'end': this.sel = this.rows.length - 1; break;
      case 'right': case 'l':
        if (!n.dir) return { open: n.path };
        if (!n.expanded) this.toggle(n, true);
        else if (n.children.length) move(1);
        break;
      case 'left': case 'h':
        if (n.dir && n.expanded && n !== this.root) this.toggle(n, false);
        else if (n.parent) this.sel = this.rows.indexOf(n.parent);
        break;
      case 'enter': case 'space':
        if (!n.dir) return { open: n.path };
        if (n !== this.root) this.toggle(n);
        break;
    }
    return null;
  }

  render(scr, r, focused) {
    // Key hints at the bottom when there is room, like the git view.
    const hints = ['Enter open  a new', 'r rename  d delete', 'y path  R refresh'];
    if (r.h >= 12) {
      hints.forEach((h, i) => scr.text(r.x, r.y + r.h - hints.length + i, truncate(h, r.w), T.dim));
      r = { ...r, h: r.h - hints.length - 1 };
    }
    this.pageH = r.h;
    if (this.sel < this.top) this.top = this.sel;
    if (this.sel >= this.top + r.h) this.top = this.sel - r.h + 1;
    this.top = Math.max(0, Math.min(this.top, Math.max(0, this.rows.length - r.h)));
    for (let i = 0; i < r.h; i++) {
      const n = this.rows[this.top + i];
      if (!n) break;
      const y = r.y + i;
      const isSel = this.top + i === this.sel;
      const rowStyle = isSel ? (focused ? T.sel : T.selDim) : '';
      if (isSel) scr.fill(r.x, y, r.w, 1, ' ', rowStyle);
      const marker = n.dir ? (n.expanded ? 'v ' : '> ') : '  ';
      const label = ' '.repeat(n.depth * 2) + marker + n.name + (n.dir ? '/' : '');
      const risky = n !== this.root && r.w > 8 && !!this.secrets?.has(n);
      const mark = risky ? '!' : (n !== this.root && r.w > 8 && this.marks?.get(n.path)) || '';
      const st = isSel ? rowStyle : risky ? T.diagError : n.dir ? T.dir : T.file;
      const used = scr.text(r.x, y, truncate(label, mark ? r.w - 2 : r.w), st);
      if (mark) scr.text(r.x + r.w - 1, y, mark, isSel ? rowStyle : risky ? T.diagError : this.marks.style(mark));
      if (n.error && !mark && used + 2 < r.w) scr.text(r.x + used + 1, y, truncate(`!${n.error}`, r.w - used - 1), isSel ? rowStyle : T.dim);
    }
  }
}
