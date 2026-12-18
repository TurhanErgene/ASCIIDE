import { spawn } from 'node:child_process';

// On Windows, Node reads the console as key events and drops mouse events.
// Switching the console to VT input makes the terminal's own sequences
// (mouse reports included) arrive as text, as on Linux. Node has no call for
// that, so a short PowerShell does it; the setting lives on the console and
// Node restores the old mode when raw mode ends. Elsewhere: nothing to do.
const SCRIPT = `
Add-Type -Namespace AsciideW -Name C -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetStdHandle(int n); [DllImport("kernel32.dll")] public static extern bool GetConsoleMode(System.IntPtr h, out uint m); [DllImport("kernel32.dll")] public static extern bool SetConsoleMode(System.IntPtr h, uint m);'
$h = [AsciideW.C]::GetStdHandle(-10); $m = 0
if ([AsciideW.C]::GetConsoleMode($h, [ref]$m)) { [void][AsciideW.C]::SetConsoleMode($h, (($m -bor 0x280) -band (-bnot 0x40))) }
`;

export function winMouseInput() {
  if (process.platform !== 'win32' || !process.stdin.isTTY) return;
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { stdio: ['inherit', 'ignore', 'ignore'], windowsHide: true });
    p.on('error', () => {});
  } catch {
    /* no PowerShell: keyboard only */
  }
}
