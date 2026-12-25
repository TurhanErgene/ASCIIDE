// Built-in colour themes. A colour is a number from the 256-colour palette,
// "#rrggbb", or null for "not set": the terminal's own background and text,
// or the plainer syntax colour a finer one is a variant of. Terminals without
// 24-bit colour get the nearest palette entry, or the one in `low` where the
// nearest would lose the theme's character (see theme.js).

// The original look, drawn on the terminal's own background. Its keys are also
// the names the "colors" setting accepts.
const standard = {
  background: null,
  foreground: null,
  cursor: null,

  accent: 45,
  onAccent: 16,
  border: 240,
  title: 245,
  bar: 236,
  barText: 250,
  barDim: 243,
  key: 214,
  explorer: 108,
  editor: 75,
  terminal: 214,
  chord: 205,
  flash: 229,
  error: 124,
  errorText: 231,
  tab: 240,
  tabText: 231,
  folder: 75,
  selection: 24,
  selectionText: 231,
  selectionDim: 237,
  text: 250,
  dim: 242,
  gutter: 240,
  match: 58,
  matchText: 230,
  input: 238,
  inputText: 231,
  overlay: 235,
  overlayText: 252,
  overlayDim: 243,
  added: 114,
  removed: 203,
  warning: 221,

  keyword: 170,
  string: 180,
  comment: 244,
  number: 151,
  constant: 75,
  function: 222,
  tag: 75,
  heading: 75,
  type: null,
  namedConstant: null,
  operator: null,
  property: null,
};

const midnight = {
  background: '#0d1526', foreground: '#d0d9ea', cursor: '#ffc66d',
  accent: '#5cc8ff', onAccent: '#0a101e', border: '#3a4d78', title: '#8b9cc0',
  bar: '#1f3150', barText: '#c3cfe6', barDim: '#8d9dc0', key: '#ffc66d',
  explorer: '#7fd1a5', editor: '#5cc8ff', terminal: '#ffc66d', chord: '#f58fd0',
  flash: '#ffe3a3', error: '#b02a40', errorText: '#ffffff', tab: '#3a4c74', tabText: '#ffffff',
  folder: '#7cb7ff', selection: '#2b4a80', selectionText: '#ffffff', selectionDim: '#22314f',
  text: '#c3cfe6', dim: '#7585ab', gutter: '#566892', match: '#6b5a1e', matchText: '#fff6d8',
  input: '#2c3f66', inputText: '#ffffff', overlay: '#18253f', overlayText: '#d0d9ea', overlayDim: '#8d9dc0',
  added: '#7fd1a5', removed: '#ff8296', warning: '#ffd479',
  keyword: '#c79bff', string: '#a5d98a', comment: '#7585ab', number: '#ffad7a', constant: '#ff9e8a',
  function: '#7cb7ff', tag: '#5cc8ff', heading: '#ffc66d',
  type: '#5fd7d0', namedConstant: '#ffc9a3', operator: '#9db4d8', property: '#9fd0ff',
};

const ember = {
  background: '#1d1613', foreground: '#f3e8da', cursor: '#ff9d5c',
  accent: '#ff9d5c', onAccent: '#1a120e', border: '#65503f', title: '#a8927f',
  bar: '#3a2c24', barText: '#e0d0bc', barDim: '#b5a08d', key: '#f6c744',
  explorer: '#b5c26a', editor: '#ff9d5c', terminal: '#f6c744', chord: '#e88fa6',
  flash: '#ffe2a0', error: '#96281e', errorText: '#ffffff', tab: '#5f4a3d', tabText: '#ffffff',
  folder: '#ffb37a', selection: '#6b4022', selectionText: '#ffffff', selectionDim: '#42312a',
  text: '#eadccb', dim: '#94806f', gutter: '#7a6656', match: '#6e5a12', matchText: '#fff6d8',
  input: '#4c3a30', inputText: '#ffffff', overlay: '#2c211b', overlayText: '#e8dccb', overlayDim: '#ad9784',
  added: '#b5c26a', removed: '#ff8066', warning: '#f6c744',
  keyword: '#ff7850', string: '#a5cc55', comment: '#94806f', number: '#d896f5', constant: '#ff8fae',
  function: '#ffd152', tag: '#ff9d5c', heading: '#ffb37a',
  type: '#5fd0bb', namedConstant: '#ffaed2', operator: '#c0977c', property: '#ffb27c',
};

