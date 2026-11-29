// scripts/market-decode.mjs: the price service's listings decoded by VIN descriptor with the local vPIC copy, cached
// per descriptor and vPIC release (run by the market.db build on the storage server). Uses the vPIC test fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { buildFixtureDb } from '../scripts/make-vpic-fixture.mjs';
import { run, descriptorOf, longDescriptorOf, decodeLength, decodeRow } from '../scripts/market-decode.mjs';
import { closeVpicLocal } from '../lib/vpic-local.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/vpic-mini.json', import.meta.url), 'utf8'));
const ACCENT = '3KPC24A67LE094049', ATLAS = '1V2BR2CA3JC513174', UNKNOWN = '1ZZAB1236C1234567';
const dir = mkdtempSync(join(tmpdir(), 'market-decode-test-'));
const VPIC = buildFixtureDb(FIXTURE, join(dir, 'vpic.db'));
test.after(() => { closeVpicLocal(); rmSync(dir, { recursive: true, force: true }); });

function marketDb(file, vins) {
  const db = new Database(file);
  db.exec('CREATE TABLE comps (vin TEXT, vd TEXT)');
  const put = db.prepare('INSERT INTO comps VALUES (?, ?)');
  for (const v of vins) put.run(v, descriptorOf(v));
  db.close();
  return file;
}

test('descriptor: positions 1-8 and 10-11 of a valid VIN (1-8 and 10-14 for a 9 WMI), else none', () => {
  assert.equal(descriptorOf(ACCENT), '3KPC24A6LE');
  assert.equal(descriptorOf('3KPC24A67LE09404'), null);
  assert.equal(descriptorOf('3KPC24A67LE09404O'), null);   // O is not a VIN character
});

test('a run decodes each descriptor once, most listed first, keeps it for the release, and caches failures too', () => {
  const market = marketDb(join(dir, 'm1.db'), [ACCENT, ACCENT.slice(0, 11) + '123456', ATLAS, UNKNOWN, 'NOTAVIN']);
  const cache = join(dir, 'cache.db');
  const first = run({ market, cache, vpic: VPIC });
  assert.deepEqual([first.descriptors, first.decoded, first.failed, first.left], [3, 3, 1, 0]);
  assert.match(first.release, /^\d{4}_\d{2}$/);
  const rows = new Database(cache, { readonly: true }).prepare('SELECT * FROM decodes ORDER BY vd').all();
  const accent = rows.find(r => r.vd === '3KPC24A6LE');
  assert.deepEqual([accent.ok, accent.year, accent.make, accent.model], [1, 2020, 'HYUNDAI', 'Accent']);
  assert.equal(rows.find(r => r.vd === descriptorOf(UNKNOWN)).ok, 0);
  const again = run({ market, cache, vpic: VPIC });
  assert.deepEqual([again.decoded, again.left], [0, 0]);              // nothing new: nothing decoded
  // the same decode as a full-VIN decode of the listing
  assert.deepEqual([decodeRow(ATLAS, VPIC).make, decodeRow(ATLAS, VPIC).model], [rows.find(r => r.vd === descriptorOf(ATLAS)).make, rows.find(r => r.vd === descriptorOf(ATLAS)).model]);
});

test('long descriptors: positions 1-8 and 10-14 for a 9 WMI (the maker code continues there), decoded by 14 characters', () => {
  // 1B9BG32237L511822 and JALEEW166L7301038: dealer listings (a Bloomer trailer; an Isuzu-built Chevrolet 5500XD)
  assert.equal(descriptorOf('1B9BG32237L511822'), '1B9BG3227L511');
  assert.equal(descriptorOf('JALEEW166L7301038'), 'JALEEW16L7');
  assert.equal(longDescriptorOf('JALEEW166L7301038'), 'JALEEW16L7301');
  assert.deepEqual([decodeLength('JALEEW16L7'), decodeLength('JALEEW16L7301'), decodeLength(null)], [11, 14, 11]);
  // a run decodes a long descriptor (the build chose it) by 14 characters and says it reads them
  const file = join(dir, 'm3.db');
  const db = new Database(file);
  db.exec('CREATE TABLE comps (vin TEXT, vd TEXT)');
  db.prepare('INSERT INTO comps VALUES (?, ?)').run(ACCENT, longDescriptorOf(ACCENT));
  db.close();
  const out = run({ market: file, cache: join(dir, 'cache3.db'), vpic: VPIC });
  assert.deepEqual([out.decoded, out.failed, out.long_descriptors], [1, 0, true]);
  const row = new Database(join(dir, 'cache3.db'), { readonly: true }).prepare('SELECT * FROM decodes').get();
  assert.deepEqual([row.vd, row.ok, row.make, row.model], ['3KPC24A6LE094', 1, 'HYUNDAI', 'Accent']);
});

test('a time limit stops the run between batches and says how many are left', () => {
  const market = marketDb(join(dir, 'm2.db'), [ACCENT, ATLAS]);
  let t = 0;
  const out = run({ market, cache: join(dir, 'cache2.db'), vpic: VPIC, maxSeconds: 0, now: () => (t += 1000) });
  assert.deepEqual([out.decoded, out.left], [0, 2]);
});
