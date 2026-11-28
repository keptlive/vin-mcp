// GET /api/health reads each data file's dates from the file's own metadata (lib/health.mjs).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { fileDates, isoDate, health } from '../lib/health.mjs';

const dir = mkdtempSync(join(tmpdir(), 'vin-health-'));
after(() => rmSync(dir, { recursive: true, force: true }));
function make(name, table, rows) {
  const file = join(dir, name), db = new Database(file);
  db.exec(`CREATE TABLE ${table}(key TEXT PRIMARY KEY, value TEXT)`);
  for (const [k, v] of Object.entries(rows)) db.prepare(`INSERT INTO ${table} VALUES(?, ?)`).run(k, typeof v === 'string' ? v : JSON.stringify(v));
  db.close();
  return file;
}

test('dates: HTTP dates and ISO times in UTC; a time without a zone, or a plain date, as the date only', () => {
  assert.equal(isoDate('Fri, 20 Nov 2026 14:30:38 GMT'), '2026-11-20T14:30:38Z');
  assert.equal(isoDate('2026-11-17T08:47:25.076761+00:00'), '2026-11-17T08:47:25Z');
  assert.equal(isoDate('2026-11-12 14:53:50'), '2026-11-12');
  assert.equal(isoDate('2017-06-21'), '2017-06-21');
  assert.equal(isoDate(''), null);
  assert.equal(isoDate('unknown'), 'unknown');
});

test('each importer\'s metadata gives a source date and a built date', () => {
  assert.deepEqual(fileDates(make('vpic.db', 'meta', { release: '2026_11', nhtsa_dump_started: '2026-11-12 14:53:50', built_at: '2026-11-18T04:30:15Z' })),
    { source_date: '2026-11-12', built_at: '2026-11-18T04:30:15Z', release: '2026_11' });
  // refreshed NHTSA files: the publisher's Last-Modified (a row of its own, or in the source block), or the crawl's end
  assert.deepEqual(fileDates(make('communications.db', 'metadata', { sources: [{ downloaded_at: '2026-11-28T12:51:56+00:00' }], indexed_at: '2026-11-28T12:53:57.79+00:00', source_last_modified: 'Sat, 28 Nov 2026 11:11:06 GMT' })),
    { source_date: '2026-11-28T11:11:06Z', built_at: '2026-11-28T12:53:57Z' });
  assert.deepEqual(fileDates(make('ratings.db', 'metadata', { source: { last_crawl_finished_at: '2026-11-27T21:40:00Z', built_at: '2026-11-27T21:50:00Z' } })),
    { source_date: '2026-11-27T21:40:00Z', built_at: '2026-11-27T21:50:00Z' });
  // files built by hand: the newest notice they hold, or no source date at all
  assert.deepEqual(fileDates(make('theft.db', 'metadata', { source: { sources: [{ publication_date: '2014-01-02' }, { publication_date: '2017-06-21' }], indexed_at: '2026-11-17T07:50:56+00:00' } })),
    { source_date: '2017-06-21', built_at: '2026-11-17T07:50:56Z' });
  assert.deepEqual(fileDates(make('evidence.db', 'metadata', { source: { generated_at: '2026-11-17T16:10:37+00:00' } })), { source_date: null, built_at: '2026-11-17T16:10:37Z' });
  assert.deepEqual(fileDates(make('placards.db', 'metadata', { source: { sources: { nhtsa_crash_test: 10 }, dataset_generated_at: '2026-11-17T16:13:45+00:00', indexed_at: '2026-11-17T16:13:50+00:00' } })),
    { source_date: null, built_at: '2026-11-17T16:13:50Z' });
});

// The 2026-11-28 review: health said "ok" while a refreshed file was past the freshness check's own rule.
test('status is "stale" when a file the refresh installed is past the check\'s rule; hand-built files never count', () => {
  const state = join(dir, 'state');
  mkdirSync(state, { recursive: true });
  const line = (dataset, st, staleAfter, extra = {}) => JSON.stringify({ dataset, state: st, confirmed_at: '2026-11-27T12:00:00Z', ...(staleAfter ? { stale_after: staleAfter } : {}), ...extra });
  const write = lines => writeFileSync(join(state, 'status.jsonl'), lines.join('\n') + '\n');
  const now = new Date('2026-11-29T13:00:00Z');
  write([line('nhtsa-recalls', 'installed', '2026-11-29T12:00:00Z'), line('vpic', 'installed', '2026-12-30T00:00:00Z'),
    line('fueleconomy', 'installed', '2026-11-29T12:00:00Z'), line('nhtsa-ratings', 'installed', null)]);
  let h = health(now, { state });
  assert.deepEqual([h.status, h.stale], ['stale', ['recalls', 'fueleconomy']]);
  assert.deepEqual([h.data.recalls.confirmed_at, h.data.recalls.stale_after, h.data.vpic.stale_after], ['2026-11-27T12:00:00Z', '2026-11-29T12:00:00Z', '2026-12-30T00:00:00Z']);
  assert.equal(h.data.ratings.stale_after, undefined);  // a line from before stale_after existed: not judged
  // the same moment an hour earlier: within the rule
  h = health(new Date('2026-11-29T11:59:00Z'), { state });
  assert.deepEqual([h.status, h.stale], ['ok', undefined]);
  // copies put there by hand (a refreshed dataset not yet installed by the refresh, an older EPA file) and the
  // datasets built by hand never make it stale
  write([line('nhtsa-recalls', 'manual', '2026-11-01T00:00:00Z'), line('fueleconomy', 'older_format', null), line('tire-placards', 'installed', '2026-11-01T00:00:00Z')]);
  h = health(now, { state });
  assert.deepEqual([h.status, h.stale], ['ok', undefined]);
  assert.equal(h.data.tire_placards.refresh, 'by hand');
  // no status file (development, a server without the refresh): ok
  assert.equal(health(now, { state: join(dir, 'no-state') }).status, 'ok');
});
