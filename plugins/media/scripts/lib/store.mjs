// The job store: one JSON line per change of a job, appended to <assets>/<repo>/jobs.jsonl. The last line of an id is
// the job as it stands, so a job written before a crash or a restart is read back by id and carried on. Append only:
// an earlier line is never rewritten, so a cut write loses at most its own line (a line that does not parse is skipped
// and counted in bad()).
// The file is read once per store; this process's own writes update that map.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// clean(text) runs on every line before it is written (gen.mjs takes the API key out there).
export function openStore(dir, { clean = (s) => s, name = 'jobs.jsonl' } = {}) {
  const file = join(dir, name);
  const jobs = new Map();
  let bad = 0;
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        bad++; // a line cut by a crash: the one before it still stands, and a caller that counts money refuses
        continue;
      }
      if (typeof rec?.id === 'string') jobs.set(rec.id, { ...(jobs.get(rec.id) ?? {}), ...rec });
      else bad++;
    }
  }
  return {
    file,
    // Lines skipped as unreadable (not JSON, or no string id).
    bad: () => bad,
    all: () => [...jobs.values()],
    get: (id) => jobs.get(id),
    // Writes the changed fields of one job; the job is the merge of all its lines.
    put(id, fields) {
      const rec = JSON.parse(clean(JSON.stringify({ id, ...fields, at: new Date().toISOString() })));
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      appendFileSync(file, `${JSON.stringify(rec)}\n`, { mode: 0o600 });
      jobs.set(id, { ...(jobs.get(id) ?? {}), ...rec });
      return jobs.get(id);
    },
  };
}

// What a job counts against the budget: its actual cost once known, else its estimate. A job the provider never got
// (sent: false) costs nothing.
export const charged = (job) => (job.sent === false ? 0 : (job.actualUsd ?? job.estUsd ?? 0));
