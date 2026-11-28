/**
 * GET /api/health, for an outside uptime monitor: the server version and, for each local data file, whether it is
 * installed, the date of the source data in it (source_date: the publisher's Last-Modified, the crawl's end or the
 * newest notice, where the file records one) and when the file was built (built_at), with how often it is refreshed
 * (docs/nhtsa-local-data.md). Read from each file's own metadata and re-read only when the file is replaced; no file
 * paths, no secrets, no per-request data.
 * status: 'stale' (with `stale`, the dataset names) when a file the refresh installed is past the freshness check's own
 * rule (scripts/nhtsa_datasets.py: stale_after in the web server's status lines, twice the dataset's refresh cycle),
 * else 'ok'. Files built by hand (refresh 'by hand', or a refreshed dataset still in a copy put there by hand) never
 * make it stale; neither does a status line from before stale_after existed.
 */
import Database from 'better-sqlite3';
import {statSync} from 'node:fs';
import {VERSION} from './version.mjs';
import {datasetFile} from './nhtsa-local.mjs';
import {VPIC_DB_FILE} from './vpic-local.mjs';
import {RECALL_LABELS_FILE} from './recall-labels.mjs';
import {COMMUNICATIONS_FILE} from './communications.mjs';
import {INVESTIGATIONS_FILE} from './investigations.mjs';
import {epaLocalFile} from './epa-local.mjs';
import {TIRE_PLACARDS_FILE} from './tire-placards.mjs';
import {EPA_TEST_CARS_FILE} from './epa-test-cars.mjs';
import {THEFT_RATES_FILE} from './theft-rates.mjs';
import {AALA_FILE} from './aala.mjs';
import {DECODE_EVIDENCE_FILE} from './decode-checks.mjs';
import {dataStatus} from './data-status.mjs';

const vpicFile = () => (process.env.VPIC_LOCAL_DB === 'off' ? null : process.env.VPIC_LOCAL_DB || VPIC_DB_FILE);

/** name, file (a function: env overrides apply), refresh, the refresh's dataset name (scripts/nhtsa_datasets.py). */
export const HEALTH_DATASETS = [
  ['vpic', vpicFile, 'monthly', 'vpic'],
  ['recalls', () => datasetFile('recalls'), 'daily', 'nhtsa-recalls'],
  ['recall_labels', () => RECALL_LABELS_FILE, 'daily', 'recall-labels'],
  ['complaints', () => datasetFile('complaints'), 'daily', 'nhtsa-complaints'],
  ['ratings', () => datasetFile('ratings'), 'weekly', 'nhtsa-ratings'],
  ['communications', () => COMMUNICATIONS_FILE, 'daily', 'communications'],
  ['investigations', () => INVESTIGATIONS_FILE, 'daily', 'investigations'],
  ['fueleconomy', () => epaLocalFile(), 'daily', 'fueleconomy'],
  ['tire_placards', () => TIRE_PLACARDS_FILE, 'by hand'],
  ['epa_test_cars', () => EPA_TEST_CARS_FILE, 'by hand'],
  ['theft_rates', () => THEFT_RATES_FILE, 'by hand'],
  ['aala', () => AALA_FILE, 'by hand'],
  ['decode_evidence', () => DECODE_EVIDENCE_FILE, 'by hand'],
];

/** "Fri, 20 Nov 2026 14:30:38 GMT", "2026-11-17T08:47:25.07+00:00" -> "2026-11-17T08:47:25Z" (UTC). A time without a
 * zone ("2026-11-12 14:53:50", vPIC's dump time, US Eastern in practice) or a plain date gives the date only:
 * "2026-11-12". Text that is no date is returned as is. */
export function isoDate(text) {
  if (text === null || text === undefined || text === '') return null;
  const s = String(text).trim();
  const plain = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(s);
  if (plain) return Number.isFinite(Date.parse(plain[1])) ? plain[1] : s;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z') : s;
}
const newest = values => values.map(v => [v, Date.parse(v)]).filter(([, t]) => Number.isFinite(t)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
const json = text => { try { return JSON.parse(text || 'null'); } catch { return null; } };

/** {source_date, built_at} from a data file's metadata (each importer writes its own; scripts/nhtsa_datasets.py file_meta). */
export function fileDates(file) {
  const db = new Database(file, {readonly: true, fileMustExist: true});
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all());
    if (!tables.has('metadata') && tables.has('meta')) {  // vPIC (scripts/import-vpic.py)
      const m = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(r => [r.key, r.value]));
      return {source_date: isoDate(m.nhtsa_dump_started), built_at: isoDate(m.built_at), release: m.release ?? null};
    }
    const m = Object.fromEntries(db.prepare('SELECT key, value FROM metadata').all().map(r => [r.key, r.value]));
    const src = json(m.source) || {};
    const listed = [...(Array.isArray(src.sources) ? src.sources : []), ...(Array.isArray(json(m.sources)) ? json(m.sources) : [])];
    const fromList = newest(listed.map(s => s?.last_modified || s?.downloaded_at || s?.publication_date).filter(Boolean));
    return {source_date: isoDate(m.source_last_modified || src.source_last_modified || src.last_crawl_finished_at || fromList),
      built_at: isoDate(src.built_at || src.indexed_at || m.indexed_at || src.generated_at || src.dataset_generated_at)};
  } finally {
    db.close();
  }
}

const known = new Map(); // file -> {id, dates}
function datasetHealth(file) {
  if (!file) return {installed: false, reason: 'local_data_off'};
  let id;
  try { const st = statSync(file); id = `${st.ino}:${st.size}:${st.mtimeMs}`; } catch { return {installed: false}; }
  let k = known.get(file);
  if (!k || k.id !== id) {
    let dates;
    try { dates = fileDates(file); } catch { dates = {unreadable: true}; }
    k = {id, dates};
    known.set(file, k);
  }
  return {installed: true, ...k.dates};
}

/** The /api/health answer. `state`: the status directory (tests; default $NHTSA_STATE, lib/data-status.mjs). */
export function health(now = new Date(), {state} = {}) {
  const data = {}, stale = [], lines = dataStatus(state) || {};
  for (const [name, file, refresh, refreshed] of HEALTH_DATASETS) {
    data[name] = {...datasetHealth(file()), refresh};
    const line = refreshed ? lines[refreshed] : null;
    if (!line) continue;
    if (line.confirmed_at) data[name].confirmed_at = isoDate(line.confirmed_at);
    if (line.state !== 'installed' || !line.stale_after) continue;  // a copy put there by hand: the check mails, health stays ok
    data[name].stale_after = isoDate(line.stale_after);
    if (now.getTime() > Date.parse(line.stale_after)) stale.push(name);
  }
  return {status: stale.length ? 'stale' : 'ok', ...(stale.length ? {stale} : {}), server: 'vin-mcp', version: VERSION,
    checked_at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), data};
}
