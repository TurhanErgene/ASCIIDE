// Styles are SGR parameter strings ("38;5;45;1"). Everything drawn is ASCII;
// colour only adds emphasis, and NO_COLOR falls back to inverse/underline.
// Colours come from a small named palette that the settings file can change.

const mono = 'NO_COLOR' in process.env;

export const DEFAULT_COLORS = {
  accent: 45,
  border: 240,
  bar: 236,
  barText: 250,
  barDim: 243,
  key: 214,
  explorer: 108,
  editor: 75,
  terminal: 214,
  chord: 205,
  error: 124,
  folder: 75,
  selection: 24,
  text: 250,
  dim: 242,
  gutter: 240,
  match: 58,
  input: 238,
  overlay: 235,
  keyword: 170,
  string: 180,
  comment: 244,
  number: 151,
  constant: 75,
  function: 222,
  tag: 75,
  heading: 75,
};
export const COLOR_NAMES = Object.keys(DEFAULT_COLORS);

// The style table everyone imports; setColors() refills it in place.
export const T = {};

function build(c) {
  const col = (v, base) => {
    if (mono) return '';
    if (typeof v === 'string') {
      const n = parseInt(v.slice(1), 16);
      return `${base};2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}`;
    }
    return `${base};5;${v}`;
  };
  const fg = (v) => col(v, 38);
  const bg = (v) => col(v, 48);
  const s = (...parts) => parts.filter(Boolean).join(';');
  const or = (style, fallback) => style || fallback;
  return {
    border: s(fg(c.border)),
    borderFocus: s(fg(c.accent), '1'),
    title: s(fg(245)),
    titleFocus: s(fg(c.accent), '1'),

    bar: s(bg(c.bar), fg(c.barText)),
    barDim: s(bg(c.bar), fg(c.barDim)),
    barKey: s(bg(c.bar), fg(c.key), '1'),
    brand: or(s(bg(c.accent), fg(16), '1'), '7'),

    tabActive: or(s(bg(c.accent), fg(16), '1'), '7'),
    tabActiveDim: or(s(bg(240), fg(231)), '4'),
    tabInactive: s(fg(245)),

    mode: {
      explorer: or(s(bg(c.explorer), fg(16), '1'), '7'),
      editor: or(s(bg(c.editor), fg(16), '1'), '7'),
      terminal: or(s(bg(c.terminal), fg(16), '1'), '7'),
    },
    chord: or(s(bg(c.chord), fg(16), '1'), '7'),
    flash: s(bg(c.bar), fg(229), '1'),
    error: or(s(bg(c.error), fg(231), '1'), '7'),

    dir: s(fg(c.folder), '1'),
    file: '',
    sel: or(s(bg(c.selection), fg(231)), '7'),
    selDim: or(s(bg(237)), '4'),

    gutter: s(fg(c.gutter)),
    gutterCur: s(fg(c.text), '1'),
    dim: s(fg(c.dim)),
    art: s(fg(c.accent), '1'),
    key: s(fg(c.key), '1'),
    text: s(fg(c.text)),

    selText: or(s(bg(c.selection), fg(231)), '7'),
    match: or(s(bg(c.match), fg(230)), '4'),
    input: s(bg(c.input), fg(231)),

    hlKeyword: s(fg(c.keyword)),
    hlString: s(fg(c.string)),
    hlComment: s(fg(c.comment), '3'),
    hlNumber: s(fg(c.number)),
    hlConst: s(fg(c.constant)),
    hlFunc: s(fg(c.function)),
    hlTag: s(fg(c.tag)),
    hlHeading: s(fg(c.heading), '1'),
    diffAdd: or(s(fg(114)), '1'),
    diffDel: or(s(fg(203)), '2'),
    diffHunk: s(fg(c.accent)),
    diagError: s(fg(203), '1'),
    diagWarn: s(fg(221), '1'),
    diagInfo: s(fg(c.accent)),

    overlay: s(bg(c.overlay), fg(252)),
    overlayDim: s(bg(c.overlay), fg(243)),
    overlayBorder: s(bg(c.overlay), fg(c.accent), '1'),
    overlaySel: or(s(bg(c.selection), fg(231), '1'), '7'),
  };
}

export function setColors(overrides = {}) {
  Object.assign(T, build({ ...DEFAULT_COLORS, ...overrides }));
}

setColors();
