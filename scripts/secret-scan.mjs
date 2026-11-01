// Dormant until the safety milestone: reads the hook input and exits 0 with no output,
// so every git command goes ahead.
import { readStdin } from './lib/io.mjs';

await readStdin();
