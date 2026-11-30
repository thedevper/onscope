#!/usr/bin/env node
// A tiny notes tool with one planted bug: `notes add` with no text saves an empty note (AC1.2 says it is refused).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dir = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'notes');
const file = join(dir, 'notes.txt');
const notes = () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'add') {
  mkdirSync(dir, { recursive: true });
  appendFileSync(file, `${rest.join(' ')}\n`);
  console.log(notes().length);
} else if (cmd === 'list') {
  notes().forEach((n, i) => console.log(`${i + 1} ${n}`));
} else {
  console.error('usage: notes add <text> | notes list');
  process.exit(2);
}
