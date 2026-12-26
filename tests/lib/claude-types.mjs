// What Claude Code 2.1.358 writes into a folder that holds .claude-plugin/ (#1386), cut to the parts onscope reads.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const POINTER = '{\n  "extends": "./.claude-plugin/types/tsconfig.json"\n}\n';
const OPTIONS = {
  target: 'es2023', lib: ['es2023'], module: 'esnext', moduleResolution: 'bundler', strict: true, noUncheckedIndexedAccess: true,
  noEmit: true, skipLibCheck: true, jsx: 'react', jsxFactory: 'h', jsxFragmentFactory: 'Fragment', typeRoots: ['.'],
  types: ['claude-code', 'claude-code-tools', 'claude-code-mcp'],
};
export const TYPES = {
  '.gitignore': '*\n',
  'tsconfig.json': `${JSON.stringify({ compilerOptions: OPTIONS, include: ['../../hooks', '../../tests'] }, null, 2)}\n`,
  'claude-code/index.d.ts': '// Written by Claude Code 2.1.358.\n// Claude Code function hooks: the plugin API\'s TypeScript declarations.\n',
  'claude-code-tools/index.d.ts': '// The inputs of the built-in tools this build has, from each tool\'s\n// input schema.\n',
  'claude-code-mcp/index.d.ts': '// The inputs of the MCP tools the session had connected when this mod\n// was last saved.\n',
};
// The files of a session start, under `dir`.
export function claudeTypes(dir) {
  const write = (p, text) => (mkdirSync(dirname(join(dir, p)), { recursive: true }), writeFileSync(join(dir, p), text));
  write('tsconfig.json', POINTER);
  for (const [name, text] of Object.entries(TYPES)) write(`.claude-plugin/types/${name}`, text);
}
