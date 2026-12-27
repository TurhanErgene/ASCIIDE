// A small Language Server Protocol client: the same completion and error
// engines VS Code uses (pyright or pylsp for Python, and others), spoken to
// over stdin/stdout. Only what Asciide uses: completions, diagnostics, definitions,
// references, renames, quick fixes, parameter hints and the names in a file.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

// What to do when none of them is installed.
export const HOW_TO = {
  py: 'npm install -g pyright',
  js: 'npm install -g typescript-language-server typescript@5',
  c: `install clangd${process.platform === 'linux' ? ', on Debian or Ubuntu: sudo apt install clangd' : ' (it comes with LLVM)'}`,
  verilog: 'install Verible: https://github.com/chipsalliance/verible',
};

// Language (highlight.js id) -> servers to try, first one installed wins.
export const DEFAULT_SERVERS = {
  py: [['pyright-langserver', '--stdio'], ['basedpyright-langserver', '--stdio'], ['pylsp']],
  js: [['typescript-language-server', '--stdio']],
  c: [['clangd']],
  verilog: [['verible-verilog-ls'], ['svls']],
};

const LANGUAGE_ID = { verilog: 'verilog', py: 'python', c: 'cpp', sh: 'shellscript', rb: 'ruby', lua: 'lua', ps: 'powershell', json: 'json', css: 'css' };
export function languageId(lang, file) {
  if (lang?.id === 'js') {
    const ext = path.extname(file || '').toLowerCase();
    return ext === '.ts' || ext === '.mts' || ext === '.cts' ? 'typescript' : ext === '.tsx' ? 'typescriptreact' : ext === '.jsx' ? 'javascriptreact' : 'javascript';
  }
  if (lang?.id === 'c' && /\.c$|\.h$/i.test(file || '')) return 'c';
  return LANGUAGE_ID[lang?.id] || lang?.id || 'plaintext';
}

// LSP CompletionItemKind -> a short tag for the list.
const KINDS = { 1: 'text', 2: 'meth', 3: 'fn', 4: 'ctor', 5: 'fld', 6: 'var', 7: 'cls', 8: 'intf', 9: 'mod', 10: 'prop', 12: 'val', 13: 'enum', 14: 'kw', 15: 'snip', 21: 'const', 22: 'strc' };
export const kindName = (k) => KINDS[k] || '';

export function findExecutable(name) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const e of exts) {
      const p = path.join(dir, name + e);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

// Reads Content-Length framed JSON messages from a stream.
export function frameReader(onMessage) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const m = /content-length:\s*(\d+)/i.exec(buf.subarray(0, end).toString('ascii'));
      if (!m) {
        buf = buf.subarray(end + 4);
        continue;
      }
      const len = Number(m[1]);
      if (buf.length < end + 4 + len) return;
      const body = buf.subarray(end + 4, end + 4 + len).toString('utf8');
      buf = buf.subarray(end + 4 + len);
      try {
        onMessage(JSON.parse(body));
      } catch {
        /* a broken message: skip it */
      }
    }
  };
}

export const uriOf = (file) => pathToFileURL(file).href;
export const fileOf = (uri) => {
  try {
    // servers write the drive as c%3A, everything else here as C:
    return fileURLToPath(uri).replace(/^[a-z]:/, (d) => d.toUpperCase());
  } catch {
    return null;
  }
};

// Character offset in UTF-16 units, which is what LSP counts.
const utf16 = (s) => s.length;

// A definition answer is a Location, a list of them, or LocationLinks.
export function locationOf(r) {
  const l = [].concat(r || [])[0];
  if (!l) return null;
  const file = fileOf(l.targetUri || l.uri);
  const range = l.targetSelectionRange || l.targetRange || l.range;
  if (!file || !range) return null;
  return { file, line: range.start.line, col: range.start.character };
}

