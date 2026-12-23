import { spawn } from 'node:child_process';

// Copying on a Mac. Apple's Terminal does not know OSC 52 and iTerm2 has it
// turned off at first, so the text also goes to the Mac's own pbcopy. Over SSH
// that would be the wrong computer.
export const usesPbcopy = (platform = process.platform, e = process.env) => platform === 'darwin' && !e.SSH_CONNECTION && !e.SSH_TTY;

export function pbcopy(text, cmd = 'pbcopy') {
  // without a UTF-8 locale it garbles everything but plain ASCII
  const p = spawn(cmd, [], { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
  p.on('error', () => {}); // OSC 52 was sent as well
  p.stdin.on('error', () => {});
  p.stdin.end(text);
}
