# Asciide test box

A throwaway Debian container with an SSH server, Node and Asciide installed,
plus `~/demo`: a small project (JavaScript, Python, shell, YAML, HTML,
Markdown) in a git repository with one staged change, two unstaged changes
and a new file. It listens on `127.0.0.1:2222` only.

Needs Docker Desktop. From PowerShell:

```powershell
.\test-env\up.ps1        # build with the current code and start (again after code changes)
.\test-env\connect.ps1   # ssh in, straight into Asciide on ~/demo (re-attaches)
.\test-env\connect.ps1 -Shell   # plain shell instead
.\test-env\down.ps1      # delete the box
node test-env/check.mjs  # 11 checks over real SSH: shell, git, search, detach, dropped connection
```

The login is user `tester` with a test-only key that `up.ps1` creates in
`test-env/.keys/` (ignored by git). Passwords are switched off.

Things to try: run something in the shell, `Alt+D` to detach, close the
window, connect again - it is all still there. Kill the window instead of
detaching: same. `Alt+G` git, `Alt+F` search "TODO", `T` then `s` to split,
`T` then `c` for copy mode, palette > "Settings: Open settings file".
