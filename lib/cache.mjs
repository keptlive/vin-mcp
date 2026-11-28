// LRU caches with TTL for reports and the make/model/year answers they are built from.
//
// Two rules keep a cached answer from outliving what it says (docs/nhtsa-local-data.md, "Cached answers"):
//  - an answer the live API gave because a local copy could not, or an answer standing in for a failed lookup
//    (data_source.fallback_reason, live_api: 'failed', the FuelEconomy.gov web service), is kept FALLBACK_TTL_MS only;
//  - every entry remembers the identity (inode, size, mtime) of the data files it was built from, and is dropped when
//    one of them has been replaced since (the hourly refresh renames a new file over the old one);
//  - for SETTLE_MS after a replaced file is noticed, nothing is cached: the readers may still answer from the old
//    file for up to a minute, and such an answer would otherwise carry the new file's identity.
import {statSync} from 'node:fs';
import {datasetFile} from './nhtsa-local.mjs';
import {RECALL_LABELS_FILE} from './recall-labels.mjs';
import {FUELECONOMY_FILE} from './fueleconomy-index.mjs';
import {VPIC_DB_FILE} from './vpic-local.mjs';
import {TIRE_PLACARDS_FILE} from './tire-placards.mjs';
import {EPA_TEST_CARS_FILE} from './epa-test-cars.mjs';
import {THEFT_RATES_FILE} from './theft-rates.mjs';
import {AALA_FILE} from './aala.mjs';
import {DECODE_EVIDENCE_FILE} from './decode-checks.mjs';

const DEFAULT_MAX = 1000;
const DEFAULT_TTL = 60 * 60 * 1000; // 1 hour
/** How long a fallback or failure answer is kept. */
export const FALLBACK_TTL_MS = 5 * 60 * 1000;

// ---- data file identities: statted at most every STAMP_MS per file (a lookup costs nothing in between)
const STAMP_MS = 30_000;
/**
 * How long after a replaced data file is noticed no answer is cached. The recall, complaint, rating and vPIC readers
 * reopen a replaced file within 60 s (RECHECK_MS in lib/nhtsa-local.mjs, lib/vpic-local.mjs) and a report waits up to
 * 30 s more for NHTSA's complaints, so an answer finished in this window may come from the old file; once the
 * identity changed it would carry the new one and be kept its full time. Installs happen a few times a day.
 */
export const SETTLE_MS = 120_000;
const stamps = new Map(); // file -> {id, at, changedAt}
function fileId(file) {
  try { const st = statSync(file); return `${st.ino}:${st.size}:${st.mtimeMs}`; } catch { return 'missing'; }
}
/** {id: one string naming the current version of each file, changed: when one was last seen replaced (0: never)}. */
function currentFiles(files, now = Date.now()) {
  let changed = 0;
  const id = files.filter(Boolean).map(f => {
    let s = stamps.get(f);
    if (!s || now - s.at >= STAMP_MS) {
      const id = fileId(f);
      s = {id, at: now, changedAt: s && s.id !== id ? now : (s?.changedAt ?? 0)};
      stamps.set(f, s);
    }
    changed = Math.max(changed, s.changedAt);
    return s.id;
  }).join('|');
  return {id, changed};
}
/** One string naming the current version of each file (null entries: a dataset switched off). */
export function filesStamp(files, now = Date.now()) { return currentFiles(files, now).id; }
/** Forget the remembered file identities (tests; the next lookup stats again, as if for the first time). */
export function clearFileStamps() { stamps.clear(); }
/** Stat every file again at the next lookup, keeping what was seen before (tests: "30 s later"). */
export function refreshFileStamps() { for (const s of stamps.values()) s.at = -Infinity; }

export class LRUCache {
  /**
   * @param {object} [opts]
   * @param {() => string[]} [opts.files] data files the cached answers come from: an entry is dropped once one is replaced
   * @param {(value) => boolean} [opts.shortLived] answers kept only `shortTtl` (fallback or failure answers)
   * @param {number} [opts.settleMs] no caching this long after one of `files` was seen replaced (SETTLE_MS)
   */
  constructor(max = DEFAULT_MAX, ttl = DEFAULT_TTL, {files = null, shortLived = null, shortTtl = FALLBACK_TTL_MS, settleMs = SETTLE_MS} = {}) {
    this.max = max;
    this.ttl = ttl;
    this.files = files;
    this.shortLived = shortLived;
    this.shortTtl = shortTtl;
    this.settleMs = settleMs;
    this.map = new Map(); // key → { value, expires, stamp }
  }

