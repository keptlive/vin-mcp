// GET /api/health reads each data file's dates from the file's own metadata (lib/health.mjs).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { fileDates, isoDate } from '../lib/health.mjs';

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
