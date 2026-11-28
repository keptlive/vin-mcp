// Cached answers do not outlive what they say: fallback and failure answers are kept minutes, not hours, and an
// answer built from a data file is dropped once the refresh replaces that file (lib/cache.mjs).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, renameSync, rmSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { LRUCache, FALLBACK_TTL_MS, SETTLE_MS, clearFileStamps, refreshFileStamps, nhtsaFallback, fuelFallback, reportHasFallback, vinCache, recallCache, ratingCache, fuelCache, complaintCache } from '../lib/cache.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'vin-cache-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const HOUR = 3_600_000;
const expiresIn = (cache, key) => cache.map.get(key).expires - Date.now();

test('a fallback or failure answer is kept minutes; a local answer its full time', () => {
  const live = { rated: false, data_source: { source: 'nhtsa_api', fallback_reason: 'dataset_not_installed' } };
  const failedLive = { rated: true, data_source: { source: 'mcp_vin_nhtsa_local', fallback_reason: 'dataset_stale', live_api: 'failed' } };
  const local = { rated: true, data_source: { source: 'mcp_vin_nhtsa_local', fallback_reason: null } };
  const liveFirst = { count: 3, data_source: { source: 'nhtsa_api', fallback_reason: 'live_first' } };
  assert.deepEqual([live, failedLive, local, liveFirst].map(nhtsaFallback), [true, true, false, false]);
  ratingCache.clear();
  ratingCache.set('a', live); ratingCache.set('b', failedLive); ratingCache.set('c', local);
  assert.ok(expiresIn(ratingCache, 'a') <= FALLBACK_TTL_MS && expiresIn(ratingCache, 'b') <= FALLBACK_TTL_MS);
  assert.ok(expiresIn(ratingCache, 'c') > 23 * HOUR);
  assert.ok(FALLBACK_TTL_MS <= 5 * 60_000);
  // fuel: the web service answers only when the local EPA copy cannot
  assert.deepEqual([{ data_source: 'fueleconomy.gov web service' }, { data_source: 'fueleconomy.gov vehicles.csv (file dated x), local index' }].map(fuelFallback), [true, false]);
  // a whole report is as short-lived as its shortest-lived part
  assert.equal(reportHasFallback({ recalls: { data_source: local.data_source }, safety_ratings: live }), true);
  assert.equal(reportHasFallback({ recalls: { data_source: local.data_source, related_models: { label_sources: { products_api: 'partial_list' } } } }), true);
  assert.equal(reportHasFallback({ recalls: { data_source: local.data_source, related_models: { label_sources: { products_api: 'not_asked' } } }, safety_ratings: local, decode_source: { source: 'mcp_vin_vpic_local' } }), false);
  assert.equal(reportHasFallback({ decode_source: { source: 'nhtsa_vpic_api' } }), true);
  for (const c of [vinCache, recallCache, ratingCache, fuelCache, complaintCache]) assert.equal(typeof c.files, 'function');
  ratingCache.clear();
});

test('an entry is dropped once a data file it came from is replaced (rename over, like the refresh)', () => {
  const file = join(dir, 'data.db');
  writeFileSync(file, 'v1');
  const cache = new LRUCache(10, HOUR, { files: () => [file] });
  clearFileStamps();
  cache.set('k', 'answer from v1');
  assert.equal(cache.get('k'), 'answer from v1');
  writeFileSync(join(dir, 'data.db.new'), 'v2-longer');
  renameSync(join(dir, 'data.db.new'), file);
  assert.equal(cache.get('k'), 'answer from v1', 'file identities are re-read at most every 30 s');
  clearFileStamps();
  assert.equal(cache.get('k'), undefined);
  // a file that appears where none was (the first install) counts as replaced too
  const later = join(dir, 'later.db');
  const c2 = new LRUCache(10, HOUR, { files: () => [later] });
  c2.set('k', 'live answer');
  writeFileSync(later, 'installed');
  clearFileStamps();
  assert.equal(c2.get('k'), undefined);
  // prune() drops replaced entries too
  c2.set('k', 'local answer');
  renameSync(later, join(dir, 'gone.db'));
  clearFileStamps();
  c2.prune();
  assert.equal(c2.size, 0);
});

// The 2026-11-28 review: the readers keep a replaced file open up to 60 s, so an answer read from the OLD file could
// be stored after the swap was noticed, carry the NEW file's identity, and be served for its full time (6-24 h).
test('an answer finished just after a replaced file is noticed is not kept: it may come from the old file', async () => {
  const file = join(dir, 'settle.db');
  writeFileSync(file, 'v1');
  const cache = new LRUCache(10, HOUR, { files: () => [file], settleMs: 300 });
  clearFileStamps();
  cache.set('before', 'answer from v1');
  assert.equal(cache.get('before'), 'answer from v1');
  writeFileSync(join(dir, 'settle.db.new'), 'v2-longer');
  renameSync(join(dir, 'settle.db.new'), file);
  refreshFileStamps();  // the next lookup stats again, as it does 30 s later
  cache.set('late', 'read from v1 by a reader that has not reopened the file yet');
  assert.equal(cache.get('late'), undefined);
  assert.equal(cache.get('before'), undefined);
  await new Promise(resolve => setTimeout(resolve, 350));  // the readers have reopened the file by now
  cache.set('after', 'answer from v2');
  assert.equal(cache.get('after'), 'answer from v2');
  // the default outlasts the readers' 60 s reopen plus a report's 30 s wait for complaints
  assert.ok(SETTLE_MS >= 90_000);
  // the first sight of a file is no replacement: answers are cached at once
  const fresh = new LRUCache(10, HOUR, { files: () => [join(dir, 'never-replaced.db')] });
  fresh.set('k', 'v');
  assert.equal(fresh.get('k'), 'v');
});

