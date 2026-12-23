// Finding text in a line, for the find bar, the search in files and replacing.

// `exact` (Alt+C): capitals always count. Otherwise they do once there is one
// in what is searched for ("smart case").
export const findPrefs = { exact: false };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The pattern as a global RegExp; throws on a bad one. Never compare lowercase
// copies instead: some letters, such as a Turkish capital dotted I, get longer.
export function pattern(q, regex = false, exact = findPrefs.exact) {
  const typed = regex ? q.replace(/\\./g, '') : q; // the S in \S is no capital
  const flags = exact || /\p{Lu}/u.test(typed) ? 'g' : 'gi';
  return regex ? new RegExp(q, flags) : new RegExp(esc(q), `${flags}u`);
}

// A function giving every match in a line, from an index on:
// [{ col, len, m }]. Empty matches do not count. Null without a query.
export function finder(q, regex = false, exact = findPrefs.exact) {
  if (!q) return null;
  const re = pattern(q, regex, exact);
  return (line, from = 0) => {
    const out = [];
    re.lastIndex = from;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      if (m[0].length) out.push({ col: m.index, len: m[0].length, m });
      else re.lastIndex++;
    }
    return out;
  };
}

// What a match turns into. For a regex, $1, $<name> and $& stand for what was
// found, $$ for a dollar, and \n, \t and \\ for a line break, tab, backslash.
export function expand(to, m, regex, eol = '\n') {
  if (!regex) return to;
  return to.replace(/\$(\$|&|\d\d?|<([^>]*)>)|\\([nt\\])/g, (all, what, name, back) => {
    if (back) return back === 'n' ? eol : back === 't' ? '\t' : '\\';
    if (what === '$') return '$';
    if (what === '&') return m[0];
    if (name !== undefined) return m.groups ? (m.groups[name] ?? '') : all;
    // $12 is group 12, or group 1 and a "2" when there are not that many
    const n = Number(what);
    if (n > 0 && n < m.length) return m[n] ?? '';
    const one = Number(what[0]);
    return what.length === 2 && one > 0 && one < m.length ? (m[one] ?? '') + what[1] : all;
  });
}

// A line with these matches in it replaced.
export function replaceIn(line, hits, to, regex = false, eol = '\n') {
  let out = '';
  let pos = 0;
  for (const h of hits) {
    out += line.slice(pos, h.col) + expand(to, h.m, regex, eol);
    pos = h.col + h.len;
  }
  return out + line.slice(pos);
}