const dusk = {
  background: '#1e1a2b', foreground: '#f0ebfa', cursor: '#e58cc5',
  accent: '#e58cc5', onAccent: '#17131f', border: '#584e78', title: '#9f95bd',
  bar: '#352e4c', barText: '#d8d0ea', barDim: '#a79dc6', key: '#f2c58a',
  explorer: '#8fd0c0', editor: '#e58cc5', terminal: '#f2c58a', chord: '#9fb8ff',
  flash: '#ffe6b8', error: '#a82c54', errorText: '#ffffff', tab: '#574d78', tabText: '#ffffff',
  folder: '#b7a2ff', selection: '#51437f', selectionText: '#ffffff', selectionDim: '#3b3355',
  text: '#e2dbf2', dim: '#8d83ab', gutter: '#716797', match: '#705829', matchText: '#fff6d8',
  input: '#463d64', inputText: '#ffffff', overlay: '#292339', overlayText: '#e2dcf0', overlayDim: '#a79dc6',
  added: '#8fd0a8', removed: '#ff87a0', warning: '#f2c58a',
  keyword: '#ff74c4', string: '#7fe39b', comment: '#8d83ab', number: '#ffa45c', constant: '#ff8296',
  function: '#7cabff', tag: '#ff74c4', heading: '#f2c58a',
  type: '#58dcec', namedConstant: '#ffe08a', operator: '#b3a3c4', property: '#d3acff',
};

// Teal and hot pink on near black: #08d9d6, #ff2e63 and #eaeaea, with popups on
// #252a34. The pink is a little lighter where it is text, to read well.
const arcade = {
  background: '#14171d', foreground: '#eaeaea', cursor: '#ff2e63',
  accent: '#08d9d6', onAccent: '#0b0e13', border: '#2f7d84', title: '#8fb9bd',
  bar: '#114b54', barText: '#eaeaea', barDim: '#a9d3d5', key: '#ffb3c6',
  explorer: '#08d9d6', editor: '#08d9d6', terminal: '#ff2e63', chord: '#ff2e63',
  flash: '#ffe3ea', error: '#a3103a', errorText: '#ffffff', tab: '#14525b', tabText: '#ffffff',
  folder: '#08d9d6', selection: '#8a1840', selectionText: '#ffffff', selectionDim: '#4d2336',
  text: '#e0e2e6', dim: '#8d97a8', gutter: '#73809a', match: '#6b5500', matchText: '#fff6d8',
  input: '#3a4252', inputText: '#ffffff', overlay: '#252a34', overlayText: '#eaeaea', overlayDim: '#a3adbd',
  added: '#3fe0a0', removed: '#ff6b91', warning: '#ffcf5c',
  keyword: '#ff5f88', string: '#f2e58c', comment: '#8d97a8', number: '#ffa552', constant: '#ff8a70',
  function: '#08d9d6', tag: '#ff5f88', heading: '#08d9d6',
  type: '#86b4ff', namedConstant: '#ffc4b0', operator: '#d9a3b5', property: '#c8a4ff',
};

// An old green screen, with amber and cyan to tell words apart.
const phosphor = {
  background: '#06120a', foreground: '#c9f0cd', cursor: '#d7ff9a',
  accent: '#5dff86', onAccent: '#041008', border: '#2a6d3d', title: '#5fae6e',
  bar: '#153a20', barText: '#8fe39a', barDim: '#6dbb7c', key: '#d7ff9a',
  explorer: '#5fd08a', editor: '#5dff86', terminal: '#b8f56a', chord: '#f0ffb0',
  flash: '#eaffc0', error: '#8f3018', errorText: '#ffffff', tab: '#1f5a32', tabText: '#eaffea',
  folder: '#5dff86', selection: '#17602f', selectionText: '#eaffea', selectionDim: '#174526',
  text: '#b9e6be', dim: '#4f965e', gutter: '#3f7f4f', match: '#4f5f0c', matchText: '#f6ffd8',
  input: '#1d5030', inputText: '#eaffea', overlay: '#0d2615', overlayText: '#8fe39a', overlayDim: '#6dbb7c',
  added: '#8dffad', removed: '#ffab7a', warning: '#f2f07a',
  keyword: '#f2ff7a', string: '#1fcfa6', comment: '#4f965e', number: '#ffa53d', constant: '#ff8a5c',
  function: '#3dff70', tag: '#3dff70', heading: '#f2ff7a',
  type: '#62e4f2', namedConstant: '#ffd08a', operator: '#8aab8e', property: '#a3cf3e',
};