// The 2026-11-28 audit: reports kept showing safety_ratings from NHTSA's live API with fallback_reason
// dataset_not_installed a day after the ratings file was installed. Same steps through fullReport.
test('a report built before the ratings file was installed is not served after the install', async () => {
  const fixture = join(dir, 'ratings.py');
  writeFileSync(fixture, `
import datetime, importlib.util, json, pathlib, sys
root, d = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
def load(name, file):
    spec = importlib.util.spec_from_file_location(name, root / 'scripts' / file); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m
h = load('h', 'harvest-nhtsa-ratings.py')
st = h.open_state(d / 'crawl.db')
now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
def put(path, rows): st.execute("INSERT INTO responses(path,status,body,fetched_at,tries) VALUES(?, 'ok', ?, ?, 1)", (path, json.dumps({'Count': len(rows), 'Results': rows}), now))
put(h.path_years(), [{'ModelYear': 2024}])
put(h.path_makes(2024), [{'Make': 'HONDA'}])
put(h.path_models(2024, 'HONDA'), [{'Model': 'CR-V'}])
put(h.path_variants(2024, 'HONDA', 'CR-V'), [{'VehicleDescription': '2024 Honda CR-V SUV AWD', 'VehicleId': 19599}])
put(h.path_detail(19599), [{'VehicleDescription': '2024 Honda CR-V SUV AWD', 'OverallRating': '5'}])
st.execute("INSERT INTO runs(run, started_at, finished_at, summary) VALUES('r', ?, ?, '{\\"complete\\": true}')", (now, now))
st.commit()
load('g', 'import-nhtsa-ratings.py').build(d / 'crawl.db', d / 'built-ratings.db')
`);
  const r = spawnSync('python3', ['-I', fixture, ROOT, dir], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const installed = join(dir, 'nhtsa-ratings.db');
  assert.equal(existsSync(installed), false);
  const saved = { ...process.env };
  process.env.NHTSA_LOCAL_DB = 'on';
  process.env.NHTSA_RATINGS_DB = installed;
  process.env.NHTSA_RECALLS_DB = join(dir, 'no-recalls.db');
  process.env.NHTSA_COMPLAINTS_DB = join(dir, 'no-complaints.db');
  const original = globalThis.fetch;
  const vin = '4T1BF1FK0CU123456';
  let ratingCalls = 0;
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('DecodeVinValues')) return Response.json({ Results: [{ VIN: vin, Make: 'HONDA', Model: 'CR-V', ModelYear: '2024' }] });
    if (u.includes('SafetyRatings')) { ratingCalls++; return new Response('', { status: 503 }); }  // NHTSA's API timing out
    if (u.includes('fueleconomy')) return Response.json(null);
    return Response.json({ results: [] });
  };
  const { fullReport } = await import('../lib/reports.mjs');
  const { closeNhtsaLocal } = await import('../lib/nhtsa-local.mjs');
  try {
    [vinCache, recallCache, ratingCache, fuelCache, complaintCache].forEach(c => c.clear());
    clearFileStamps();
    const before = await fullReport(vin);
    assert.equal(before.safety_ratings.data_source.source, 'nhtsa_api');
    assert.equal(before.safety_ratings.data_source.fallback_reason, 'dataset_not_installed');
    assert.equal(before.safety_ratings.rated, false);  // the failed live lookup, shown as "not rated"
    assert.ok(expiresIn(ratingCache, 'HONDA|CR-V|2024') <= FALLBACK_TTL_MS);
    // the hourly install puts the file in place (a rename); within a minute the next report is built from it
    copyFileSync(join(dir, 'built-ratings.db'), join(dir, '.incoming.db'));
    renameSync(join(dir, '.incoming.db'), installed);
    clearFileStamps();
    const callsBefore = ratingCalls;
    const after = await fullReport(vin);
    assert.equal(after.safety_ratings.data_source.source, 'mcp_vin_nhtsa_local');
    assert.equal(after.safety_ratings.rated, true);
    assert.equal(after.safety_ratings.overall, 5);
    assert.equal(ratingCalls, callsBefore, 'the local copy answers without asking NHTSA');
  } finally {
    globalThis.fetch = original;
    closeNhtsaLocal();
    [vinCache, recallCache, ratingCache, fuelCache, complaintCache].forEach(c => c.clear());
    for (const k of ['NHTSA_LOCAL_DB', 'NHTSA_RATINGS_DB', 'NHTSA_RECALLS_DB', 'NHTSA_COMPLAINTS_DB']) {
      if (k in saved) process.env[k] = saved[k]; else delete process.env[k];
    }
  }
});
