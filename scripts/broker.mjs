// Dormant until the master milestone: reads the hook input and exits 0 with no output,
// so the native permission dialog stays.
import { readStdin } from './lib/io.mjs';

await readStdin();