// The colours of pwn.the.system: neon green on black, red for what is risky.
const pwn = {
  background: '#050805', foreground: '#d6ffe0', cursor: '#00ff41',
  accent: '#00ff41', onAccent: '#001a06', border: '#1f6b36', title: '#4fae68',
  bar: '#0f2416', barText: '#a9f5bb', barDim: '#63b87a', key: '#00ff41',
  explorer: '#00ff41', editor: '#00ff41', terminal: '#eafff0', chord: '#ff5566',
  flash: '#eafff0', error: '#96101f', errorText: '#ffffff', tab: '#174f28', tabText: '#eafff0',
  folder: '#00ff41', selection: '#0b5a24', selectionText: '#ffffff', selectionDim: '#123a1e',
  text: '#bdf0c9', dim: '#4c9260', gutter: '#357548', match: '#6b1420', matchText: '#ffe9eb',
  input: '#14401f', inputText: '#eafff0', overlay: '#0a180e', overlayText: '#a9f5bb', overlayDim: '#63b87a',
  added: '#00ff41', removed: '#ff5566', warning: '#ffd24a',
  keyword: '#00ff41', string: '#9be8ad', comment: '#4c9260', number: '#ff8a94', constant: '#ff6b78',
  function: '#f2fff5', tag: '#00ff41', heading: '#00ff41',
  type: '#3fe0c5', namedConstant: '#ffb3ba', operator: '#7fa88b', property: '#c8e86b',
};

const daylight = {
  background: '#ffffff', foreground: '#24292f', cursor: '#0b62c4',
  accent: '#0b62c4', onAccent: '#ffffff', border: '#a9b5c3', title: '#5c6875',
  bar: '#dde5ee', barText: '#2c3640', barDim: '#56616d', key: '#a33a00',
  explorer: '#1a7042', editor: '#0b62c4', terminal: '#8c4a00', chord: '#a3267f',
  flash: '#7a3d00', error: '#b81d2c', errorText: '#ffffff', tab: '#c9d3df', tabText: '#1b2127',
  folder: '#0b5cb8', selection: '#b9d8fb', selectionText: '#0e1a28', selectionDim: '#e3e9f0',
  text: '#2c3640', dim: '#66717d', gutter: '#808b97', match: '#ffe28a', matchText: '#2a2000',
  input: '#ffffff', inputText: '#1b2127', overlay: '#eef2f7', overlayText: '#24292f', overlayDim: '#5c6875',
  added: '#1a7042', removed: '#b81d2c', warning: '#8a5a00',
  keyword: '#8a2bb0', string: '#1a7042', comment: '#66717d', number: '#a34700', constant: '#a32557',
  function: '#0b5cb8', tag: '#0b62c4', heading: '#0b62c4',
  type: '#0a6e78', namedConstant: '#7d4a00', operator: '#55606c', property: '#8f3a10',
};

