# Asciide

**An IDE drawn in ASCII.** File explorer, code editor, real shells, git and
search, in one terminal window. It works the same on your own machine and on
any server you can SSH into, with VS Code-like keys.

![A short tour: run a program, jump to its error, fix it, rename a function in two files, look at the diff](docs/tour.gif)

- **Up to 9 shells** in a panel under the editor, side by side if you like
- **An editor** with syntax colours, undo, find, split view and VS Code's
  line-editing keys
- **Completion and errors** from language servers (Python, JS/TS, C/C++,
  Verilog), and word completion without one
- **Run and build** with `F5`: the open file, npm scripts, make, cargo or go;
  `F4` jumps to the errors
- **Go to a function or class** by name with `Alt+J`, in the open file or, with
  `Tab`, in the whole project
- **Errors:** a list of all of them (`Ctrl+K` `X`), `F8` to the next, and quick fixes
  (`Ctrl+K` `.`), such as the import a Python name is missing
- **Parameter hints** while you type a call
- **Folding** (`Ctrl+K` `L`) and **snippets**: `for` and `Tab` write the loop
- **Debugger** for Python and Node: `F9` sets a breakpoint, `F5` runs to it
- **Go to definition** with `F12` (`Shift+F12` back) and information about a
  word with `Ctrl+K Ctrl+I`
- **Find every use** of a name with `Shift+Alt+F12`, and rename it in every
  file with `F2`
- **Git:** changed files marked in the tree; diff, stage, commit, push,
  pull, branches and stashes in the sidebar; history, and who changed a line
- **Search and replace** in every file, and open any file by typing part of its name
- **Claude Code beside your code:** `Ctrl+K` then `A` puts the selected lines into
  the prompt of your own Claude Code
- **Sessions that survive:** detach, or lose the SSH connection, and everything
  is still running when you come back
- **Unsaved text is safe:** after a crash or a power cut it is back when you open
  the folder again
