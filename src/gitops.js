import fs from 'node:fs';
import path from 'node:path';
import { forgetFiles } from './files.js';
import { git, gitAsync } from './git.js';
import { staleBlame } from './history.js';
import { Palette } from './palette.js';

// What the git view does beyond staging and committing: push, pull, fetch,
// branches and stashes. Nothing here forces, deletes or rewrites what is on
// the server, and nothing touches files while one of them has unsaved text.

const SLOW = 10 * 60 * 1000; // a big push or pull; killing git half way leaves a mess

// The one line worth showing from what git printed.
export function gitError(text) {
  const t = text || '';
  const over = /(?:local changes to the following files|untracked working tree files) would be overwritten[^\n]*\n\s+([^\n]+)/i.exec(t);
  if (over) return `${over[1].trim()} has changes git would overwrite: commit them, or stash them with z`;
  if (/could not read (Username|Password)|terminal prompts disabled|Authentication failed/i.test(t)) return 'the server wants a login: run "git push" once in a terminal';
  if (/Permission denied \(publickey|sign_and_send_pubkey/i.test(t)) return 'the server refused your SSH key (does it need ssh-add in a terminal?)';
  if (/Host key verification failed/i.test(t)) return 'unknown server: connect to it once with ssh in a terminal';
  if (/\[rejected\]|non-fast-forward|fetch first/i.test(t)) return 'the server has commits you do not have: pull first with p';
  if (/src refspec .* does not match any/i.test(t)) return 'nothing is committed yet';
  if (/Could not resolve host|unable to access|Connection (refused|timed out)/i.test(t)) return 'cannot reach the server';
  const lines = t.split('\n').map((l) => l.trim()).filter((l) => l && !/^hint:/.test(l));
  const best = lines.find((l) => /^(fatal|error):/.test(l)) || lines.find((l) => /^CONFLICT/.test(l)) || lines[0];
  return (best || 'git failed').replace(/^(fatal|error): /, '');
}

// ssh asks for passwords on the terminal itself, which is ours: it must fail
// instead. A command of the user's own is left alone.
async function network(root, args) {
  let ssh = process.env.GIT_SSH_COMMAND || process.env.GIT_SSH;
  if (!ssh) ssh = (await gitAsync(root, ['config', 'core.sshCommand'])).out.trim();
  return gitAsync(root, ssh ? args : ['-c', 'core.sshCommand=ssh -oBatchMode=yes', ...args], SLOW);
}

const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

// The open files that belong to the repository.
function docsIn(app, root) {
  const r = real(root);
  return app.wins.filter((d) => {
    if (!d?.file) return false;
    const rel = path.relative(r, path.join(real(path.dirname(d.file)), path.basename(d.file)));
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

// Show what git left on disk in the windows of these files. Text typed in the
// meantime is kept.
export function reload(app, docs) {
  let kept = '';
  for (const d of docs) {
    const i = app.wins.indexOf(d);
    if (i < 0) continue;
    let now;
    try {
      now = d.constructor.load(d.file);
    } catch (e) {
      if (e.code === 'ENOENT' && !d.dirty) app.wins[i] = null; // not in this version
      continue;
    }
    d.stamp = now.stamp;
    if (now.lines.join('\n') === d.lines.join('\n') && now.eol === d.eol) continue;
    if (d.dirty) {
      kept = d.title;
      continue;
    }
    if (d.readOnly || now.readOnly) app.wins[i] = now;
    else {
      d.setText(now.lines.join('\n'));
      d.eol = now.eol;
      d.dirty = false;
      app.lspTouch(d);
    }
  }
  return kept;
}

// Look at the repository again. Says why nothing can be done now, or ''.
function notReady(app, files) {
  const g = app.git;
  if (g.busy) return `git is still ${g.busy}`;
  g.refresh();
  if (!g.st) return g.error || 'not a git repository';
  const unsaved = files && docsIn(app, g.root).find((d) => d.dirty);
  return unsaved ? `${unsaved.title} is not saved: save it first` : '';
}

// Run one job in the background; its result is the message to show.
async function job(app, busy, work, files = false) {
  const g = app.git;
  const docs = files ? docsIn(app, g.root) : [];
  g.busy = busy;
  app.requestRender();
  let msg;
  try {
    msg = await work(g.root);
  } catch (e) {
    msg = `! ${e.message}`;
  }
  g.busy = '';
  const kept = reload(app, docs);
  if (kept) msg = `! ${kept} changed on disk too; your unsaved text was kept, saving replaces the other`;
  g.refresh();
  app.branch.at = 0;
  staleBlame(app);
  app.explorer.marks.poll(true);
  if (g.st?.changes.some((e) => e.code === 'U')) g.sel = 0; // conflicts come first
  if (files) {
    app.explorer.refresh();
    forgetFiles();
  }
  if (msg) app.flash(msg, 7000);
  app.requestRender();
}

const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const onBranch = (st) => !st.branch.startsWith('HEAD (');

// A question that comes up after a wait must not catch keys meant for
// something else: only while the git view still has the focus.
const watching = (app) => app.focus === 'explorer' && app.sideView === 'git' && !app.textIn && !app.palette && !app.searchOpen && !app.prompt && !app.chord;

export function push(app) {
  const no = notReady(app);
  if (no) return app.flash(`! ${no}`);
  const { root, st } = app.git;
  if (!onBranch(st)) return app.flash('! not on a branch: make one first with b');
  if (st.upstream && !st.gone) {
    return job(app, 'pushing...', async () => {
      const r = await network(root, ['push']);
      if (!r.ok) return `! not pushed: ${gitError(r.err)}`;
      return /Everything up-to-date/i.test(r.err) ? 'nothing to push' : `pushed ${st.ahead ? `${count(st.ahead, 'commit')} ` : ''}to ${st.upstream}`;
    });
  }
  const remotes = git(root, ['remote']).out.split('\n').filter(Boolean);
  if (!remotes.length) return app.flash('! no server to push to: "git remote add origin <url>" in a terminal');
  const to = remotes.includes('origin') ? 'origin' : remotes[0];
  app.ask(`Publish the branch ${st.branch} to ${to}?   y yes   n no`, (k) => {
    if (k.name === 'y') {
      job(app, 'publishing...', async () => {
        const r = await network(root, ['push', '-u', to, st.branch]);
        return r.ok ? `published ${st.branch} to ${to}` : `! not published: ${gitError(r.err)}`;
      });
    }
    return ['y', 'n', 'escape'].includes(k.name);
  });
}

export function fetch(app) {
  const no = notReady(app);
  if (no) return app.flash(`! ${no}`);
  return job(app, 'fetching...', async (root) => {
    const r = await network(root, ['fetch', '--prune']);
    if (!r.ok) return `! ${gitError(r.err)}`;
    app.git.refresh();
    const st = app.git.st;
    return st?.behind ? `${count(st.behind, 'new commit')} on ${st.upstream}: p pulls` : 'fetched: nothing new for this branch';
  });
}

export async function pull(app) {
  const no = notReady(app, true);
  if (no) return app.flash(`! ${no}`);
  const { st } = app.git;
  if (!onBranch(st)) return app.flash('! not on a branch');
  if (!st.upstream || st.gone) return app.flash('! this branch is not on a server yet: P publishes it');
  let apart = null;
  await job(app, 'pulling...', async (root) => {
    const f = await network(root, ['fetch']);
    if (!f.ok) return `! not pulled: ${gitError(f.err)}`;
    app.git.refresh();
    const now = app.git.st;
    if (!now) return `! ${app.git.error}`;
    if (!now.behind) return 'already up to date';
    if (now.ahead) {
      apart = now;
      return '';
    }
    const r = await gitAsync(root, ['merge', '--ff-only', '@{u}'], SLOW);
    return r.ok ? `pulled ${count(now.behind, 'commit')}` : `! not pulled: ${gitError(r.err || r.out)}`;
  }, true);
  if (!apart) return;
  const what = `${count(apart.ahead, 'commit')} here, ${apart.behind} on the server`;
  if (!watching(app)) return app.flash(`! ${what}: press p in the git view to join them`, 7000);
  app.ask(`${what}.   m merge   r rebase yours on top   Esc leave it`, (k) => {
    if (k.name === 'm' || k.name === 'r') join(app, k.name === 'r');
    return ['m', 'r', 'escape'].includes(k.name);
  });
  app.requestRender();
}

function join(app, rebase) {
  const no = notReady(app, true);
  if (no) return app.flash(`! ${no}`);
  return job(app, rebase ? 'rebasing...' : 'merging...', async (root) => {
    const r = await gitAsync(root, rebase ? ['rebase', '@{u}'] : ['merge', '--no-edit', '@{u}'], SLOW);
    if (r.ok) return rebase ? 'rebased your commits on top; P pushes them' : 'merged; P pushes it';
    if (!/^CONFLICT/m.test(`${r.out}\n${r.err}`)) return `! ${gitError(r.err || r.out)}`;
    if (!rebase) return '! both sides changed the same lines: Enter on a file marked U goes through them (F1 > Abort merge undoes it)';
    const undo = await gitAsync(root, ['rebase', '--abort'], SLOW);
    return undo.ok ? '! the rebase hit a conflict and was undone: merge instead (p, then m)' : `! the rebase stopped on a conflict: ${gitError(undo.err)}`;
  }, true);
}

export function abortMerge(app) {
  const no = notReady(app, true);
  if (no) return app.flash(`! ${no}`);
  if (!git(app.git.root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).ok) return app.flash('! no merge is under way');
  return job(app, 'undoing the merge...', async (root) => {
    const r = await gitAsync(root, ['merge', '--abort']);
    return r.ok ? 'the merge was undone' : `! ${gitError(r.err)}`;
  }, true);
}

// Tell git the user trusts this repository, if they say so. `then` runs after.
export function askTrust(app, dir, then) {
  app.ask("Trust this repository?   y yes   n no   Another user owns it, and a repository's settings can start programs", (k) => {
    if (k.name === 'y') {
      const r = git(app.cwd, ['config', '--global', '--add', 'safe.directory', dir]);
      app.git.refresh();
      app.branch.at = 0;
      app.explorer.marks.poll(true);
      if (!r.ok) app.flash(`! ${gitError(r.err)}`);
      else {
        app.flash('git trusts this repository now');
        then?.();
      }
    }
    return ['y', 'n', 'escape'].includes(k.name);
  });
  app.requestRender();
}

// Local branches, newest first, then those only a server has.
export function parseBranches(out, remotes) {
  const local = [];
  const far = [];
  for (const l of out.split('\n')) {
    const [ref, head, when, track] = l.split('\0');
    if (ref.startsWith('refs/heads/')) local.push({ name: ref.slice(11), current: head === '*', when, track });
    if (!ref.startsWith('refs/remotes/')) continue;
    const rest = ref.slice(13);
    const remote = remotes.filter((r) => rest.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
    const name = remote && rest.slice(remote.length + 1);
    if (name && name !== 'HEAD') far.push({ name, remote, when });
  }
  return [...local, ...far.filter((b) => !local.some((l) => l.name === b.name))];
}

export function branches(app) {
  const no = notReady(app);
  if (no) return app.flash(`! ${no}`);
  const { root } = app.git;
  const r = git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(HEAD)%00%(committerdate:relative)%00%(upstream:track,nobracket)', 'refs/heads', 'refs/remotes']);
  if (!r.ok) return app.flash(`! ${gitError(r.err)}`);
  const list = parseBranches(r.out, git(root, ['remote']).out.split('\n').filter(Boolean));
  const items = list.map((b) => ({
    label: `${b.current ? '* ' : '  '}${b.remote ? `${b.remote}/` : ''}${b.name}`,
    match: b.name,
    keys: [b.track, b.when].filter(Boolean).join('  '),
    run: () => switchTo(app, b),
  }));
  items.push({ label: '+ New branch from here', match: 'new branch', keys: '', run: () => newBranch(app) });
  app.palette = new Palette(items, { title: 'BRANCHES', note: ' branches', current: items[list.findIndex((b) => b.current)] });
}

function switchTo(app, b) {
  if (b.current) return app.flash(`already on ${b.name}`);
  const no = notReady(app, true);
  if (no) return app.flash(`! ${no}`);
  return job(app, 'switching...', async (root) => {
    const args = b.remote ? ['checkout', '-q', '-b', b.name, '--track', `${b.remote}/${b.name}`] : ['checkout', '-q', b.name, '--'];
    const r = await gitAsync(root, args, SLOW);
    return r.ok ? `on ${b.name}` : `! not switched: ${gitError(r.err)}`;
  }, true);
}

function newBranch(app) {
  app.askText({
    label: 'new branch',
    hint: 'starts from where you are, changes come along   Enter create   Esc cancel',
    onSubmit: (v) => {
      const name = v.trim().replace(/\s+/g, '-');
      if (!name) return;
      const no = notReady(app);
      if (no) return app.flash(`! ${no}`);
      return job(app, 'creating...', async (root) => {
        const r = await gitAsync(root, ['checkout', '-q', '-b', name]);
        return r.ok ? `on the new branch ${name}` : `! ${gitError(r.err)}`;
      });
    },
  });
}

export function stash(app) {
  const no = notReady(app, true);
  if (no) return app.flash(`! ${no}`);
  const n = new Set(app.git.files().map((f) => f.path)).size;
  if (!n) return app.flash('nothing to stash: no changes');
  app.askText({
    label: 'stash name',
    hint: `puts ${count(n, 'changed file')} away, new ones too; Z brings them back   Enter stash   Esc cancel`,
    onSubmit: (v) => {
      const again = notReady(app, true);
      if (again) return app.flash(`! ${again}`);
      return job(app, 'stashing...', async (root) => {
        const r = await gitAsync(root, ['stash', 'push', '-q', '-u', ...(v.trim() ? ['-m', v.trim()] : [])], SLOW);
        return r.ok ? 'stashed; Z brings it back' : `! not stashed: ${gitError(r.err || r.out)}`;
      }, true);
    },
  });
}

export function stashes(app) {
  const no = notReady(app);
  if (no) return app.flash(`! ${no}`);
  const r = git(app.git.root, ['stash', 'list', '--format=%H%x00%gs%x00%cr']);
  const list = r.out.split('\n').filter(Boolean).map((l) => l.split('\0'));
  if (!list.length) return app.flash('no stashes: z makes one');
  const items = list.map(([hash, name, when], i) => ({ label: name, keys: when, run: () => unstash(app, i, hash) }));
  app.palette = new Palette(items, { title: 'BRING BACK A STASH', note: ' stashes' });
}

function unstash(app, i, hash) {
  const no = notReady(app, true);
  if (no) return app.flash(`! ${no}`);
  return job(app, 'bringing it back...', async (root) => {
    const ref = `stash@{${i}}`;
    // the numbers move when a stash is added or used elsewhere
    if (git(root, ['rev-parse', ref]).out.trim() !== hash) return '! the stashes have changed: press Z again';
    // A pop git refuses still leaves the stash's new files behind, and those
    // block the next try. So look first.
    const names = async (args) => (await gitAsync(root, args)).out.split('\0').filter(Boolean);
    const touched = new Set(await names(['diff', '--name-only', '--no-renames', '-z', `${ref}^1`, ref]));
    const clash = app.git.files().find((f) => touched.has(f.path) || touched.has(f.orig))?.path
      ?? (await names(['ls-tree', '-r', '--name-only', '-z', `${ref}^3`])).find((f) => fs.existsSync(path.join(root, f)));
    if (clash) return `! not brought back, ${clash} is in the way: commit it, or stash it with z`;
    const r = await gitAsync(root, ['stash', 'pop', '-q', ref], SLOW);
    if (r.ok) return 'the stash is back';
    if (/^CONFLICT/m.test(`${r.out}\n${r.err}`)) return '! back, but some lines conflict: Enter on a file marked U goes through them. The stash is kept too';
    return `! not brought back, the stash is kept: ${gitError(r.err || r.out)}`;
  }, true);
}
