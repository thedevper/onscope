import { spawnSync } from 'node:child_process';
import { existsSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

// Moves a folder to the Trash, never a hard delete; whether it went.
export function toTrash(path) {
  for (const [bin, ...args] of [['trash'], ['gio', 'trash']]) {
    spawnSync(bin, [...args, path], { stdio: 'ignore', timeout: 5000 });
    if (!existsSync(path)) return true;
  }
  try {
    if (process.platform === 'darwin') renameSync(path, join(homedir(), '.Trash', basename(path)));
  } catch {}
  return !existsSync(path);
}
