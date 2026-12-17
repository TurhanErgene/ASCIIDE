# SSH into the ASE test box. Default: open ASE on ~/demo (re-attaches if it
# is already running). -Shell gives a plain shell instead.
param([switch]$Shell)
$here = $PSScriptRoot
$key = Join-Path $here '.keys\id_ase'
$known = Join-Path $here '.keys\known_hosts'
if (-not (Test-Path $key)) { Write-Error 'No test key yet: run up.ps1 first.'; exit 1 }
$opts = @('-t', '-p', '2222', '-i', $key, '-o', 'IdentitiesOnly=yes',
          '-o', "UserKnownHostsFile=$known", '-o', 'StrictHostKeyChecking=accept-new')
if ($Shell) { ssh @opts tester@127.0.0.1 }
else { ssh @opts tester@127.0.0.1 'ase ~/demo' }
