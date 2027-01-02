import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Talking to a program that is being debugged. Both kinds have the same
// methods: breaks({ file: [lines] }) then start(), go(how), vars(frame),
// more(ref), evaluate(text, frame), close(); and tell on.paused({ frames,
// reason, text }), on.resumed() and on.ended(). Lines count from 1.

const WAIT = 10000;

// Questions that get an answer with the same number.
class Asker {
  constructor() {
    this.waiting = new Map();
    this.n = 0;
  }

  ask(send) {
    return new Promise((ok, no) => {
      const id = ++this.n;
      const timer = setTimeout(() => this.answer(id, null, 'no answer'), WAIT);
      timer.unref?.();
      this.waiting.set(id, { ok, no, timer });
      send(id);
    });
  }

  answer(id, value, error) {
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    clearTimeout(w.timer);
    if (error) w.no(new Error(error));
    else w.ok(value);
  }

  end() {
    for (const id of [...this.waiting.keys()]) this.answer(id, null, 'the program ended');
  }
}

// Lines of JSON to and from a port of this computer; first the secret word.
function lines(text, message, close) {
  const [port, word] = text.trim().split(' ');
  const sock = net.connect(Number(port), '127.0.0.1');
  sock.setEncoding('utf8');
  sock.write(`${word}\n`);
  let parts = [];
  sock.on('data', (d) => {
    const got = d.split('\n');
    parts.push(got[0]);
    for (const next of got.slice(1)) {
      message(JSON.parse(parts.join('')));
      parts = [next];
    }
  });
  sock.on('error', () => {});
  sock.on('close', close);
  return { send: (m) => sock.destroyed || sock.write(`${JSON.stringify(m)}\n`), end: () => sock.end() };
}

export class PyConn {
  constructor(text, on) {
    this.asker = new Asker();
    this.sock = lines(text, (m) => {
      if (m.id) this.asker.answer(m.id, m.vars, m.error);
      else if (m.event === 'paused') on.paused(m);
      else if (m.event === 'resumed') on.resumed();
    }, () => {
      this.asker.end();
      on.ended();
    });
  }

  send(m) {
    this.sock.send(m);
  }

  breaks(files) {
    this.send({ cmd: 'breaks', files });
  }

  start() {} // it does, with the first breakpoints

  go(how) {
    this.send({ cmd: how });
  }

  vars(frame) {
    return this.asker.ask((id) => this.send({ cmd: 'vars', id, frame }));
  }

  more(ref) {
    return this.asker.ask((id) => this.send({ cmd: 'more', id, ref }));
  }

  evaluate(text, frame) {
    return this.asker.ask((id) => this.send({ cmd: 'eval', id, text, frame })).then(([v]) => v);
  }

  close() {
    this.send({ cmd: 'quit' });
    this.sock.end();
  }
}

const HIDDEN = new Set(['exports', 'require', 'module', '__filename', '__dirname']);
const quoted = (s) => JSON.stringify(s.length > 300 ? `${s.slice(0, 300)}...` : s);
const small = (p) => (p.type === 'string' ? quoted(p.value ?? '') : p.type === 'function' ? 'f()' : p.type === 'object' && p.subtype !== 'null' ? (p.subtype === 'array' ? p.value || '[..]' : '{..}') : String(p.value));

// A value of the inspector as a short text.
export function describe(v) {
  if (!v) return '';
  if (v.type === 'string') return quoted(v.value);
  if (v.type === 'undefined') return 'undefined';
  if (v.type === 'function') return `function ${/^(?:async\s+)?(?:function\s*\*?\s*)?([\w$]+)\s*\(/.exec(v.description || '')?.[1] || ''}`.trim();
  if (v.type !== 'object' || v.subtype === 'null') return v.unserializableValue ?? String(v.value ?? v.description);
  const p = v.preview;
  if (v.subtype === 'error') return String(v.description).split('\n')[0];
  if (!p) return v.description || v.className;
  const more = p.overflow ? ', ...' : '';
  if (p.entries) return `${v.description} {${p.entries.map((e) => (e.key ? `${e.key.description} => ` : '') + e.value.description).join(', ')}${more}}`;
  if (v.subtype === 'array') return `[${p.properties.map(small).join(', ')}${more}]`;
  if (v.subtype === 'date' || v.subtype === 'regexp') return v.description;
  const name = v.className === 'Object' ? '' : `${v.className} `;
  return `${name}{${p.properties.map((x) => `${x.name}: ${small(x)}`).join(', ')}${more}}`;
}

