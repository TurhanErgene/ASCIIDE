import { findDefinition } from './lsp.js';
import { T } from './theme.js';

// Parameter hints: while the arguments of a call are typed, what it takes,
// with the current one marked. From the language server, or else from the
// line in the open files that defines the function.
// app.sig: { doc, at, call, label, spans: [[from, to]], active, more }

const UP = 30; // lines to look back for the start of the call
const NOT_CALLS = new Set('if for while switch catch return def function func fn fun class and or not in is elif match with await yield typeof sizeof super new del lambda async except assert else do case'.split(' '));

// The line with its strings and comment blanked out, so that brackets and
// commas in them do not count.
function bare(line, lang) {
  let out = '';
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\') {
        out += '  ';
        i++;
        continue;
      }
      if (c === q) q = null;
      out += ' ';
    } else if (lang?.quotes?.includes(c)) {
      q = c;
      out += ' ';
    } else if (lang?.line && line.startsWith(lang.line, i)) break;
    else out += c;
  }
  return { text: out, open: !!q };
}

// The call around a place in the text: { name, y, x, commas }, or null.
export function callAt(lines, cy, cx, lang) {
  let depth = 0;
  let commas = 0;
  for (let y = cy; y >= Math.max(0, cy - UP); y--) {
    const { text } = bare(y === cy ? lines[y].slice(0, cx) : lines[y], lang);
    for (let x = text.length - 1; x >= 0; x--) {
      const c = text[x];
      if (')]}'.includes(c)) depth++;
      else if ('([{'.includes(c)) {
        if (depth) {
          depth--;
          continue;
        }
        if (c === '{' && !text.slice(x + 1).trim() && y !== cy) return null; // a block, not an argument
        const m = c === '(' && /([\p{L}\p{N}_$]+)(?:<[^<>()]*>)?\s*$/u.exec(text.slice(0, x));
        if (m) {
          const before = text.slice(0, m.index);
          if (NOT_CALLS.has(m[1]) || /\b(?:def|function|func|fn|fun|class|module)\s+$/.test(before)) return null;
          return { name: m[1], y, x, commas };
        }
        commas = 0; // a list or a group: it is one argument of what is around it
      } else if (c === ',' && !depth) commas++;
      else if (c === ';' && !depth) return null;
    }
  }
  return null;
}

// "name(a, b)" cut into parameters: the places of each in the label.
export function spansOf(label) {
  const from = label.indexOf('(') + 1;
  const spans = [];
  let depth = 0;
  let a = from;
  for (let i = from; i < label.length; i++) {
    const c = label[i];
    if ('([{<'.includes(c)) depth++;
    else if (depth && (')]}'.includes(c) || (c === '>' && label[i - 1] !== '='))) depth--;
    else if (!depth && (c === ',' || c === ')')) {
      if (label.slice(a, i).trim()) spans.push([a + label.slice(a, i).search(/\S/), i]);
      a = i + 1;
      if (c === ')') break;
    }
  }
  return spans;
}

// A server's answer as { label, spans, active, more }.
export function fromAnswer(r, name) {
  const list = r?.signatures;
  if (!list?.length) return null;
  const s = list[r.activeSignature || 0] || list[0];
  const pre = s.label.startsWith('(') ? name : '';
  let from = 0;
  const spans = (s.parameters || []).map(({ label }) => {
    if (Array.isArray(label)) return [label[0] + pre.length, label[1] + pre.length];
    const i = s.label.indexOf(label, from);
    if (i < 0) return [0, 0];
    from = i + label.length;
    return [i + pre.length, from + pre.length];
  });
  return { label: (pre + s.label).replace(/\s/g, ' '), spans, active: s.activeParameter ?? r.activeParameter ?? 0, more: list.length - 1 };
}

