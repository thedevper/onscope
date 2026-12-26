// #1386: what Claude Code writes by itself at a session start in a folder that holds .claude-plugin/: a tsconfig.json
// that only points at .claude-plugin/types/, and that folder. Read by content, so a file someone wrote or changed there
// is still work. The .d.ts files differ by version and by the MCP tools connected, so those three are known by their
// path and first lines; a version that words them otherwise reads as work again.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const POINTER = '{\n  "extends": "./.claude-plugin/types/tsconfig.json"\n}\n';
const OPTIONS = JSON.stringify({
  target: 'es2023', lib: ['es2023'], module: 'esnext', moduleResolution: 'bundler', strict: true, noUncheckedIndexedAccess: true,
  noEmit: true, skipLibCheck: true, jsx: 'react', jsxFactory: 'h', jsxFragmentFactory: 'Fragment', typeRoots: ['.'],
  types: ['claude-code', 'claude-code-tools', 'claude-code-mcp'],
});
// What it includes: folders and files of the plugin itself (../../hooks, ../../mods/index.tsx), never above it or a glob.
const INCLUDE = /^\.\.\/\.\.(?:\/(?!\.\.?(?:\/|$))[^/*?]+)+$/;
const typesConfig = (text) => {
  const c = JSON.parse(text);
  return text === `${JSON.stringify(c, null, 2)}\n` && Object.keys(c).join() === 'compilerOptions,include' && JSON.stringify(c.compilerOptions) === OPTIONS
    && c.include.every((p) => typeof p === 'string' && INCLUDE.test(p));
};
const TYPES = {
  '.gitignore': (t) => t === '*\n',
  'tsconfig.json': typesConfig,
  'claude-code/index.d.ts': (t) => /^\/\/ Written by Claude Code \d[\w.-]*\.\n\/\/ Claude Code function hooks:/.test(t),
  'claude-code-tools/index.d.ts': (t) => t.startsWith("// The inputs of the built-in tools this build has, from each tool's\n"),
  'claude-code-mcp/index.d.ts': (t) => t.startsWith('// The inputs of the MCP tools the session had connected when this mod\n'),
};

// Whether the file at `path` (relative to `top`, with /) is one of them, unchanged. A link never is.
function written(top, path) {
  try {
    const file = join(top, path);
    if (!lstatSync(file).isFile()) return false;
    const types = /(?:^|\/)\.claude-plugin\/types\/(.+)$/.exec(path)?.[1];
    if (types) return Object.hasOwn(TYPES, types) && TYPES[types](readFileSync(file, 'utf8'));
    return /(?:^|\/)tsconfig\.json$/.test(path) && readFileSync(file, 'utf8') === POINTER && existsSync(join(top, dirname(path), '.claude-plugin'));
  } catch {
    return false;
  }
}
// An untracked path of git status that Claude Code wrote.
export const claudePointer = (top, path) => !path.includes('.claude-plugin/') && written(top, path);
// An ignored path of git status (a file, or a folder ending in /) that holds only what Claude Code wrote there.
export function claudeTypesOnly(top, path) {
  if (!/(?:^|\/)\.claude-plugin\/types\//.test(path)) return false;
  if (!path.endsWith('/')) return written(top, path);
  try {
    return readdirSync(join(top, path), { withFileTypes: true }).every((e) => claudeTypesOnly(top, `${path}${e.name}${e.isDirectory() ? '/' : ''}`));
  } catch {
    return false;
  }
}
