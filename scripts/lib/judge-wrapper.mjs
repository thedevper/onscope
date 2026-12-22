// docs/judge.md (#1253): the owner's own gh wrapper (broker.json judge.ghWrapper), a script that runs gh with the words it is
// given, such as one that picks the account for the repo. A Bash call that is exactly `bash <its path> <gh words>` is read
// as `gh <gh words>` while the wrapper and the files listed with it have the hashes the owner pinned. A worker cannot
// declare one: broker.json is an owner control.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix } from 'node:path';

const PATH = /^\/[\w./@+-]+$/;
const ok = (x) => typeof x?.path === 'string' && PATH.test(x.path) && posix.normalize(x.path) === x.path && /^[0-9a-f]{64}$/.test(x.sha256 ?? '');

// The declaration, checked: a value of the wrong kind throws, which stops the judge.
export function checkWrapper(w) {
  const bad = (why) => {
    throw new Error(`broker.json judge.ghWrapper ${why}`);
  };
  if (!w || typeof w !== 'object' || Array.isArray(w)) bad('must be an object');
  const extra = Object.keys(w).find((k) => !['path', 'sha256', 'files'].includes(k));
  if (extra) bad(`has a key it does not know (${extra})`);
  if (!ok(w)) bad('must hold path, an absolute path in plain letters, and sha256, the hash of that file (shasum -a 256 <path>)');
  const files = w.files ?? [];
  if (!Array.isArray(files) || files.length > 20 || files.some((x) => !ok(x) || Object.keys(x).length !== 2)) bad('files must be a list of {"path", "sha256"}');
  return { path: w.path, sha256: w.sha256, files };
}

const pinned = ({ path, sha256 }) => {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex') === sha256;
  } catch {
    return false;
  }
};
// One step's words (its assignments off) with the wrapper read as gh, for the merge hold, which reads each step of a line: the
// wrapper run by its path, or named after any shell. Else the words as they are. Wider than `unwrapped`, and no hash is
// asked: the hold only ever stops a call, and a changed wrapper merges as well as the pinned one.
export function ghWords(words, wrapper) {
  if (!wrapper) return words;
  const at = words.findIndex((w) => posix.normalize(w.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/)/, () => homedir())) === wrapper.path);
  return at === 0 || (at > 0 && /^(?:.*\/)?(?:ba|z|da)?sh$/.test(words[0])) ? ['gh', ...words.slice(at + 1)] : words;
}
// The call with its wrapper read as gh, or `input` itself when it is not exactly that call or a pinned file changed.
// The path stands bare and as declared, or with ~ for the home folder, as the shell reads it.
export function unwrapped(input, wrapper) {
  const command = input?.tool_input?.command;
  if (!wrapper || input.tool_name !== 'Bash' || typeof command !== 'string') return input;
  const home = `${homedir()}/`;
  const at = [wrapper.path, ...(wrapper.path.startsWith(home) ? [`~/${wrapper.path.slice(home.length)}`] : [])].find((p) => command.startsWith(`bash ${p} `));
  if (!at || ![wrapper, ...wrapper.files].every(pinned)) return input;
  return { ...input, tool_input: { ...input.tool_input, command: `gh ${command.slice(`bash ${at} `.length)}` } };
}
