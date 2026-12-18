# SSH into the Asciide test box. Default: open Asciide on ~/demo (re-attaches if it
# is already running). -Shell gives a plain shell instead; -Keys runs
# "acd keys" to see which keys this terminal lets through.
param([switch]$Shell, [switch]$Keys)
$here = $PSScriptRoot
$key = Join-Path $here '.keys\id_ase'
$known = Join-Path $here '.keys\known_hosts'
if (-not (Test-Path $key)) { Write-Error 'No test key yet: run up.ps1 first.'; exit 1 }
$opts = @('-t', '-p', '2222', '-i', $key, '-o', 'IdentitiesOnly=yes',
          '-o', "UserKnownHostsFile=$known", '-o', 'StrictHostKeyChecking=accept-new')
if ($Shell) { ssh @opts tester@127.0.0.1 }
elseif ($Keys) { ssh @opts tester@127.0.0.1 'acd keys' }
else { ssh @opts tester@127.0.0.1 'acd ~/demo' }