- **Finds secrets:** with [pwnls](https://github.com/TurhanErgene/pwnls), it marks
  API keys and `.env` files and asks before you commit one
- **Ten colour themes,** dark, light and high contrast
- **Everything from the keyboard.** The mouse works too

Used daily on Windows. On Linux and macOS the automatic tests pass, but it has had
little real use there: please [report](https://github.com/TurhanErgene/ASCIIDE/issues)
anything odd. For a Mac, see [On a Mac](#on-a-mac).

![Asciide: file tree with git marks, a Python file with completions, and a shell](docs/editor.png)

## Install

Needs [Node.js](https://nodejs.org) 20 or newer. The git features need `git`.

```sh
npm install -g asciide
```

Or from the source:

```sh
git clone https://github.com/TurhanErgene/ASCIIDE
cd ASCIIDE
npm install
npm link        # puts the `acd` command on your PATH
```

On Ubuntu, `apt install nodejs` gives a Node that is too old: get 20 or newer
from [nodejs.org](https://nodejs.org) or NodeSource.

No compiler is needed: the terminal library ships prebuilt binaries.

## Use it

```sh
acd               # pick: this folder, a running session, a recent folder or file, another, or a new one
acd .             # open this folder, or go back to its running session
acd notes.md      # open a file
acd ls            # list running sessions and their numbers
acd attach 2      # go back to session number 2
acd kill 2        # end it, with its shells
acd learn         # practise the keys: a short game with small tasks
acd keys          # check which keys your terminal lets through
acd update        # install the newest release
```

On a server, install it there and run `ssh -t you@server acd ~/project`.
`Alt+D` detaches and leaves everything running; the same command brings it back.

On its own, `acd` also has *Open another...*, *New file...* and *New folder...*:
type a path, or walk there with `Tab` (into a folder) and `Left` (one up).
*Practise the keys* there is the same game as `acd learn`: small tasks in the real
Asciide, with the keys shown or from memory, on files that are deleted afterwards.

After updating Asciide, quit (`Alt+Q`, then `y`) and start again: a running
session keeps the version it started with.

![The git view: changed files on the left, a diff in the editor](docs/git.png)

## Keys

The status bar shows the keys for whatever has the focus. `F1` opens the
command palette, where every command shows its key and *Help: List all key
bindings* has the full list. On a Mac, `Alt` is the option key, and Asciide
itself says `fn+Up` / `fn+Down` for `PgUp` / `PgDn`. Apple's Terminal does not pass
on `Alt+Up` / `Down` or page keys with `Alt` or `Ctrl`; there, `Ctrl+K` then `Up` /
`Down` moves the line, and `Ctrl+K` then `PgUp` / `PgDn` moves 20 lines.

Windows Terminal keeps `Ctrl+Shift+Up` / `Down` / `Home` / `End` / `K` for itself.
`F1`, then *Settings: Keys that Windows Terminal keeps* changes its settings, after a
yes, so that they reach Asciide.

| Key | Does |
| --- | --- |
| `Alt+T` then `1`-`9` | go to a terminal (an empty number starts a new shell) |
| `Alt+T` then `n` / `x` / `s` | new terminal / close (asks if something runs in it) / split |
| `Alt+T` then `m` / `h` / `+` `-` | maximize / hide / resize the panel |
| `Alt+T` then `c` | copy mode: move through the output, select, copy |
| `Alt+W` then `x` / `s` | close the editor window / split the editor |
| `Alt+1`-`9` | go to an editor window |
| `Alt+E` | explorer |
| `Alt+O` or `Ctrl+P` | open a file by name |
| `Alt+J` | go to a function or class by name; `Tab` looks in the whole project |
| `Ctrl+K` then `L` | fold the block at the cursor, or open it; `0` folds all, `9` none |
| `Alt+F` | search in every file; `F4` goes to the next result, `Tab` replaces |
| `Alt+G` | git |
| `F5` / `Shift+F5` | run or build / stop |
| `F9` | set a breakpoint; `F5` then stops there |
| `Alt+P` or `F1` | command palette |
| `Alt+D` / `Alt+Q` | detach / quit |
| `Ctrl+K` then the letter | the same as `Alt` with it, outside a shell (`O` is `Ctrl+O`) |
| `Ctrl+B` / `Ctrl+J` | show or hide the sidebar / the terminal |
| `Ctrl+PgUp` / `PgDn` | previous / next window, or terminal |
| `Alt+Left` / `Right` | move between sidebar, editor and split halves |

**Editor:** `Ctrl+S` save, `Ctrl+Z` / `Ctrl+Y` undo and redo, `Ctrl+C` / `X` /
`V` copy, cut and paste, `Ctrl+F` find, `Ctrl+R` replace, `Ctrl+G` go to line (`+50` or `-50` moves that
far), `Alt+PgUp` / `PgDn` or `Ctrl+K` then `Up` / `Down` go 20 lines (`"jumpLines"` in the
settings; `Alt+Shift+PgUp` / `PgDn` select them), `Ctrl+Backspace` / `Ctrl+Delete` delete a
word, `Ctrl+Enter` opens a line below and `Ctrl+Shift+Enter` above, `Alt+Up` / `Down`
move lines, `Alt+Shift+Up` / `Down` copy lines, `Ctrl+Shift+K` delete line,
`Ctrl+/` comment or uncomment, `Ctrl+K` `Ctrl+C` comment and `Ctrl+K` `Ctrl+U`
uncomment the selected lines (plain `C` and `U` work too), `Ctrl+D` select the
word and, with each further press, its next match too, to change them all at
once (`Ctrl+F2` selects every match), `Shift+Arrows` select, `Ctrl+Shift+Up` / `Down`
select five lines at a time, `Shift+PgUp` / `PgDn` a page. Classic terminals cannot tell `Ctrl+Shift+K` from
`Ctrl+K`; there, `Ctrl+K` `Ctrl+K` deletes the line.

**Explorer:** arrows move, `Enter` opens, `a` new file (end with `/` for a
folder), `r` rename, `d` delete (asks first, no trash), `y` copy path. Git
marks: `M` changed, `A` added, `?` new, `R` renamed, `U` conflict, `*` a folder
with changes inside.

**Git view:** `Enter` shows the diff, `Space` stages or unstages, `c` commits.

**Mouse:** click to focus or open, drag to select (double-click a word,
triple-click a line), wheel to scroll. A drag in
a terminal copies only that terminal's text, which stays marked until the next
key. Shift+drag uses your terminal
app's own selection.

Copying also reaches your own computer's clipboard over SSH, in terminals that
support OSC 52 (Windows Terminal, iTerm2, kitty, WezTerm and others).

### Why Alt and not Ctrl+Shift?

Most terminal apps keep `Ctrl+Shift+T` and `Ctrl+Shift+W` for their own tabs,
so Asciide never sees them. `Alt` gets through nearly everywhere.
`Ctrl+Shift+<key>` works as well where the terminal passes it on, which you can
check with `acd keys`. `Ctrl+T` also starts the terminal keys; in a shell, any
key that is not a terminal command is passed on together with it.

### On a Mac

`Alt` is the `Option` key. It types signs such as `†` or `é` in most terminals,
so Asciide asks macOS for your keyboard layout and takes the signs of its own
keys as `Alt`: `Option+E` is the explorer. All other signs (`@`, `[`, `{` ...)
type as usual. If you need such a letter, `"optionKeys": false` in the settings
gives it back; on layouts like Polish and French, letters are left alone anyway.
Restart or reattach after switching to another layout.

Where `Option` with a letter only starts an accent (`Option+E` on a US
keyboard), nothing reaches Asciide. Press `Ctrl+K` and then the letter instead,
so `Ctrl+K` `E` for `Alt+E`. In a shell, where `Ctrl+K` belongs to the shell,
`Ctrl+T` starts the terminal keys and `F1` lists all commands. Terminals keep
most keys with `Cmd` for themselves.

`Cmd+Left` / `Right` go to the start and end of the line where the terminal passes
them on and tells keys apart, as Ghostty does. In others they can arrive as
`Ctrl+A` and `Ctrl+E`, which select everything and open the explorer. `acd keys`
shows what arrives.

In a shell `Option+Left` / `Right` go by word. The first time you press one in the
editor, Asciide asks whether it should go by word there too. That is the *Mac style*:
`Option+arrows` by word (`Shift` selects), `Ctrl+A` / `Ctrl+E` to the start and end
of the line, and `Alt+A` for select all. Without it, `Option+arrows` move to the next
pane. `F1`, then *Settings: Mac style* switches it.

To use `Option` as `Alt` for everything, tell your terminal once. `Option`
then no longer types signs, which matters if your keyboard needs it for `@`, `[` or `{`:

| Terminal | Setting |
| --- | --- |
| Terminal | Settings > Profiles > Keyboard > *Use Option as Meta key* |
| iTerm2 | Settings > Profiles > Keys > *Left Option key*: `Esc+` |
| kitty | `macos_option_as_alt yes` in `kitty.conf` |
| Ghostty | `macos-option-as-alt = true` in its config |
| VS Code | `"terminal.integrated.macOptionIsMeta": true` |

- `F1` to `F12` need `fn` on most MacBooks. `Alt+P` opens the command palette
  as `F1` does, and any other key can be changed in *Settings: Change keys*.
- macOS keeps `Ctrl` with the arrow keys for Mission Control. Turn those off in
  System Settings > Keyboard > Keyboard Shortcuts to move by word.
- What you copy goes to the Mac's clipboard in every terminal.
- `acd keys` shows which keys your terminal lets through.

Is something off? Please [open an issue](https://github.com/TurhanErgene/ASCIIDE/issues).

## Updating

```sh
acd --version     # the version you have
acd update        # shows what is new, asks, and installs it
```

When a newer release is out, the start screen and a session you open say so.
`acd update` works for a clone as above and for `npm install -g`. It stops if you
changed Asciide's own files.

To know about releases, Asciide asks GitHub for the latest one at most once a day.
The request says nothing about you or your files, but GitHub sees your IP address,
as with any download. `"updateCheck": false` in the settings turns it off.

Got Asciide before 0.3.0? That version has no `acd update`: run `git pull` and
`npm install` in its folder once.

A session keeps running the version it was started with. After an update its
title bar says `OLD VERSION`: press `F1` and choose *Restart* to start it again
with your files, unsaved text and layout. The shells are new ones, so programs
running in them stop. `acd ls` marks old sessions too.

## Completion

A list opens after two letters: words from your open files and the language's
keywords. `Tab` or `Enter` accepts, `Esc` closes, `Alt+/` asks for it.

Install a language server on the machine Asciide runs on and its suggestions
and errors appear too. `F1`, then *Settings: Install a language server* does it
for Python, JavaScript and TypeScript:

| Language | Server |
| --- | --- |
| Python | `npm install -g pyright` |
| JavaScript, TypeScript | `npm install -g typescript-language-server typescript` |
| C, C++ | clangd |
| Verilog, SystemVerilog | verible-verilog-ls or svls |


### Closing brackets

Typing `(`, `[`, `{` or a quote writes the closing one too. Typing that yourself steps
over it, `Backspace` between the two takes both, and `Enter` between brackets opens an
indented line. `"closeBrackets": false` in the settings turns it off.

### Snippets

Type `for`, `if`, `def`, `function` or the like on a line of its own and press
`Tab` for the whole block; the list under the word shows it too, marked `snip`. `Tab` then goes to the next place to fill in,
`Shift+Tab` back, and `Esc` ends it. `F1`, then *Edit: Insert a snippet* lists them.

Your own go in the settings, by file extension, or `"*"` for every file. `$1` and
`${2:text}` are places to fill in, `$0` is the last one, and `\t` is one indent:

```json
"snippets": { "py": { "pr": "print($0)", "t": ["def test_$1():", "\t$0"] } }
```

## Git

`Alt+G` shows the changed files. In that list:

| Key | |
|---|---|
| `Enter` | show the diff, or go through the conflicts of a file marked `U` |
| `Space`, `S` / `U` | stage or unstage the file, or all of them |
| `c` | commit what is staged |
| `p` / `P` / `f` | pull / push / fetch |
| `b` | switch to another branch, or make one |
| `z` / `Z` | stash the changes / bring a stash back |
| `l` / `h` | history of the branch / of the selected file |

When you and the server both have new commits, `p` asks whether to merge or
rebase. Asciide never force-pushes, and files with unsaved text stop a pull, a
switch or a stash. Open windows follow what git changes on disk. If the server
wants a login, run `git push` once in a terminal.

**Merge conflicts:** when both sides changed the same lines, the files are listed
under *CONFLICTS*. `Enter` opens one and asks at each conflict: `m` keeps your
version, `t` theirs, `b` both, `n` and `p` go to the next and previous one, `Esc`
lets you edit by hand (`Ctrl+K` then `M` goes on). `Ctrl+Z` takes a choice back.
After the last one Asciide saves the file and marks it resolved, if you say yes;
`c` then commits the merge. *Abort merge* in the `F1` menu undoes all of it.

In a history, type to filter by message, author or commit number, and `Enter`
shows what the commit changed. In the editor, `Ctrl+K` then `H` lists the
commits of the open file, also from before it was renamed. `Ctrl+K` then `B`
shows who last changed each line and when, and `Ctrl+K` then `O` opens that
line's commit.

Git refuses a repository that another user owns, such as one inside WSL opened
from Windows. Asciide asks whether you trust it, and on yes adds it to git's
`safe.directory` list. For a project in WSL it is better, and much faster, to
install Asciide inside WSL and run `acd` there.

## Run and build

`F5` runs your project in a terminal of its own, after saving unsaved files. It
finds npm scripts, make targets, Cargo, Go and CMake projects, and can run the
open file itself (Python with the project's `.venv`, JavaScript, C, C++, Rust,
shell, Verilog and more; the language's own tools must be installed). With
several to choose from it asks once and remembers the answer for that folder.

`Ctrl+F5` chooses again, or takes any command you type. `Shift+F5` stops the
program. `F4` and `Shift+F4` step through the places in your files that the
output names, such as compile errors and tracebacks. In a normal shell, `F5`
goes to the shell.

Your own command for a kind of file goes in the settings:
`"run": { "py": "python3 -X dev {file}" }`.

### Breakpoints

`F9` sets a breakpoint, shown as `*` beside the line. While there is one, `F5` runs
your Python or Node program until it gets there, also through `npm start` and the
like. Then `>` marks the line, with the values of its names behind it. Nothing needs
to be installed.

| Key | Does |
| --- | --- |
| `F5` | go on, to the next breakpoint or the end |
| `F10` | go to the next line |
| `F11` or `Shift+F10` | go into the call |
| `Shift+F11` | go on until this function is done |
| `Ctrl+K` then `V` | list all values; `Enter` looks inside one, and you can work out others or go to the caller |
| `Shift+F5` | stop the program |

It also stops where an error nobody catches happens, except directly in the outermost
code of an ES module. It does not work in other threads, in TypeScript that is
translated first (`tsx`), or for Python started by another program.

## Replace

`Ctrl+R` replaces in the open file, or `Tab` in the find bar (`Ctrl+F`). It goes
from match to match and asks: `y` yes, `n` skip, `a` all the rest. `Ctrl+Z` takes
it back. With several lines selected, it stays inside them.

`Alt+F` then `Tab` replaces in every file of the folder. Type what to find and
what to put there, and look through the list: `Space` leaves a line out, `F` its
whole file. The bottom shows the selected line before and after. `Enter` asks once
more, then replaces. Files with unsaved text stay unsaved, the others are saved.
*Undo the last rename or replace in files* in the `F1` menu takes it back in all
files at once.

Capitals count when you type one; `Alt+C` makes them always count. With `Ctrl+R` in
the list you search for a pattern (regex); `$1` in the new text is then its first
group, `\n` a line break.

## Definitions

`Alt+J`, or `Ctrl+K` then `J`, lists the functions, classes and the like in the open
file. Type part of a name (`Box.open` works too) and press `Enter`; `Shift+F12` comes
back. `Tab` lists those of the whole project. The project's list, and the file's
without a language server, comes from the text, so unusual code can be missed.

`F12` goes to where the word under the cursor is defined, `Shift+F12` comes
back. With a language server it searches the whole project; without one, the
open files (`def name`, `function name`, `class name`, `name = ...`).
`Ctrl+K Ctrl+I` shows what the language server knows about the word, such as
its type and documentation; any key closes it.

`Shift+Alt+F12`, or `Ctrl+K` then `R`, lists every use of the word. `Enter` goes
to one, `F4` and `Shift+F4` step through them. Without a language server it
looks for the same word as text.

`F2` renames the word in every file of the folder. It lists the changed lines
first and changes nothing until you press `Enter` on the top line. Files with
unsaved text stay unsaved. *Undo the last rename or replace in files* in the `F1` menu takes it back
in all files at once. Without a language server it changes only the open file.


## Errors, fixes and hints

Errors come from the language server. `Ctrl+K` then `X` lists all errors and
warnings; type to filter, `Enter` goes there. `F8` and `Shift+F8` go to the next and
previous one, through all files. Most servers only report files you have opened.

`Ctrl+K` then `.` offers what the server can do about the error at the cursor. For a
Python name that is not defined it also offers the import, from your project or
Python's own library. In open windows `Ctrl+Z` takes a fix back.

While you type a call, a line above it shows what the function takes, with the
current part marked. `Esc` closes it, `Ctrl+K` then `Space` asks for it. Without a
language server this works for functions defined in an open file.

In a project with tens of thousands of files, a language server can take half a
minute before it says anything.

## Claude Code

If you use [Claude Code](https://code.claude.com/docs/en/setup), select some
lines and press `Ctrl+K` then `A`. Asciide opens it in a terminal of its own and
puts the place (`@src/app.js#L3-9`) into its prompt; without a selection, the
whole file. Write your question and press `Enter`. Nothing is sent before that.

Claude Code asks before it changes a file. Open windows show the change within
two seconds, `Ctrl+Z` takes it back, and `Alt+G` shows the diff. Unsaved files
are saved first, as Claude Code reads them from disk. If
[pwnls](#secrets) found a secret in the file, Asciide asks before handing it over.

Asciide starts the program you installed, unchanged and with your own login, and
has no part in what it sends. It is not made or endorsed by Anthropic.
`"claude": false` in the settings turns this off.

When Claude Code finishes or asks something while you are in another window or
terminal, the status bar says so and its tab shows `(!)` until you go there. This
works in any terminal you start it in.

## Formatting

`Shift+Alt+F` formats the file, with the tool its language usually has and your
project's settings for it. A tool installed in the project (`node_modules`,
`.venv`) comes first, then one on your `PATH`:

| Language | Formatter |
| --- | --- |
| JavaScript, TypeScript, JSON, HTML, CSS, Markdown, YAML | `npm install -g prettier` |
| Python | `pip install ruff`, or Black |
| C, C++ | clang-format |
| Go, Rust | gofmt, rustfmt |
| Shell | shfmt |
| Verilog, SystemVerilog | verible-verilog-format |

`"formatOnSave": true` in the settings formats on every `Ctrl+S`, and `"format"`
sets another tool for a file extension. A formatter from a project runs that
project's code, so be careful in folders you do not trust.

## Secrets

Install [pwnls](https://github.com/TurhanErgene/pwnls), a small scanner by the
same author, and Asciide warns you before a key ends up in git:

```sh
pipx install git+https://github.com/TurhanErgene/pwnls
```

- Files with a secret that git has or would commit get a red `!` in the tree.
- Committing in the git panel asks first when a secret is staged.
- `F1`, then *Git: Scan for secrets* lists all of them; `Enter` goes to the line.

The scan runs on your machine, and only on its own inside git repositories. Is
pwnls not on your `PATH`? Set `"pwnls": ["python", "/path/to/pwnls.py"]`.
`"pwnls": false` turns all of it off.

## Settings

`F1`, then *Settings: Open settings file*. It lives at
`~/.config/asciide/config.json`, explains each option, and applies when you
save: shell, colour theme, tab size, layout, hidden folders, language servers and
keys. For example:

```jsonc
{
  "shell": "zsh",
  "exclude": ["dist", "build"],
  "keybindings": { "ctrl+shift+d": "editor.copyLineDown", "alt+up": null }
}
```

### Unsaved text

While a window has unsaved text, Asciide keeps a copy of it, about a second behind
your typing. After a crash, a kill or a power cut, open the folder again: the
text is back in its window, still unsaved. `Ctrl+S` saves it, `Ctrl+Z` shows the
file as it is on disk. The start screen marks folders that have some.

The copies lie in `~/.config/asciide/unsaved`, readable by you only, and go when
you save the file or close it without saving. They hold the text as it is,
passwords in it included; `"keepUnsaved": false` in the settings keeps none.

### Your own keys

`F1`, then *Settings: Change keys* (or `Ctrl+K` `Ctrl+S` outside a shell) lists
every command with its keys. `Enter` on one, press the new key (or two in a
row, such as `Ctrl+K` then `M`), and `Enter` again. Asciide says when the key is already
taken, and saves the change in the settings file. `Delete` leaves the command
without a key, `Backspace` gives it back its original ones, and the last line of
the list does that for all of them.

### Colour themes

`F1`, then *Settings: Choose colour theme* (or `Ctrl+K Ctrl+T` outside a shell)
lists them. Moving through the list shows each one at once; `Enter` keeps it and
saves it in your settings, `Esc` goes back.

![Asciide's colour themes](docs/themes.png)

`default` draws on your terminal's own background; the others paint theirs, and
give the shells matching colours. `"colors"` changes single colours on top:

```jsonc
{
  "theme": "midnight",
  "colors": { "comment": "#8fa3c8", "accent": 208 }
}
```

Themes use 24-bit colour where the terminal says it has it, and the nearest of
the 256 standard colours otherwise. Over SSH that is usually not passed on: if
your terminal has 24-bit colour, put `export COLORTERM=truecolor` in the
server's shell profile.

### Environment variables

| Variable | Effect |
| --- | --- |
| `ASCIIDE_SHELL` | shell for new terminals |
| `NO_COLOR` | draw without colour, whatever the theme |
| `COLORTERM` | `truecolor` uses 24-bit colour, anything else the 256-colour palette |
| `ASCIIDE_KEYLOG=file` | log every key to `file`, to debug a terminal. It records what you type, passwords too |

## Develop

```sh
npm test        # unit tests
npm run e2e     # runs Asciide in a pseudo-terminal and types at it
```

`tools/demo.mjs` and `tools/gif.py` record the tour at the top of this page.

[test-env](test-env/README.md) has a throwaway Linux box in Docker for trying
it over real SSH. `src/app.js` holds the layout and key handling; `src/screen.js`
draws, `src/themes.js` has the colour themes, `src/input.js` parses keys,
`src/server.js` and `src/client.js` run the sessions.

## License

[MIT](LICENSE)
