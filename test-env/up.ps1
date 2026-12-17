# Build and start the ASE test box (a Linux container with an SSH server).
# Run it again after changing ASE's code: it rebuilds with the new code.
# Native tools write progress to stderr, so check exit codes instead of using -ErrorAction Stop.
$here = $PSScriptRoot
$root = Split-Path $here
$keys = Join-Path $here '.keys'
$key = Join-Path $keys 'id_ase'

# 1. A test-only SSH key (never leaves this folder; no passphrase).
if (-not (Test-Path $key)) {
    New-Item -ItemType Directory -Force $keys | Out-Null
    Start-Process ssh-keygen -ArgumentList "-q -t ed25519 -N `"`" -C ase-test -f `"$key`"" -Wait -NoNewWindow
}

# 2. Docker must be running.
docker info *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Starting Docker Desktop...'
    Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
    for ($i = 0; $i -lt 90; $i++) {
        Start-Sleep -Seconds 2
        docker info *> $null
        if ($LASTEXITCODE -eq 0) { break }
    }
    if ($LASTEXITCODE -ne 0) { throw 'Docker did not start. Open Docker Desktop and run this again.' }
}

# 3. Build with the current code and (re)start the box on 127.0.0.1:2222 only.
docker build -t ase-test -f (Join-Path $here 'Dockerfile') $root
if ($LASTEXITCODE -ne 0) { throw 'docker build failed' }
docker rm -f ase-test *> $null
docker run -d --name ase-test --hostname ase-box -p 127.0.0.1:2222:22 ase-test | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'docker run failed' }

# A rebuilt box has a new host key: forget the old one (our own file only).
Remove-Item (Join-Path $keys 'known_hosts') -ErrorAction SilentlyContinue

Write-Host ''
Write-Host 'ASE test box is running. Connect with:'
Write-Host "  powershell -File `"$(Join-Path $here 'connect.ps1')`"          (straight into ASE)"
Write-Host "  powershell -File `"$(Join-Path $here 'connect.ps1')`" -Shell   (plain shell)"