// Light and warm, easier on the eyes than plain white.
const paper = {
  background: '#f7f0e1', foreground: '#3b3228', cursor: '#a2420f',
  accent: '#a2420f', onAccent: '#fffaf0', border: '#bfae8b', title: '#75674f',
  bar: '#e4d7ba', barText: '#44392c', barDim: '#675a44', key: '#8f2a0e',
  explorer: '#4a661a', editor: '#a2420f', terminal: '#7a5300', chord: '#8a2f5e',
  flash: '#7a3000', error: '#a5281d', errorText: '#ffffff', tab: '#d6c6a4', tabText: '#2c241b',
  folder: '#2a5a7c', selection: '#e6cf9a', selectionText: '#2c241b', selectionDim: '#eadfc6',
  text: '#44392c', dim: '#756650', gutter: '#93856a', match: '#f4d35e', matchText: '#2c241b',
  input: '#fffaf0', inputText: '#2c241b', overlay: '#eee3cb', overlayText: '#3b3228', overlayDim: '#675a44',
  added: '#4a661a', removed: '#a5281d', warning: '#7a5300',
  keyword: '#9c3049', string: '#4f6118', comment: '#756650', number: '#8a4a00', constant: '#7b3f86',
  function: '#2a5a7c', tag: '#a2420f', heading: '#a2420f',
  type: '#1f6a62', namedConstant: '#69406f', operator: '#6b5a3c', property: '#7a4a1e',
};

const contrast = {
  background: '#000000', foreground: '#ffffff', cursor: '#ffff00',
  accent: '#00ffff', onAccent: '#000000', border: '#d0d0d0', title: '#ffffff',
  bar: '#303030', barText: '#ffffff', barDim: '#dadada', key: '#ffff00',
  explorer: '#5fff5f', editor: '#00ffff', terminal: '#ffd700', chord: '#ff87ff',
  flash: '#ffff87', error: '#870000', errorText: '#ffffff', tab: '#585858', tabText: '#ffffff',
  folder: '#87d7ff', selection: '#ffffff', selectionText: '#000000', selectionDim: '#444444',
  text: '#ffffff', dim: '#c6c6c6', gutter: '#b2b2b2', match: '#ffff00', matchText: '#000000',
  input: '#000000', inputText: '#ffffff', overlay: '#121212', overlayText: '#ffffff', overlayDim: '#dadada',
  added: '#5fff5f', removed: '#ff8787', warning: '#ffff5f',
  keyword: '#ff87ff', string: '#87ff87', comment: '#c6c6c6', number: '#ffaf5f', constant: '#ffaf5f',
  function: '#ffff87', tag: '#87d7ff', heading: '#00ffff',
  type: '#5fffff', namedConstant: '#ffd7af', operator: '#ffffff', property: '#87d7ff',
};

// In the order the theme picker shows them.
// Two characters a pixel: a terminal's characters are about twice as tall as wide.
const SKULL = [
  '#......#####......',
  '.#....#######.....',
  '..#...#..#..#.....',
  '...#..#..#..#.....',
  '..#...###.###.....',
  '.#.....#####......',
  '#......#.#.#..####',
].map((l) => l.replace(/./g, (c) => (c === '#' ? '##' : '  ')));

export const THEMES = {
  default: { about: 'the original dark look', colors: standard },
  midnight: { about: 'dark, deep blue', colors: midnight },
  ember: { about: 'dark, warm brown and orange', colors: ember, low: { selection: 52, border: 240 } },
  dusk: { about: 'dark, violet and pink', colors: dusk, low: { selection: 54, tab: 240 } },
  arcade: { about: 'dark, teal and hot pink', colors: arcade, low: { background: 233, overlay: 235, border: 30, bar: 23, tab: 23, selection: 125, selectionDim: 52, error: 88, key: 224, string: 228 } },
  phosphor: { about: 'dark, green screen', colors: phosphor, low: { border: 22, tab: 22, tabText: 231, selectionText: 231, error: 88 } },
  pwn: { about: 'dark, neon green on black', colors: pwn, logo: SKULL, low: { border: 22, bar: 234, tab: 22, tabText: 231, selection: 22, selectionDim: 235, match: 52, error: 88 } },
  daylight: { about: 'light, white', colors: daylight, low: { key: 88, bar: 254 } },
  paper: { about: 'light, warm cream', colors: paper, low: { background: 230, bar: 187, overlay: 187, selection: 222, selectionDim: 187, tab: 180, match: 220, accent: 124, editor: 124, tag: 124, heading: 124, error: 88, keyword: 89, flash: 88 } },
  contrast: { about: 'high contrast, on black', colors: contrast },
};
export const THEME_NAMES = Object.keys(THEMES);