// Matches the file however Node writes it: as a URL or as a path, and by each
// of these names for it.
export function urlRegex(...files) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[a-z]/gi, (c) => (process.platform === 'win32' ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c));
  // Newer versions of Node write "~" in a URL as %7E.
  const all = files.flatMap((f) => [pathToFileURL(f).href, pathToFileURL(f).href.replaceAll('~', '%7E'), pathToFileURL(f).href.replaceAll('%7E', '~'), f]);
  return `^(?:${[...new Set(all)].map(esc).join('|')})(?:\\?.*)?$`;
}

export class NodeConn {
  constructor(text, on, isMine, namesOf = (f) => [f]) {
    this.on = on;
    this.isMine = isMine;
    this.namesOf = namesOf;
    this.asker = new Asker();
    this.set = [];
    this.urls = new Map(); // a frame only has the number of its script
    this.sock = lines(text, (m) => this.message(m), () => {
      this.asker.end();
      on.ended();
    });
  }

  call(method, params = {}) {
    return this.asker.ask((id) => this.sock.send({ id, method, params }));
  }

  message(m) {
    if (m.id) return this.asker.answer(m.id, m.result, m.error);
    if (m.method === 'Debugger.scriptParsed') return void this.urls.set(m.params.scriptId, m.params.url);
    if (m.method === 'Debugger.paused') return this.paused(m.params);
    if (m.method === 'Debugger.resumed') {
      this.frames = null;
      return this.on.resumed();
    }
  }

  paused({ callFrames, reason, data }) {
    const all = callFrames.map((f) => ({ f, file: this.fileOf(f.url || this.urls.get(f.location.scriptId) || '') }));
    const mine = all.filter((x) => x.file && this.isMine(x.file));
    if (!mine.length) return void this.call('Debugger.resume').catch(() => {});
    this.frames = mine.map((x) => x.f);
    const error = reason === 'exception' || reason === 'promiseRejection';
    this.on.paused({
      reason: error ? 'exception' : 'line',
      text: error ? describe(data) : '',
      frames: mine.map(({ f, file }) => ({ name: f.functionName, file, line: f.location.lineNumber + 1 })),
    });
  }

  fileOf(url) {
    try {
      return url.startsWith('file:') ? fileURLToPath(url) : path.isAbsolute(url) ? url : null;
    } catch {
      return null;
    }
  }

  async breaks(files) {
    const old = this.set;
    this.set = [];
    const quiet = (p) => p.catch(() => null);
    await Promise.all(old.map((id) => quiet(this.call('Debugger.removeBreakpoint', { breakpointId: id }))));
    const made = Object.entries(files).flatMap(([file, lines]) => lines.map((n) => quiet(this.call('Debugger.setBreakpointByUrl', { lineNumber: n - 1, urlRegex: urlRegex(...this.namesOf(file)) }))));
    for (const r of await Promise.all(made)) if (r) this.set.push(r.breakpointId);
  }

  async start(files) {
    await this.call('Runtime.enable');
    await this.call('Debugger.enable');
    await this.call('Debugger.setBlackboxPatterns', { patterns: ['^node:', '[/\\\\]node_modules[/\\\\]'] });
    await this.call('Debugger.setPauseOnExceptions', { state: 'uncaught' });
    await this.breaks(files);
    this.sock.send({ start: true });
  }

  go(how) {
    const method = { go: 'resume', next: 'stepOver', into: 'stepInto', out: 'stepOut' }[how];
    this.call(`Debugger.${method}`).catch(() => {});
  }

  row(p) {
    const v = p.value;
    return { name: p.name, value: describe(v), ref: v?.objectId && v.type === 'object' && v.subtype !== 'null' ? v.objectId : null };
  }

  async more(ref) {
    const { result } = await this.call('Runtime.getProperties', { objectId: ref, ownProperties: true, generatePreview: true });
    return result.filter((p) => p.value && p.enumerable !== false).slice(0, 200).map((p) => this.row(p));
  }

  async vars(i) {
    const f = this.frames?.[i];
    if (!f) return [];
    const out = [];
    const seen = new Set();
    for (const s of f.scopeChain) {
      if (!['local', 'block', 'closure', 'module', 'catch', 'script'].includes(s.type) || !s.object.objectId) continue;
      for (const v of await this.more(s.object.objectId)) {
        if (seen.has(v.name) || HIDDEN.has(v.name)) continue;
        seen.add(v.name);
        out.push(v);
      }
    }
    if (f.this?.objectId && f.this.className !== 'Object') out.push(this.row({ name: 'this', value: f.this }));
    return out;
  }

  async evaluate(text, i) {
    const r = await this.call('Debugger.evaluateOnCallFrame', { callFrameId: this.frames?.[i]?.callFrameId, expression: text, generatePreview: true, silent: true });
    if (r.exceptionDetails) throw new Error(describe(r.result) || r.exceptionDetails.text);
    return this.row({ name: '', value: r.result });
  }

  close() {
    this.sock.end();
  }
}
