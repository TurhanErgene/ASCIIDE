// Styles are SGR parameter strings ("38;5;45;1"). Everything drawn is ASCII;
// colour only adds emphasis, and NO_COLOR falls back to inverse/underline.

const mono = 'NO_COLOR' in process.env;
const fg = (n) => (mono ? '' : `38;5;${n}`);
const bg = (n) => (mono ? '' : `48;5;${n}`);
const s = (...parts) => parts.filter(Boolean).join(';');
const or = (style, fallback) => style || fallback;

export const T = {
  border: s(fg(240)),
  borderFocus: s(fg(45), '1'),
  title: s(fg(245)),
  titleFocus: s(fg(45), '1'),

  bar: s(bg(236), fg(250)),
  barDim: s(bg(236), fg(243)),
  barKey: s(bg(236), fg(214), '1'),
  brand: or(s(bg(45), fg(16), '1'), '7'),

  tabActive: or(s(bg(45), fg(16), '1'), '7'),
  tabActiveDim: or(s(bg(240), fg(231)), '4'),
  tabInactive: s(fg(245)),

  mode: {
    explorer: or(s(bg(108), fg(16), '1'), '7'),
    editor: or(s(bg(75), fg(16), '1'), '7'),
    terminal: or(s(bg(214), fg(16), '1'), '7'),
  },
  chord: or(s(bg(205), fg(16), '1'), '7'),
  flash: s(bg(236), fg(229), '1'),
  error: or(s(bg(124), fg(231), '1'), '7'),

  dir: s(fg(75), '1'),
  file: '',
  sel: or(s(bg(24), fg(231)), '7'),
  selDim: or(s(bg(237)), '4'),

  gutter: s(fg(240)),
  gutterCur: s(fg(250), '1'),
  dim: s(fg(242)),
  art: s(fg(45), '1'),
  key: s(fg(214), '1'),
  text: s(fg(250)),

  selText: or(s(bg(24), fg(231)), '7'),
  match: or(s(bg(58), fg(230)), '4'),
  input: s(bg(238), fg(231)),

  hlKeyword: s(fg(170)),
  hlString: s(fg(180)),
  hlComment: s(fg(244), '3'),
  hlNumber: s(fg(151)),
  hlConst: s(fg(75)),
  hlFunc: s(fg(222)),
  hlTag: s(fg(75)),
  hlHeading: s(fg(75), '1'),

  overlay: s(bg(235), fg(252)),
  overlayDim: s(bg(235), fg(243)),
  overlayBorder: s(bg(235), fg(45), '1'),
  overlaySel: or(s(bg(24), fg(231), '1'), '7'),
};
