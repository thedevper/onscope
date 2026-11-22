// The user's invest config: every path and private word comes from here, never from the plugin.
// $INVEST_CONFIG, else <config dir>/invest/config.json (<config dir> is $CLAUDE_CONFIG_DIR, else ~/.claude).
// {
//   "vault": "~/notes/vault",               the notes folder the skill reads and saves into
//   "marketData": "~/data/market-data",     optional point-in-time JSONL event store
//   "calls": "~/notes/vault/invest/calls.jsonl",  optional; default <vault>/invest/calls.jsonl
//   "ledger": "~/private/ledger.csv",       the outcome ledger, kept outside the vault
//   "privateWords": ["..."],                words no outside query may hold
//   "privateWordsFile": "~/private/words.txt",  more of them, one per line, # comments
//   "brokerHosts": ["api.example-broker.test"],  hosts to stop beside the built-in list
//   "save": "bash ~/bin/vault-save.sh"      optional command that saves a staged folder into the vault
// }
// A relative path is read from the config file's own folder.
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';

const home = () => process.env.HOME || homedir();
// ~ is the home folder; a relative path is read from base (the config's own folder), never from where a hook runs.
export const expand = (p, base = '.') => (typeof p === 'string' && p ? resolve(base, p.replace(/^~(?=$|\/)/, home())) : null);
const PATHS = ['vault', 'marketData', 'calls', 'ledger', 'privateWordsFile'];

export function configPath(env = process.env) {
  if (env.INVEST_CONFIG) return expand(env.INVEST_CONFIG);
  return join(env.CLAUDE_CONFIG_DIR ? expand(env.CLAUDE_CONFIG_DIR) : join(home(), '.claude'), 'invest', 'config.json');
}

// { path, exists, config, error }: a missing file is exists false; one that cannot be read or parsed is an error.
export function loadConfig(env = process.env) {
  const path = configPath(env);
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { path, exists: false, config: {} };
    return { path, exists: true, config: {}, error: `cannot read ${path}: ${e.message}` };
  }
  try {
    const config = JSON.parse(text);
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('not a JSON object');
    for (const k of [...PATHS, 'save']) {
      if (config[k] !== undefined && typeof config[k] !== 'string') throw new Error(`"${k}" must be a string`);
    }
    for (const k of ['privateWords', 'brokerHosts']) {
      if (config[k] !== undefined && !(Array.isArray(config[k]) && config[k].every((w) => typeof w === 'string'))) throw new Error(`"${k}" must be a list of strings`);
    }
    for (const k of PATHS) if (config[k]) config[k] = expand(config[k], dirname(path));
    return { path, exists: true, config };
  } catch (e) {
    return { path, exists: true, config: {}, error: `${path} is not valid: ${e.message}` };
  }
}

export function callsPath(config) {
  if (config.calls) return expand(config.calls);
  return config.vault ? join(expand(config.vault), 'invest', 'calls.jsonl') : null;
}

// A path as on disk: symlinks resolved through its nearest folder that exists, so a file not yet written still resolves.
function onDisk(p) {
  const tail = [];
  for (let head = p; ; head = dirname(head)) {
    try {
      return join(realpathSync.native(head), ...tail);
    } catch (e) {
      if (e.code !== 'ENOENT' || dirname(head) === head) throw e;
      tail.unshift(basename(head));
    }
  }
}

// Where path sits inside vault ('' for the vault itself), else null: both read as on disk, and on macOS and Windows,
// whose folders compare without case, a name differing only in case is the same. A vault that does not exist holds nothing.
export function vaultRelative(path, vault) {
  let v;
  try {
    v = realpathSync.native(vault);
  } catch {
    return null;
  }
  const p = onDisk(path);
  const same = (s) => (process.platform === 'darwin' || process.platform === 'win32' ? s.toLowerCase() : s);
  if (same(p) === same(v)) return '';
  return same(p).startsWith(same(v) + sep) ? p.slice(v.length + 1) : null;
}

// The private words, from the list and the file. Throws when a named file cannot be read: the caller fails closed.
export function privateWords(config) {
  const words = [...(config.privateWords ?? [])];
  if (config.privateWordsFile) {
    const text = readFileSync(expand(config.privateWordsFile), 'utf8');
    for (const line of text.split(/\r?\n/)) if (line.trim() && !line.trim().startsWith('#')) words.push(line);
  }
  return [...new Set(words.map((w) => w.trim()).filter((w) => w.length >= 2))];
}

// Today as YYYY-MM-DD in local time; $INVEST_TODAY pins it (tests, replays).
export const today = (env = process.env) => env.INVEST_TODAY || new Date().toLocaleDateString('sv-SE');

// A real calendar date YYYY-MM-DD: Date.parse alone takes 2025-02-30, so the parsed day must print back the same.
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

// x rounded to n decimals; null and NaN stay null.
export const round = (x, n = 4) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
