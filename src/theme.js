import { THEMES } from './themes.js';

// Styles are SGR parameter strings ("38;5;45;1"). Everything drawn is ASCII;
// colour only adds emphasis, and NO_COLOR falls back to inverse/underline.
// Colours come from a theme (themes.js); the settings file picks one and can
// change single colours of it.

const mono = 'NO_COLOR' in process.env;

export const COLOR_NAMES = Object.keys(THEMES.default.colors);

// The style table everyone imports; setColors() refills it in place.
export const T = {};

// ------------------------------------------------------------ colour maths

const STEPS = [0, 95, 135, 175, 215, 255];
// The 16 base colours differ per terminal; these are xterm's.
const BASE16 = ['#000000', '#cd0000', '#00cd00', '#cdcd00', '#0000ee', '#cd00cd', '#00cdcd', '#e5e5e5',
  '#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff'];

// A palette number or "#rrggbb" as [r, g, b].
export function rgbOf(v) {
  if (typeof v === 'number') {
    if (v < 16) return rgbOf(BASE16[v]);
    if (v > 231) return new Array(3).fill(8 + (v - 232) * 10);
    const n = v - 16;
    return [STEPS[Math.floor(n / 36)], STEPS[Math.floor(n / 6) % 6], STEPS[n % 6]];
  }
  const n = parseInt(v.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const hexOf = (rgb) => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');

function luminance(v) {
  const [r, g, b] = rgbOf(v).map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// WCAG contrast ratio, 1 (same) to 21 (black on white).
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// The entry of the 256-colour palette closest to "#rrggbb". Entries 0-15 are
// left out, since every terminal shows those differently.
export function nearest256(v) {
  if (typeof v !== 'string') return v;
  const [r, g, b] = rgbOf(v);
  let best = 16;
  let bestD = Infinity;
  for (let i = 16; i < 256; i++) {
    const [pr, pg, pb] = rgbOf(i);
    const d = 2 * (r - pr) ** 2 + 4 * (g - pg) ** 2 + 3 * (b - pb) ** 2;
    if (d < bestD) [best, bestD] = [i, d];
  }
  return best;
}

// Where a colour stands on the wheel: 0 red, 120 green, 240 blue.
export function hueOf([r, g, b]) {
  return ((Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI + 360) % 360;
}

// The same for a background. The closest entry to a dark tint is often a grey,
// which makes the added and removed lines of a diff look alike: keep the hue.
export function nearestBack(v) {
  const near = nearest256(v);
  if (typeof v !== 'string') return near;
  const strong = (c) => Math.max(...c) - Math.min(...c);
  const rgb = rgbOf(v);
  const top = Math.max(...rgb);
  if (strong(rgb) < 14 || strong(rgb) < top * 0.15) return near; // a grey itself
  const fits = (c) => strong(c) > 0 && Math.abs(((hueOf(c) - hueOf(rgb) + 540) % 360) - 180) <= 25;
  if (fits(rgbOf(near))) return near;
  let best = near;
  let bestD = Infinity;
  for (let i = 16; i < 232; i++) {
    const c = rgbOf(i);
    if (!fits(c)) continue;
    const d = 2 * (rgb[0] - c[0]) ** 2 + 4 * (rgb[1] - c[1]) ** 2 + 3 * (rgb[2] - c[2]) ** 2;
    if (d < bestD) [best, bestD] = [i, d];
  }
  return best;
}

// Can the terminal this process runs in show 24-bit colour? COLORTERM is the
// usual way to say so; set to anything but "truecolor" it means no.
export function hasTruecolor(e = process.env, platform = process.platform) {
  if (e.COLORTERM) return /truecolor|24bit/i.test(e.COLORTERM);
  if (/-direct$|kitty|alacritty|ghostty|wezterm|^foot/.test(e.TERM || '')) return true;
  if (e.WT_SESSION || /^(iTerm\.app|WezTerm|vscode|ghostty|Hyper)$/.test(e.TERM_PROGRAM || '')) return true;
  return platform === 'win32' && !e.SSH_CONNECTION && !e.TMUX;
}

// ------------------------------------------------------------ styles

const sgr = (v, base) => {
  if (v == null) return '';
  return typeof v === 'string' ? `${base};2;${rgbOf(v).join(';')}` : `${base};5;${v}`;
};

function build(c) {
  const fg = (v) => (mono ? '' : sgr(v, 38));
  const bg = (v) => (mono ? '' : sgr(v, 48));
  const s = (...parts) => parts.filter(Boolean).join(';');
  const or = (style, fallback) => style || fallback;
  // Finer syntax styles; null where the theme does not tell them apart.
  const fine = (v) => (v == null ? null : s(fg(v)));
  return {
    // What every cell starts from: empty leaves it all to the terminal.
    base: s(bg(c.background), fg(c.foreground)),

    border: s(fg(c.border)),
    borderFocus: s(fg(c.accent), '1'),
    title: s(fg(c.title)),
    titleFocus: s(fg(c.accent), '1'),

    bar: s(bg(c.bar), fg(c.barText)),
    barDim: s(bg(c.bar), fg(c.barDim)),
    barKey: s(bg(c.bar), fg(c.key), '1'),
    brand: or(s(bg(c.accent), fg(c.onAccent), '1'), '7'),

    tabActive: or(s(bg(c.accent), fg(c.onAccent), '1'), '7'),
    tabActiveDim: or(s(bg(c.tab), fg(c.tabText)), '4'),
    tabInactive: s(fg(c.title)),

    mode: {
      explorer: or(s(bg(c.explorer), fg(c.onAccent), '1'), '7'),
      editor: or(s(bg(c.editor), fg(c.onAccent), '1'), '7'),
      terminal: or(s(bg(c.terminal), fg(c.onAccent), '1'), '7'),
    },
    chord: or(s(bg(c.chord), fg(c.onAccent), '1'), '7'),
    flash: s(bg(c.bar), fg(c.flash), '1'),
    error: or(s(bg(c.error), fg(c.errorText), '1'), '7'),

    dir: s(fg(c.folder), '1'),
    file: '',
    sel: or(s(bg(c.selection), fg(c.selectionText)), '7'),
    selDim: or(s(bg(c.selectionDim)), '4'),

    gutter: s(fg(c.gutter)),
    gutterCur: s(fg(c.text), '1'),
    dim: s(fg(c.dim)),
    art: s(fg(c.accent), '1'),
    key: s(fg(c.key), '1'),
    text: s(fg(c.text)),

    selText: or(s(bg(c.selection), fg(c.selectionText)), '7'),
    match: or(s(bg(c.match), fg(c.matchText)), '4'),
    input: s(bg(c.input), fg(c.inputText)),

    hlKeyword: s(fg(c.keyword)),
    hlString: s(fg(c.string)),
    hlComment: s(fg(c.comment), '3'),
    hlNumber: s(fg(c.number)),
    hlConst: s(fg(c.constant)),
    hlFunc: s(fg(c.function)),
    hlTag: s(fg(c.tag)),
    hlHeading: s(fg(c.heading), '1'),
    hlType: fine(c.type),
    hlNamed: fine(c.namedConstant),
    hlOperator: fine(c.operator),
    hlProperty: fine(c.property),
    diffAdd: or(s(fg(c.added)), '1'),
    diffDel: or(s(fg(c.removed)), '2'),
    diffHunk: s(fg(c.accent)),
    diagError: s(fg(c.removed), '1'),
    diagWarn: s(fg(c.warning), '1'),
    diagInfo: s(fg(c.accent)),

    overlay: s(bg(c.overlay), fg(c.overlayText)),
    overlayDim: s(bg(c.overlay), fg(c.overlayDim)),
    overlayBorder: s(bg(c.overlay), fg(c.accent), '1'),
    overlaySel: or(s(bg(c.selection), fg(c.selectionText), '1'), '7'),
  };
}

// ------------------------------------------------------------ shell colours

// A theme with its own background also decides what a shell's 16 base colours
// look like, and keeps coloured output readable on that background. Otherwise
// they stay with the terminal. `pane` is null then.
let pane = null;

// Without 24-bit colour a program's exact colours are rounded as well: Apple's
// Terminal up to macOS 15 reads 38;2;r;g;b as five codes, so a green of 42
// would paint the background green.
let exact = true;
const rounded = new Map();
function shown(v, back = false) {
  if (exact || typeof v !== 'string') return v;
  const id = back ? `${v} back` : v;
  if (!rounded.has(id)) {
    if (rounded.size > 5000) rounded.clear();
    rounded.set(id, back ? nearestBack(v) : nearest256(v));
  }
  return rounded.get(id);
}

function buildPane(c, rich) {
  if (mono || c.background == null) return null;
  const light = luminance(c.background) > 0.4;
  const fore = c.foreground ?? (light ? 16 : 231);
  const [black, white] = light ? [fore, c.bar] : [c.bar, fore];
  const hues = [c.removed, c.added, c.warning, c.folder, c.chord, c.type ?? c.accent];
  return { back: c.background, fore, rich, ansi: [black, ...hues, white, c.dim, ...hues, light ? c.background : fore], memo: new Map() };
}

// Move fg towards black or white until it reads well on bg.
function readable(fg, bg, min = 4.5) {
  if (contrast(fg, bg) >= min) return fg;
  const from = rgbOf(fg);
  const to = luminance(bg) > 0.18 ? 0 : 255;
  for (let t = 0.1; t < 1; t += 0.1) {
    const v = hexOf(from.map((x) => x + (to - x) * t));
    if (contrast(v, bg) >= min) return v;
  }
  return hexOf([to, to, to]);
}

// SGR for a cell of a shell. Colours are null (default), a palette number or
// "#rrggbb". A pair where both sides are exact colours is the program's own
// choice and stays as it is, as far as the terminal can show it.
export function paneColors(fg, bg) {
  if (!pane) return [sgr(shown(fg), 38), sgr(shown(bg, true), 48)].filter(Boolean).join(';');
  if (fg == null && bg == null) return '';
  const id = `${fg},${bg}`;
  let out = pane.memo.get(id);
  if (out === undefined) {
    const own = (v) => v != null && !(typeof v === 'number' && v < 16);
    const look = (v) => (typeof v === 'number' && v < 16 ? pane.ansi[v] : v);
    const b = look(bg);
    let f = look(fg);
    if (!(own(fg) && own(bg))) {
      const want = f ?? pane.fore;
      const ok = readable(want, b ?? pane.back);
      if (ok !== want) f = pane.rich ? ok : nearest256(ok);
    }
    out = [sgr(shown(f), 38), sgr(shown(b, true), 48)].filter(Boolean).join(';');
    if (pane.memo.size > 5000) pane.memo.clear();
    pane.memo.set(id, out);
  }
  return out;
}

// ------------------------------------------------------------

// The colours of a theme, with the user's own on top. Without 24-bit colour
// the theme's are rounded to the 256-colour palette; the user's are not.
export function themeColors(theme = 'default', overrides = {}, rich = true) {
  const { colors, low } = THEMES[theme] || THEMES.default;
  const t = { ...colors };
  if (!rich) for (const k of Object.keys(t)) t[k] = low?.[k] ?? nearest256(t[k]);
  return { ...t, ...overrides };
}

export function setColors(overrides = {}, theme = 'default', rich = true) {
  const c = themeColors(theme, overrides, rich);
  exact = rich;
  Object.assign(T, build(c));
  // The terminal's cursor is usually white: give it a colour that shows.
  const cursor = c.background == null ? null : c.cursor ?? c.foreground;
  T.cursor = mono || cursor == null ? null : hexOf(rgbOf(cursor));
  pane = buildPane(c, rich);
}

setColors();
