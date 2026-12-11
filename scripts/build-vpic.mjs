#!/usr/bin/env node
/**
 * Download NHTSA's monthly standalone vPIC release, build data/vpic.db with our
 * reviewed rule fixes (data-src/vpic-rule-fixes.jsonl), and verify every fix.
 *
 * Requires: Python 3 + Node 22+ (no PostgreSQL or SQL Server required).
 *
 * Usage:
 *   npm run build-db                                  # auto-detects latest available NHTSA monthly release
 *   node scripts/build-vpic.mjs --release 2026_11     # build a specific YYYY_MM release
 *   node scripts/build-vpic.mjs --compress            # also emit data/vpic.db.xz and update docs/vpic-rule-fixes.md
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const has = flag => args.includes(flag);
const opt = (name, dflt) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : dflt; };

const outDb = path.resolve(opt('--out', path.join(root, 'data', 'vpic.db')));
const workDir = path.resolve(opt('--work', path.join(root, 'data', '.vpic-build')));
const compress = has('--compress');
const updateDocs = has('--update-docs') || compress;

/** Candidate YYYY_MM releases from current month back 6 months. */
function recentMonths(count = 6) {
  const now = new Date();
  const out = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}_${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

async function resolveRelease(explicit) {
  if (explicit) return explicit;
  for (const rel of recentMonths(6)) {
    const url = `https://vpic.nhtsa.dot.gov/downloads/vPICList_lite_${rel}.plain.zip`;
    try {
      const res = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': 'vin-mcp-builder/2.0' }, signal: AbortSignal.timeout(10_000) });
      if (res.ok) return rel;
    } catch {}
  }
  throw new Error('Could not find a recent monthly vPIC release on vpic.nhtsa.dot.gov; pass --release YYYY_MM explicitly.');
}

const release = await resolveRelease(opt('--release', null));
const zipName = `vPICList_lite_${release}.plain.zip`;
const zipUrl = `https://vpic.nhtsa.dot.gov/downloads/${zipName}`;
mkdirSync(workDir, { recursive: true });
mkdirSync(path.dirname(outDb), { recursive: true });
const zipPath = path.join(workDir, zipName);

if (!existsSync(zipPath)) {
  console.log(`Downloading NHTSA vPIC ${release} (${zipUrl})...`);
  const res = await fetch(zipUrl, { headers: { 'User-Agent': 'vin-mcp-builder/2.0' }, signal: AbortSignal.timeout(600_000) });
  if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
  const tmpZip = `${zipPath}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmpZip));
  renameSync(tmpZip, zipPath);
} else {
  console.log(`Using cached ${zipPath}`);
}

const tmpDb = `${outDb}.tmp`;
if (existsSync(tmpDb)) unlinkSync(tmpDb);

console.log(`Building ${outDb} with reviewed rule fixes...`);
const imp = spawnSync('python3', [path.join(root, 'scripts', 'import-vpic.py'), '--dump', zipPath, '--out', tmpDb, '--release', release], { stdio: 'inherit' });
if (imp.status === 3) {
  console.error('NHTSA changed its decode SQL functions; review lib/vpic-local.mjs before updating.');
  process.exit(3);
}
if (imp.status !== 0 && imp.status !== 4) {
  console.error(`import-vpic.py exited with status ${imp.status}`);
  process.exit(imp.status || 1);
}

renameSync(tmpDb, outDb);

console.log('Verifying reviewed rule fixes...');
const chk = spawnSync(process.execPath, [path.join(root, 'scripts', 'check-vpic-rule-fixes.mjs'), '--db', outDb], { stdio: 'inherit' });
if (chk.status !== 0) {
  console.warn('Warning: some rule fixes need review against this NHTSA release.');
}

if (updateDocs) {
  console.log('Updating docs/vpic-rule-fixes.md...');
  execFileSync(process.execPath, [path.join(root, 'scripts', 'vpic-rule-diff.mjs'), '--db', outDb, '--out', path.join(root, 'docs', 'vpic-rule-fixes.md')], { stdio: 'inherit' });
}

if (compress) {
  const xzPath = `${outDb}.xz`;
  console.log(`Compressing ${xzPath}...`);
  execFileSync('xz', ['-T0', '-6', '-k', '-f', outDb], { stdio: 'inherit' });
}

console.log(`Done: ${outDb} (NHTSA vPIC release ${release})`);