// Hover contents come as a string, { kind, value }, { language, value } or a
// list of those. Markdown is kept readable: code fences and rules are dropped.
export function hoverText(c) {
  if (!c) return '';
  if (Array.isArray(c)) return c.map(hoverText).filter(Boolean).join('\n\n');
  const s = typeof c === 'string' ? c : String(c.value ?? '');
  return s
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => !/^\s*(```|---+\s*$)/.test(l))
    .map((l) => l.replace(/\\([\\`*_{}\[\]()#+\-.!<>])/g, '$1'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Without a language server: the first line that looks like it defines
// "word", in the given documents in order. Returns { doc, line, col }.
export function findDefinition(word, docs) {
  const w = word.replace(/[$]/g, '\\$&');
  const res = [
    new RegExp(`\\b(def|function\\*?|class|interface|type|enum|struct|fn|func|sub|proc|module|macro|let|const|var|local)\\s+(${w})\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:async\\s+)?(?:static\\s+)?(${w})\\s*(?:=(?!=)|\\([^)]*\\)\\s*\\{)`),
  ];
  for (const re of res)
    for (const doc of docs)
      for (let i = 0; i < doc.lines.length; i++) {
        const m = re.exec(doc.lines[i]);
        if (!m) continue;
        const col = m.index + m[0].lastIndexOf(word);
        return { doc, file: doc.file, line: i, col };
      }
  return null;
}

export class LspClient {
  constructor({ cmd, args = [], root, onDiagnostics = () => {}, onExit = () => {} }) {
    this.root = root;
    this.onDiagnostics = onDiagnostics;
    this.onExit = onExit;
    this.nextId = 1;
    this.pending = new Map();
    this.docs = new Map(); // uri -> { version, text }
    this.ready = false;
    this.caps = null; // what it can do, once it has said so
    this.onApply = null; // takes the changes a command of ours asks for
    this.queue = [];
    this.dead = false;
    const win = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    this.proc = spawn(win ? `"${cmd}"` : cmd, args, { cwd: root, stdio: ['pipe', 'pipe', 'ignore'], shell: win, windowsHide: true });
    this.proc.on('error', () => this.die());
    this.proc.on('exit', () => this.die());
    this.proc.stdin.on('error', () => this.die());
    this.proc.stdout.on('data', frameReader((m) => this.onMessage(m)));
    this.request('initialize', {
      processId: process.pid,
      rootUri: uriOf(root),
      workspaceFolders: [{ uri: uriOf(root), name: path.basename(root) }],
      capabilities: {
        textDocument: {
          synchronization: { didSave: true },
          completion: { completionItem: { snippetSupport: false, documentationFormat: ['plaintext'], labelDetailsSupport: true } },
          publishDiagnostics: {},
          definition: {},
          references: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          rename: {},
          codeAction: {
            codeActionLiteralSupport: { codeActionKind: { valueSet: ['', 'quickfix', 'refactor', 'source', 'source.organizeImports'] } },
            isPreferredSupport: true, disabledSupport: true, dataSupport: true, resolveSupport: { properties: ['edit'] },
          },
          signatureHelp: { signatureInformation: { documentationFormat: ['plaintext'], parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true } },
          hover: { contentFormat: ['plaintext', 'markdown'] },
        },
        workspace: { workspaceFolders: true, configuration: true, workspaceEdit: { documentChanges: true }, applyEdit: true, executeCommand: {} },
      },
    }, true).then((r) => {
      this.caps = r?.capabilities || {};
      this.ready = true;
      this.notify('initialized', {});
      for (const f of this.queue.splice(0)) f();
    }, () => this.die());
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    for (const p of this.pending.values()) p.reject(new Error('language server stopped'));
    this.pending.clear();
    this.onExit();
  }

  write(msg) {
    if (this.dead) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...msg }), 'utf8');
    try {
      this.proc.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
      this.proc.stdin.write(body);
    } catch {
      this.die();
    }
  }

  can(what) {
    return !this.caps || !!this.caps[what];
  }

  // Requests and notifications wait until the server is initialized.
  whenReady(f) {
    if (this.ready) f();
    else this.queue.push(f);
  }

  request(method, params, now = false, timeout = 8000) {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(new Error('language server stopped'));
      const id = this.nextId++;
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeout);
      this.pending.set(id, { resolve: (v) => (clearTimeout(t), resolve(v)), reject: (e) => (clearTimeout(t), reject(e)) });
      const go = () => this.write({ id, method, params });
      if (now) go();
      else this.whenReady(go);
    });
  }

  notify(method, params) {
    this.whenReady(() => this.write({ method, params }));
  }

  onMessage(m) {
    if (m.id !== undefined && (m.result !== undefined || m.error) && !m.method) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message || 'error'));
      else p.resolve(m.result);
      return;
    }
    if (m.method === 'textDocument/publishDiagnostics') return this.onDiagnostics(m.params);
    if (m.id !== undefined && m.method) {
      // Requests from the server: answer simply so it does not wait.
      let result = null;
      if (m.method === 'workspace/configuration') result = (m.params?.items || []).map(() => null);
      else if (m.method === 'workspace/workspaceFolders') result = [{ uri: uriOf(this.root), name: path.basename(this.root) }];
      else if (m.method === 'workspace/applyEdit') {
        // only what the user has just asked for
        result = { applied: false };
        try {
          if (this.onApply) result.applied = !!this.onApply(m.params?.edit);
        } catch (e) {
          result.failureReason = e.message;
        }
      }
      this.write({ id: m.id, result });
    }
  }

  // Tell the server about the document's current text (open or change).
  sync(doc, langId) {
    if (!doc.file) return;
    const uri = uriOf(doc.file);
    const text = doc.lines.join('\n');
    const known = this.docs.get(uri);
    if (!known) {
      this.docs.set(uri, { version: 1, text });
      this.notify('textDocument/didOpen', { textDocument: { uri, languageId: langId, version: 1, text } });
    } else if (known.text !== text) {
      known.version++;
      known.text = text;
      this.notify('textDocument/didChange', { textDocument: { uri, version: known.version }, contentChanges: [{ text }] });
    }
  }

  saved(doc) {
    if (doc.file && this.docs.has(uriOf(doc.file))) this.notify('textDocument/didSave', { textDocument: { uri: uriOf(doc.file) } });
  }

  // The document's window is gone: the file on disk counts again.
  close(uri) {
    if (this.docs.delete(uri)) this.notify('textDocument/didClose', { textDocument: { uri } });
  }

  // Files written behind the server's back.
  changed(files) {
    if (files.length) this.notify('workspace/didChangeWatchedFiles', { changes: files.map((f) => ({ uri: uriOf(f), type: 2 })) });
  }

  // Every use of the symbol, its definition included: [{ file, line, col, len }].
  async references(doc, line, cx) {
    const r = await this.request('textDocument/references', {
      textDocument: { uri: uriOf(doc.file) },
      position: { line, character: utf16(doc.lines[line].slice(0, cx)) },
      context: { includeDeclaration: true },
    }, false, 30000);
    return (r || []).map((l) => {
      const { start, end } = l.range;
      return { file: fileOf(l.uri), line: start.line, col: start.character, len: end.line === start.line ? end.character - start.character : 0 };
    }).filter((l) => l.file);
  }

  // The edits that rename the symbol: a WorkspaceEdit, or null.
  rename(doc, line, cx, newName) {
    return this.request('textDocument/rename', {
      textDocument: { uri: uriOf(doc.file) },
      position: { line, character: utf16(doc.lines[line].slice(0, cx)) },
      newName,
    }, false, 30000);
  }

  // The functions, classes and so on in the document, as the server lists them.
  symbols(doc) {
    return this.request('textDocument/documentSymbol', { textDocument: { uri: uriOf(doc.file) } }, false, 20000);
  }

  // Fixes and other changes on offer for a range, and for these errors in it.
  async actions(doc, range, diagnostics) {
    return (await this.request('textDocument/codeAction', { textDocument: { uri: uriOf(doc.file) }, range, context: { diagnostics } })) || [];
  }

  // What the call around the cursor takes, as the server says it.
  signature(doc, line, cx) {
    return this.request('textDocument/signatureHelp', { textDocument: { uri: uriOf(doc.file) }, position: { line, character: cx } }, false, 4000);
  }

  // Where the symbol under the cursor is defined: { file, line, col } or null.
  async definition(doc, line, cx) {
    const r = await this.request('textDocument/definition', {
      textDocument: { uri: uriOf(doc.file) },
      position: { line, character: utf16(doc.lines[line].slice(0, cx)) },
    });
    return locationOf(r);
  }

  // What the server says about the symbol under the cursor, as plain text.
  async hover(doc, line, cx) {
    const r = await this.request('textDocument/hover', {
      textDocument: { uri: uriOf(doc.file) },
      position: { line, character: utf16(doc.lines[line].slice(0, cx)) },
    });
    return hoverText(r?.contents);
  }

  async completion(doc, line, cx) {
    const r = await this.request('textDocument/completion', {
      textDocument: { uri: uriOf(doc.file) },
      position: { line, character: utf16(doc.lines[line].slice(0, cx)) },
    });
    const items = Array.isArray(r) ? r : r?.items || [];
    return items;
  }

  stop() {
    if (this.dead) return;
    this.request('shutdown', null, false, 1000).catch(() => {}).finally(() => {
      this.write({ method: 'exit' });
      setTimeout(() => this.proc.kill(), 500);
    });
  }
}
