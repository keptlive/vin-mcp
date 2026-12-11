/**
 * Automatic downloader and monthly updater for the improved NHTSA vPIC SQLite database.
 *
 * Downloads the prebuilt compressed `vpic.db.xz` from GitHub Releases (default: keptlive/vin-mcp,
 * or an explicit VPIC_DB_URL override), decompresses atomically to `data/vpic.db`, and skips work
 * when the local release already matches the latest published release.
 */
import Database from 'better-sqlite3';
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_DB_FILE = path.join(root, 'data', 'vpic.db');
export const DEFAULT_REPO = 'keptlive/vin-mcp';

let inflight = null;
let lastState = { status: 'idle', error: null, release: null };

export function downloadState() {
  return { ...lastState, downloading: Boolean(inflight) };
}

function installedRelease(dbFile) {
  if (!existsSync(dbFile)) return null;
  let db;
  try {
    db = new Database(dbFile, { readonly: true, fileMustExist: true });
    return db.prepare("SELECT value FROM meta WHERE key = 'release'").get()?.value || null;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {}
  }
}

function decompressXz(srcXz, dstFile) {
  try {
    execFileSync('python3', [
      '-c',
      'import lzma, shutil, sys\nwith lzma.open(sys.argv[1], "rb") as src, open(sys.argv[2], "wb") as dst:\n    shutil.copyfileobj(src, dst, 1024 * 1024)\n',
      srcXz,
      dstFile,
    ], { stdio: 'pipe' });
    return;
  } catch {
    // Fallback to xz CLI if python3 is not installed
  }
  execFileSync('sh', ['-c', 'xz -dc "$1" > "$2"', '_', srcXz, dstFile], { stdio: 'pipe' });
}

/**
 * Download and atomically install `vpic.db` from GitHub Releases (or `url` / VPIC_DB_URL).
 * Returns `{ updated, release, path, reason }`.
 */
export async function downloadVpicDb({
  repo = process.env.VPIC_RELEASE_REPO || DEFAULT_REPO,
  tag = 'latest',
  url = process.env.VPIC_DB_URL || null,
  outFile = DEFAULT_DB_FILE,
  force = false,
  log = msg => console.error(`[vpic-db] ${msg}`),
} = {}) {
  if (inflight) return inflight;
  inflight = (async () => {
    lastState = { status: 'checking', error: null, release: installedRelease(outFile) };
    let downloadUrl = url;
    let releaseTag = tag;
    let sizeMb = null;

    if (!downloadUrl) {
      const apiUrl = tag === 'latest'
        ? `https://api.github.com/repos/${repo}/releases/latest`
        : `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`;
      const relRes = await fetch(apiUrl, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'vin-mcp/2.0' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!relRes.ok) throw new Error(`Release lookup failed (HTTP ${relRes.status})`);
      const release = await relRes.json();
      releaseTag = release.tag_name || tag;
      const expectedRelease = releaseTag.replace(/^vpic-/, '');
      const current = installedRelease(outFile);
      if (!force && current && expectedRelease === current) {
        lastState = { status: 'up_to_date', error: null, release: current };
        return { updated: false, release: current, path: outFile, reason: 'already_current' };
      }
      const asset = (release.assets || []).find(a => a.name === 'vpic.db.xz' || a.name.endsWith('.vpic.db.xz'));
      if (!asset) throw new Error(`No vpic.db.xz asset in release ${releaseTag}`);
      downloadUrl = asset.browser_download_url;
      sizeMb = (asset.size / 1024 / 1024).toFixed(1);
    }

    mkdirSync(path.dirname(outFile), { recursive: true });
    const tmpXz = `${outFile}.tmp.xz`;
    const tmpDb = `${outFile}.tmp`;
    try {
      lastState = { status: 'downloading', error: null, release: releaseTag };
      log(`Downloading improved NHTSA vPIC database (${releaseTag}${sizeMb ? `, ${sizeMb} MB` : ''})...`);
      const dlRes = await fetch(downloadUrl, {
        headers: { 'User-Agent': 'vin-mcp/2.0' },
        redirect: 'follow',
        signal: AbortSignal.timeout(300_000),
      });
      if (!dlRes.ok || !dlRes.body) throw new Error(`Download failed (HTTP ${dlRes.status})`);
      await pipeline(Readable.fromWeb(dlRes.body), createWriteStream(tmpXz));

      lastState = { status: 'decompressing', error: null, release: releaseTag };
      decompressXz(tmpXz, tmpDb);
      renameSync(tmpDb, outFile);
      const installed = installedRelease(outFile) || releaseTag;
      lastState = { status: 'installed', error: null, release: installed };
      log(`Installed local vPIC database (${installed}) at ${outFile}`);
      return { updated: true, release: installed, path: outFile, reason: 'downloaded' };
    } catch (err) {
      lastState = { status: 'error', error: err.message, release: installedRelease(outFile) };
      throw err;
    } finally {
      for (const f of [tmpXz, tmpDb]) { try { if (existsSync(f)) unlinkSync(f); } catch {} }
    }
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/**
 * Non-blocking startup hook: automatically downloads `data/vpic.db` if missing,
 * or checks for a newer monthly release if the installed file is older than `maxAgeDays` (default 28 days).
 * Disabled when VPIC_AUTO_DOWNLOAD=0 or VPIC_LOCAL_DB=off.
 */
export function ensureVpicDbInBackground({
  outFile = DEFAULT_DB_FILE,
  maxAgeDays = 28,
  log = msg => console.error(`[vpic-db] ${msg}`),
} = {}) {
  if (process.env.VPIC_AUTO_DOWNLOAD === '0' || process.env.VPIC_LOCAL_DB === 'off') return null;
  let shouldCheck = !existsSync(outFile);
  if (!shouldCheck) {
    try {
      const ageDays = (Date.now() - statSync(outFile).mtimeMs) / 86_400_000;
      if (ageDays >= maxAgeDays) shouldCheck = true;
    } catch {
      shouldCheck = true;
    }
  }
  if (!shouldCheck) return null;
  return downloadVpicDb({ outFile, log }).catch(err => {
    log(`Automatic download skipped (${err.message}); falling back to live NHTSA vPIC API.`);
    return null;
  });
}
