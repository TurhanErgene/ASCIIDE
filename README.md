# ASE - Advanced SSH Environment

A VS Code-style workbench that lives entirely inside a terminal: file
explorer, editor windows, and up to 9 real shells, drawn in plain ASCII and
driven only from the keyboard. Run it on any box you can SSH into.

```
 ASE  Advanced SSH Environment                                               you@server  ~/code/ASE
+-[EXPLORER]-------- E ++-[WELCOME]--------------------------------------------------------- W 1-9 +
|v ASE/                ||                                                                          |
|  > bin/              ||                             _     ____   _____                           |
|  > node_modules/     ||                            / \   / ___| | ____|                          |
|  > src/              ||                           / _ \  \___ \ |  _|                            |
|  > test/             ||                          / ___ \  ___) || |___                           |
|    .gitignore        ||                         /_/   \_\|____/ |_____|                          |
|    package-lock.json ||                                                                          |
|    package.json      ||      Ctrl+Shift+T 1-9  terminals  n new  x close  m max  h hide          |
|    README.md         ||      Ctrl+Shift+W 1-9  windows    x close  < > cycle                     |
|                      ||      Ctrl+Shift+E      explorer   arrows move, Enter opens               |
|                      ||      Ctrl+Shift+P      commands   type to filter                         |
|                      ||      Ctrl+Shift+Q      quit                                              |
|                      ||                                                                          |
|                      ||            Alt+<key> works too, wherever Ctrl+Shift is taken             |
|                      ||                                                                          |
|                      |+--------------------------------------------------------------------------+
|                      |+=[1:powershell]==================================================== T 1-9 +
|                      ||PS C:\Users\you\Desktop\ASE>                                              |
|                      ||                                                                          |
|                      ||                                                                          |
|                      ||                                                                          |
|                      ||                                                                          |
|                      ||                                                                          |
|                      ||                                                                          |
|                      ||                                                                          |
|                      ||                                                                          |
|                      ||                                                                          |
+----------------------++==========================================================================+
 TERMINAL 1  powershell                        kbd:legacy  Alt+ T term W win E files P cmds Q quit
```

## Run it

Needs Node.js 18+.

```sh
npm install
npm link        # once: puts an `ase` command on your PATH (follows code changes)
```

Then, from any folder, like `code .`:

```sh
ase .           # open this folder (or go back to its running session)
ase ~/project   # open another folder
ase notes.md    # open a file in its folder
ase keys        # check which of ASE's keys this terminal lets through
```

Each folder gets its own session, even when two folders share a name.
Running `ase` inside one of ASE's own shells is refused (it would nest).

On a server: copy the folder over (without `node_modules`), then
`npm install` there. The PTY library ships prebuilt binaries for Linux,
macOS and Windows (x64 and arm64), so no compiler is needed. Start it with
`ssh -t you@server ase ~/project`.

## Keys

VS Code keys work too: Ctrl+B sidebar, Ctrl+J terminal, Alt+1-9 window N,
Ctrl+W close window, Ctrl+PgUp/PgDn previous/next, Ctrl+P open file, F1
commands. Alt+Arrows move between sidebar, editor, terminal and split halves. The status bar shows the keys for whatever has the focus.

Every global key is **Ctrl+Shift+<key>** or **Alt+<key>**: the two are
interchangeable.

| Keys | Does |
| --- | --- |
| `T` then `1`-`9` | go to terminal N (an empty slot starts a new shell) |
| `T` then `n` / `x` | new terminal / close terminal |
| `T` then `m` / `h` | maximize the terminal panel / show or hide it |
| `T` then `<` `>` | previous / next terminal |
| `T` then `+` `-` | taller / shorter terminal panel |
| `W` then `1`-`9` | go to editor window N |
| `W` then `x` | close the window (asks if unsaved) |
| `W` then `<` `>` | previous / next window |
| `E` | explorer; press again to go back |
| `O` | open a file by name (fuzzy search over the workspace) |
| `P` | command palette (type to filter) |
| `Q` | quit (`Q` again or `y` confirms) |
| `Esc` | cancel a pending `T` / `W` |

While a `T` or `W` is pending, the status bar lists what each key does and
which slots are open.

- **Explorer:** arrows or `j`/`k`, `Right`/`l` expand or open, `Left`/`h`
  collapse or go to the parent, `Enter` opens. `a` creates a file (end the
  name with `/` for a folder; `src/new.js` makes `src/` too), `r` or `F2`
  renames, `d` or `Delete` deletes after asking (no trash), `y` copies the
  path, `R` refreshes.