  stamp() { return this.files ? filesStamp(this.files()) : null; }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expires || (this.files && entry.stamp !== this.stamp())) {
      this.map.delete(key);
      return undefined;
    }
    // Move to end (most recent)
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    this.map.delete(key); // remove old position
    let stamp = null;
    if (this.files) {
      const now = Date.now(), current = currentFiles(this.files(), now);
      if (current.changed && now - current.changed < this.settleMs) return; // may come from the replaced file
      stamp = current.id;
    }
    const ttl = this.shortLived?.(value) ? Math.min(this.shortTtl, this.ttl) : this.ttl;
    this.map.set(key, { value, expires: Date.now() + ttl, stamp });
    // Evict oldest if over capacity
    if (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
  }

  has(key) {
    return this.get(key) !== undefined;
  }

  delete(key) {
    return this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }

  // Prune all expired entries
  prune() {
    const now = Date.now();
    const stamp = this.stamp();
    for (const [key, entry] of this.map) {
      if (now > entry.expires || (this.files && entry.stamp !== stamp)) this.map.delete(key);
    }
  }
}

// ---- which answers are fallbacks or stand-ins for failures

/** A NHTSA answer the live API gave because the local copy could not, or a local/empty answer after a live failure. */
export function nhtsaFallback(answer) {
  const ds = answer?.data_source;
  if (!ds || typeof ds !== 'object') return false;
  if (ds.live_api === 'failed') return true;
  // NHTSA_COMPLAINTS_FIRST=live asks the live API first on purpose: its answers are not fallbacks.
  return Boolean(ds.fallback_reason) && ds.fallback_reason !== 'live_first';
}
/** Related-name recalls asked of NHTSA's live products/recalls API (the local recall copy not in use). */
export function relatedFromLiveApi(related) {
  return related?.label_sources?.products_api !== undefined && related.label_sources.products_api !== 'not_asked';
}
/** A fuel answer from the FuelEconomy.gov web service: the local EPA copy was missing or had nothing for that make. */
export function fuelFallback(fuel) {
  return typeof fuel?.data_source === 'string' && /web service/i.test(fuel.data_source);
}
/** A whole report holding any fallback answer, or decoded by NHTSA's live vPIC API (the local decoder could not). */
export function reportHasFallback(report) {
  if (!report || typeof report !== 'object') return false;
  return nhtsaFallback(report.recalls) || nhtsaFallback(report.complaints) || nhtsaFallback(report.safety_ratings)
    || relatedFromLiveApi(report.recalls?.related_models) || fuelFallback(report.fuel_economy)
    || report.decode_source?.source === 'nhtsa_vpic_api';
}

// ---- the data files each cache's answers come from (env overrides apply at lookup time)
const vpicFile = () => (process.env.VPIC_LOCAL_DB === 'off' ? null : process.env.VPIC_LOCAL_DB || VPIC_DB_FILE);
const recallFiles = () => [datasetFile('recalls'), RECALL_LABELS_FILE];
const complaintFiles = () => [datasetFile('complaints')];
const ratingFiles = () => [datasetFile('ratings')];
const fuelFiles = () => [FUELECONOMY_FILE];
const reportFiles = () => [vpicFile(), ...recallFiles(), ...complaintFiles(), ...ratingFiles(), ...fuelFiles(),
  TIRE_PLACARDS_FILE, EPA_TEST_CARS_FILE, THEFT_RATES_FILE, AALA_FILE, DECODE_EVIDENCE_FILE];

// Shared cache instances
export const vinCache = new LRUCache(1000, 60 * 60 * 1000, {files: reportFiles, shortLived: reportHasFallback});     // 1hr for full reports
export const recallCache = new LRUCache(500, 6 * 60 * 60 * 1000, {files: recallFiles, shortLived: v => nhtsaFallback(v) || relatedFromLiveApi(v)}); // 6hr for recalls
export const ratingCache = new LRUCache(500, 24 * 60 * 60 * 1000, {files: ratingFiles, shortLived: nhtsaFallback}); // 24hr for safety ratings
export const fuelCache = new LRUCache(500, 24 * 60 * 60 * 1000, {files: fuelFiles, shortLived: fuelFallback});  // 24hr for fuel economy
export const complaintCache = new LRUCache(200, 6 * 60 * 60 * 1000, {files: complaintFiles, shortLived: nhtsaFallback}); // 6hr for NHTSA complaints (1-2 MB for a common model)
