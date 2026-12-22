// NHTSA's PostgreSQL spvindecode reads the VinDescriptor model-year table from release 2026_12 on; through 2026_11 it
// computed the descriptor before it had the VIN and never matched a row. Our 'pg' semantics follow the release's text.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {closeVpicLocal, decodeLocal, vinDescriptor} from '../lib/vpic-local.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/vpic-mini.json', import.meta.url), 'utf8'));
const FP_2026_12 = 'b59225f6418b09b1ebf3f67d51f3bf75e4423f4eaa3acd5bfcc50858f85a4cf0';
const VIN = '3KPC24A67LE094049'; // 2020 by position 10
const dir = mkdtempSync(path.join(tmpdir(), 'vpic-descriptor-'));
test.after(() => { closeVpicLocal(); rmSync(dir, {recursive: true, force: true}); });

function build(name, spvindecode) {
  const file = path.join(dir, name), db = new Database(file);
  db.exec('BEGIN');
  for (const sql of fixture.schema) db.exec(sql);
  for (const [t, tab] of Object.entries(fixture.tables)) {
    const put = db.prepare(`INSERT INTO ${t} (${tab.columns.join(',')}) VALUES (${tab.columns.map(() => '?').join(',')})`);
    for (const row of tab.rows) put.run(row);
  }
  db.prepare('INSERT INTO vin_descriptor (descriptor, model_year) VALUES (?, ?)').run(vinDescriptor(VIN), 2019);
  if (spvindecode) {
    const fp = JSON.parse(db.prepare("SELECT value FROM meta WHERE key = 'algorithm_fingerprints'").pluck().get());
    db.prepare("UPDATE meta SET value = ? WHERE key = 'algorithm_fingerprints'").run(JSON.stringify({...fp, spvindecode}));
  }
  db.exec('COMMIT');
  db.close();
  return file;
}
const pass = (file, semantics) => { const d = decodeLocal(VIN, {file, semantics, now: new Date(fixture.now)}); return [d.pass, d.model_year]; };

test('the descriptor table sets the model year in pg semantics from the 2026_12 procedure on, and always for the site', () => {
  const nov = build('nov.db'), dec = build('dec.db', FP_2026_12);
  assert.deepEqual(pass(nov, 'pg'), [3, 2020]);
  assert.deepEqual(pass(dec, 'pg'), [1, 2019]);
  assert.deepEqual(pass(nov, 'mssql'), [1, 2019]);
  assert.deepEqual(pass(dec, 'mssql'), [1, 2019]);
});