- **Editor:** `Ctrl+S` save, `Ctrl+Z` / `Ctrl+Y` undo and redo,
  `Shift+arrows` select, `Ctrl+A` select all, `Ctrl+C` / `Ctrl+X` / `Ctrl+V`
  copy, cut and paste (with nothing selected they act on the whole line),
  `Ctrl+F` find (`Enter`/`Down` next, `Up` previous, `Esc` closes),
  `F3` / `Shift+F3` search again, `Ctrl+G` go to line (`42` or `42:7`),
  `Tab` / `Shift+Tab` indent (whole selection too), `Ctrl+Left/Right` by
  word, `Ctrl+Home/End`, `PgUp/PgDn`. Syntax colours for JS/TS, Python,
  C-family, Go, Rust, shell, PowerShell, Ruby, Lua, SQL, JSON, YAML/TOML,
  CSS, HTML/XML and Markdown.
- **Clipboard:** copying also sends the text to your own computer's
  clipboard with OSC 52, so it works over SSH in terminals that allow it
  (Windows Terminal, iTerm2, kitty, WezTerm...).
- **Terminal:** every key goes to the shell. `Shift+PgUp/PgDn` scrolls back.

The palette's **Help: Keyboard reference** opens this list as a window.

## Why Alt also works: Ctrl+Shift and terminals

Two things get in the way of Ctrl+Shift+T inside a terminal:

1. **Your terminal app may keep it.** Windows Terminal, GNOME Terminal,
   kitty and most others use Ctrl+Shift+T for "new tab" and Ctrl+Shift+W
   for "close tab/pane". Over SSH, closing the pane ends your session. Alt+T
   and Alt+W always reach ASE. To use Ctrl+Shift instead, unbind the keys
   in your terminal. In Windows Terminal, add this to `settings.json`:

   ```json
   "keybindings": [
     { "id": null, "keys": "ctrl+shift+t" },
     { "id": null, "keys": "ctrl+shift+w" },
     { "id": null, "keys": "ctrl+shift+p" }
   ]
   ```

2. **Classic terminals can't tell Ctrl+Shift+T from Ctrl+T.** Both send the
   same byte. ASE asks the terminal for the
   [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/)
   on startup (kitty, WezTerm, foot, Ghostty, recent iTerm2 and others support
   it). The status bar shows `kbd:kitty` when it is on: then Ctrl+Shift+T is
   exact and plain Ctrl+T / Ctrl+W go to your shell. With `kbd:legacy`,
   Ctrl+T and Ctrl+W count as the chord keys:
   - outside a shell (explorer, editor) they act like Ctrl+Shift.
   - inside a shell they wait for a digit. Any other key is passed through
     to the shell with them, so Ctrl+W still deletes a word in bash (it lands
     when you type the next key).

## Editing keys, your own bindings, the mouse

VS Code's editing keys work in files: Alt+Up/Down move lines,
Alt+Shift+Up/Down copy them, Ctrl+Shift+K deletes, Ctrl+/ comments,
Ctrl+D selects the word and then its next match. F1, then "Help: List all
key bindings" lists every key and command; change them in the settings:

```jsonc
"keybindings": { "ctrl+shift+d": "editor.copyLineDown", "alt+up": null }
```

The mouse works too: click to focus and place the cursor, drag to select
(a drag in a terminal copies only that terminal's text, not the sidebar
next to it), wheel to scroll. Shift+drag gives your terminal app's own
selection. `"mouse": false` turns it off.

## Completion

Type two letters of a word and a list opens: words from the open files and
the language's keywords. Up/Down pick, Tab or Enter accept, Esc closes,
Alt+/ asks for it. With a language server installed on the machine ASE
runs on, its suggestions and errors come too (E / W in the gutter, the
message in the status bar):

```sh
npm install -g pyright        # Python (or: pip install python-lsp-server)
npm install -g typescript-language-server typescript   # JavaScript / TypeScript
```

clangd is used for C/C++ when installed. Verilog / SystemVerilog files (.v .vh .sv .svh) are
highlighted, and use verible-verilog-ls or svls when installed. Pick or turn off servers with
`"lsp"` in the settings file.

## Settings

| Variable | Effect |
| --- | --- |
| `ASE_SHELL` | shell for new terminals (default `$SHELL`, or PowerShell on Windows) |
| `NO_COLOR` | draw without colour (focus still shows as `=` borders) |
| `ASE_KEYLOG=file` | append every key ASE receives to `file`, to debug what your terminal sends |

## Develop

```sh
npm test            # parser, editor and chord-logic tests
npm run e2e         # runs ASE inside a pseudo-terminal and types at it
node test/drive.mjs look 120 40    # print one screen at a given size
SHOT_DIR=out node test/drive.mjs shots && python tools/shot.py out/1-start.json out/1-start.png
```

Code map: `src/app.js` (layout, focus, chords), `src/input.js` (key parsing
and re-encoding), `src/screen.js` (diffing cell renderer), `src/terminal.js`
(shell + xterm.js emulator), `src/explorer.js`, `src/editor.js`,
`src/highlight.js`, `src/palette.js` (palette + quick-open),
`src/lineinput.js` (status-bar text field), `src/files.js` (file listing,
git branch). `tools/shot.py` renders screen dumps to PNG (needs Pillow).
