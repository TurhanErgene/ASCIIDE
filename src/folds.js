// Folding: which lines a folded line hides, and how folded lines and
// breakpoints stay with their text while the lines around them change.

const blank = (l) => !l.trim();
const indentOf = (l) => {
  let n = 0;
  for (const c of l) {
    if (c === ' ') n++;
    else if (c === '\t') n += 4 - (n % 4);
    else break;
  }
  return n;
};
const nextFilled = (lines, i) => {
  do i++;
  while (i < lines.length && blank(lines[i]));
  return i;
};

// The last line that belongs to line i by its indent, or i when there is none.
// A "{" on a line of its own belongs to the line above it.
export function foldEnd(lines, i) {
  if (i >= lines.length || blank(lines[i])) return i;
  const own = indentOf(lines[i]);
  let from = nextFilled(lines, i);
  if (from < lines.length && /^\s*\{\s*$/.test(lines[from]) && indentOf(lines[from]) === own) from = nextFilled(lines, from);
  let last = i;
  for (let j = from; j < lines.length; j++) {
    if (blank(lines[j])) continue;
    if (indentOf(lines[j]) <= own) break;
    last = j;
  }
  return last;
}

// The line to fold for a cursor on line i: itself, or the one it is inside.
export function foldAt(lines, i) {
  if (/^\s*\{\s*$/.test(lines[i]) && i > 0 && foldEnd(lines, i - 1) > i - 1) return i - 1;
  if (foldEnd(lines, i) > i) return i;
  let own = blank(lines[i]) ? Infinity : indentOf(lines[i]);
  for (let j = i - 1; j >= 0; j--) {
    if (blank(lines[j]) || indentOf(lines[j]) >= own) continue;
    if (/^\s*\{\s*$/.test(lines[j]) && j > 0) continue;
    if (foldEnd(lines, j) >= i) return j;
    own = indentOf(lines[j]);
  }
  return -1;
}

// Every line that can be folded: [first line, last line it hides].
export function allFolds(lines) {
  const out = [];
  const open = []; // [line, indent, last filled line below it]
  const close = (ind) => {
    while (open.length && open.at(-1)[1] >= ind) {
      const [line, , last] = open.pop();
      if (last > line) out.push([line, last]);
      if (open.length) open.at(-1)[2] = Math.max(open.at(-1)[2], last);
    }
  };
  for (let i = 0; i < lines.length; i++) {
    if (blank(lines[i])) continue;
    const ind = indentOf(lines[i]);
    const top = open.at(-1);
    if (top && top[1] === ind && top[2] === top[0] && /^\s*\{\s*$/.test(lines[i])) continue;
    close(ind);
    if (open.length) open.at(-1)[2] = i;
    open.push([i, ind, i]);
  }
  close(-1);
  return out.sort((a, b) => a[0] - b[0]);
}

// Where the lines of `was` are in `now`: a function from the old number to the
// new one, or to -1 for a line that is gone.
export function follow(was, now) {
  let head = 0;
  const most = Math.min(was.length, now.length);
  while (head < most && was[head] === now[head]) head++;
  let tail = 0;
  while (tail < most - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const by = now.length - was.length;
  return (i) => {
    if (i < head) return i;
    if (i >= was.length - tail) return i + by;
    // In the part that changed: the same text nearby, or a line edited in place.
    let best = -1;
    for (let j = head; j < now.length - tail; j++) if (now[j] === was[i] && (best < 0 || Math.abs(j - i) < Math.abs(best - i))) best = j;
    if (best >= 0) return best;
    return by === 0 || i === head ? (i < now.length - tail ? i : -1) : -1;
  };
}
