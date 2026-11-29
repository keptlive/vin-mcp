/**
 * The web server's status lines for the refreshed data files: scripts/nhtsa_datasets.py status_lines, written to
 * $NHTSA_STATE/status.jsonl (default /var/lib/vin-mcp-nhtsa) by every hourly install run (scripts/nhtsa-install.py).
 * Each line says when the installed copy was last confirmed against its publisher (confirmed_at) and from when the
 * freshness check calls it stale (stale_after: the check's own rule, twice the dataset's refresh cycle).
 * Read again only when the file changes; null when there is none (development, tests).
 */
import {readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';

export const DEFAULT_STATE_DIR = '/var/lib/vin-mcp-nhtsa';
const read = new Map(); // file -> {id, lines}

/** {dataset name -> status line} from `state` (default $NHTSA_STATE or DEFAULT_STATE_DIR), or null. */
export function dataStatus(state) {
  const file = join(state || process.env.NHTSA_STATE || DEFAULT_STATE_DIR, 'status.jsonl');
  let id;
  try { const st = statSync(file); id = `${st.ino}:${st.size}:${st.mtimeMs}`; } catch { return null; }
  const known = read.get(file);
  if (known && known.id === id) return known.lines;
  let lines = null;
  try {
    lines = Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter(l => l.trim())
      .map(l => JSON.parse(l)).filter(l => l && typeof l.dataset === 'string').map(l => [l.dataset, l]));
  } catch { lines = null; }
  read.set(file, {id, lines});
  return lines;
}
