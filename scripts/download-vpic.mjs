#!/usr/bin/env node
/**
 * Download the latest monthly improved NHTSA vPIC SQLite database (vpic.db.xz)
 * from GitHub Releases and install it to data/vpic.db.
 *
 * Usage:
 *   npm run download-db
 *   node scripts/download-vpic.mjs [--repo keptlive/vin-mcp] [--tag latest] [--out data/vpic.db] [--force]
 */
import path from 'node:path';
import { downloadVpicDb, DEFAULT_DB_FILE, DEFAULT_REPO } from '../lib/download-vpic.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : dflt; };

try {
  const res = await downloadVpicDb({
    repo: opt('--repo', process.env.VPIC_RELEASE_REPO || DEFAULT_REPO),
    tag: opt('--tag', 'latest'),
    url: opt('--url', process.env.VPIC_DB_URL || null),
    outFile: path.resolve(opt('--out', DEFAULT_DB_FILE)),
    force: args.includes('--force'),
    log: msg => console.log(msg),
  });
  if (!res.updated) console.log(`Local vPIC database is already up to date (${res.release}).`);
} catch (err) {
  console.error(`Error: ${err.message}`);
  console.error('You can build directly from NHTSA instead: npm run build-db');
  process.exit(1);
}
