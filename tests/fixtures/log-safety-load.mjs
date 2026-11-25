// Preload for one test: prints "safety.mjs loaded" to stderr at exit when the script imported scripts/safety.mjs.
import { registerHooks } from 'node:module';

let loaded = false;
registerHooks({
  resolve(specifier, context, next) {
    const out = next(specifier, context);
    if (out.url.endsWith('/scripts/safety.mjs')) loaded = true;
    return out;
  },
});
process.on('exit', () => loaded && process.stderr.write('safety.mjs loaded\n'));