// Without a server: the definition's own line in an open file.
function fromText(app, d, call) {
  const hit = findDefinition(call.name, [d, ...app.wins.filter((w) => w && w !== d && !w.readOnly)]);
  if (!hit || (hit.doc === d && hit.line === call.y)) return null;
  let text = hit.doc.lines.slice(hit.line, hit.line + 12).map((l) => l.trim()).join(' ').slice(0, 2000);
  text = text.slice(text.indexOf(call.name) + call.name.length);
  if (!/^\s*(?:=\s*)?(?:async\s*)?(?:function\b\s*\*?\s*[\w$]*\s*)?(?:<[^>]*>)?\(/.test(text)) return null;
  text = text.slice(text.indexOf('('));
  let spans = spansOf(text);
  let end = 0;
  for (let i = 0, n = 0; i < text.length; i++) {
    if (text[i] === '(') n++;
    else if (text[i] === ')' && !--n) {
      end = i + 1;
      break;
    }
  }
  if (!end) return null;
  text = text.slice(0, end);
  if (d.lang?.id === 'py' && spans.length && /^(self|cls)$/.test(text.slice(...spans[0]))) {
    const cut = (spans[1]?.[0] ?? end - 1) - spans[0][0];
    text = text.slice(0, spans[0][0]) + text.slice(spans[0][0] + cut);
    spans = spans.slice(1).map(([a, b]) => [a - cut, b - cut]);
  }
  const n = call.name.length;
  spans = spans.map(([a, b]) => [a + n, b + n]);
  const label = call.name + text;
  const sig = { label, spans, more: 0 };
  return { ...sig, active: textActive(sig, call) };
}

// Which parameter the commas lead to; a last one like *args takes all the rest.
function textActive({ label, spans }, { commas }) {
  const last = spans.length - 1;
  return last >= 0 && /^(\*|\.\.\.)/.test(label.slice(...spans[last])) ? Math.min(commas, last) : commas;
}

// Show or refresh the hint for the call at the cursor.
export function show(app, d, { asked = false, wait = 0 } = {}) {
  clearTimeout(app.sigTimer);
  const call = d.readOnly || d.extra.length ? null : callAt(d.lines, d.cy, d.cx, d.lang);
  if (!call) {
    close(app);
    if (asked) app.flash('put the cursor between the brackets of a call first');
    return;
  }
  const at = { cy: d.cy, cx: d.cx };
  const same = app.sig?.doc === d && app.sig.call.y === call.y && app.sig.call.x === call.x;
  if (same) app.sig = { ...app.sig, at };
  else {
    // what the text says is there at once; a server may take its time
    const t = fromText(app, d, call);
    app.sig = t && { doc: d, at, call, ...t };
  }
  const text = (last) => {
    if (app.sig && !app.sig.server) app.sig = { ...app.sig, at, call, active: textActive(app.sig, call) };
    else if (last && !app.sig && asked) app.flash(`nothing known about ${call.name}`);
  };
  text(false);
  if (!app.lsps.get(d.lang?.id) && !app.lspFor(d)) return text(true);
  const ask = () => {
    const s = app.lspFor(d);
    if (!s || !s.can('signatureHelpProvider')) return text(true);
    app.sigWait = true;
    const turn = (app.sigTurn = (app.sigTurn || 0) + 1);
    s.signature(d, at.cy, at.cx).catch(() => null).then((r) => app.safe(() => {
      if (turn !== app.sigTurn) return;
      app.sigWait = false;
      if (app.curDoc() !== d || d.cy !== at.cy || d.cx !== at.cx) return;
      const a = fromAnswer(r, call.name);
      if (a) app.sig = { doc: d, at, call, server: true, ...a };
      else text(true);
      app.requestRender();
    }));
  };
  if (!wait) return ask();
  app.sigTimer = setTimeout(() => app.safe(ask), wait);
  app.sigTimer.unref?.();
}

// After a key in the editor: "(" and "," open the hint, others keep it right.
export function after(app, d, typed) {
  if (typed === '(' || typed === ',') return show(app, d);
  if (app.sig || app.sigWait) show(app, d, { wait: 60 });
}

export function close(app) {
  clearTimeout(app.sigTimer);
  app.sigTurn = (app.sigTurn || 0) + 1;
  app.sigWait = false;
  app.sig = null;
}

// One line above the cursor; below it when there is no room.
export function render(app, c, area, listAbove) {
  const { label, spans, active, more, doc, at } = app.sig;
  if (app.curDoc() !== doc || doc.cy !== at.cy || doc.cx !== at.cx) return;
  const up = c.y - 1 >= area.y && !listAbove;
  const y = up ? c.y - 1 : c.y + 1;
  if (!up && (y >= area.y + area.h || (app.comp?.items.length && !listAbove))) return;
  const tail = more > 0 ? `  +${more}` : '';
  const room = Math.min(area.w, 100) - 2 - tail.length;
  const [a, b] = spans[active] || [0, 0];
  const cut = label.length > room ? Math.max(0, Math.min(label.length - room, b > room - 1 ? a - 8 : 0)) : 0;
  let shown = label.slice(cut, cut + room);
  if (cut) shown = `~${shown.slice(1)}`;
  if (cut + room < label.length) shown = `${shown.slice(0, -1)}~`;
  const w = shown.length + tail.length + 2;
  const x = Math.max(area.x, Math.min(c.x - Math.min(label.indexOf('(') + 1, 20), area.x + area.w - w));
  const s = app.scr;
  s.fill(x, y, w, 1, ' ', T.overlay);
  s.text(x + 1, y, shown, T.overlay);
  if (b > a && a >= cut) s.text(x + 1 + a - cut, y, shown.slice(a - cut, b - cut), T.overlaySel);
  if (tail) s.text(x + 1 + shown.length, y, tail, T.overlayDim);
}
