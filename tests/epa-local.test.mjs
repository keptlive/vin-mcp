// The research lookups (catalog, EPA record, emissions) answer from mcp.vin's copy of EPA's files, in the web service's
// shape, and ask FuelEconomy.gov only when the copy cannot answer (lib/epa-local.mjs, lib/research.mjs).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { catalog, epaRecord, emissions } from '../lib/research.mjs';
import { optionText, serviceDate, epaFallbackReason, localMenu, epaLocalInfo, EPA_LIVE_ONLY_FIELDS } from '../lib/epa-local.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'vin-epa-local-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const file = join(dir, 'fueleconomy.db');
const NOW = new Date('2026-11-28T12:00:00Z');   // eight days after the fixture's file date
const LM = 'Fri, 20 Nov 2026 14:30:38 GMT';

// The fixture is built by the real importer from two zipped CSVs.
const fixture = join(dir, 'build.py');
writeFileSync(fixture, `
import csv, importlib.util, io, pathlib, sys, zipfile
root, d, lm = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3]
spec = importlib.util.spec_from_file_location('i', root / 'scripts/import-fueleconomy.py'); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
def zipped(path, member, rows):
    header = list(rows[0])
    buf = io.StringIO(); w = csv.DictWriter(buf, fieldnames=header); w.writeheader(); [w.writerow(r) for r in rows]
    with zipfile.ZipFile(path, 'w') as z: z.writestr(member, buf.getvalue())
base = dict.fromkeys(['id', 'year'] + m.TEXT + m.NUMBER, '')
def car(**kw): return {**base, **kw}
zipped(d / 'vehicles.csv.zip', 'vehicles.csv', [
    car(id='39691', year='2018', make='Nissan', model='Rogue AWD', trany='Automatic (variable gear ratios)', cylinders='4', displ='2.5', drive='All-Wheel Drive',
        fuelType='Regular', city08='25', highway08='32', comb08='27', createdOn='Fri Nov 03 00:00:00 EDT 2017', modifiedOn='Tue Mar 05 00:00:00 EST 2019'),
    car(id='39690', year='2018', make='Nissan', model='Rogue FWD', trany='Automatic (variable gear ratios)', cylinders='4', displ='2.5', fuelType='Regular', comb08='29'),
    car(id='38001', year='2018', make='BMW', model='328d xDrive', trany='Automatic (S8)', cylinders='4', displ='2', atvType='Diesel', fuelType='Diesel', tCharger='T', comb08='34'),
    car(id='38002', year='2018', make='BMW', model='328d xDrive', trany='Manual 6-spd', cylinders='4', displ='2', atvType='Diesel', fuelType='Diesel', tCharger='T', comb08='33'),
    car(id='38003', year='2018', make='Aston Martin', model='Vantage', trany='Automatic (S8)', cylinders='8', displ='4', tCharger='T', comb08='18'),
])
zipped(d / 'emissions.csv.zip', 'emissions.csv', [
    {'efid': 'JNSXV02.5G2A', 'id': '39691', 'salesArea': '7', 'score': '5', 'scoreAlt': '-1', 'smartwayScore': '-1', 'standard': 'T3B70', 'stdText': 'Tier 3 Bin 70'},
    {'efid': 'JNSXV02.5G2A', 'id': '39691', 'salesArea': '3', 'score': '5', 'scoreAlt': '-1', 'smartwayScore': '-1', 'standard': 'L3ULEV70', 'stdText': 'LEV III'},
    {'efid': 'JBMXV02.0D1A', 'id': '38001', 'salesArea': '7', 'score': '6', 'scoreAlt': '-1', 'smartwayScore': '-1', 'standard': 'T3B30', 'stdText': 'Tier 3 Bin 30'},
])
sys.exit(m.main(['--vehicles', str(d / 'vehicles.csv.zip'), '--emissions', str(d / 'emissions.csv.zip'), '--out', str(d / 'fueleconomy.db'), '--last-modified', lm]))
`);
const built = spawnSync('python3', ['-I', fixture, ROOT, dir, LM], { encoding: 'utf8', timeout: 60_000 });
if (built.status !== 0) throw Error(built.stderr);

// Any request is recorded; the test decides what the live service answers.
let calls = [];
let answer = () => new Response('', { status: 503 });
const original = globalThis.fetch;
globalThis.fetch = async url => { calls.push(String(url)); return answer(String(url)); };
after(() => { globalThis.fetch = original; });
const noState = join(dir, 'no-state');  // no status.jsonl: the copy counts as confirmed when it was built
const opts = { file, now: NOW, state: noState };

test('option text and dates follow the web service', () => {
  assert.equal(optionText({ trany: 'Automatic (S8)', cylinders: 4, displ: 2, atvType: 'Diesel', tCharger: 'T' }), 'Auto (S8), 4 cyl, 2.0 L, Diesel, Turbo');
  assert.equal(optionText({ trany: 'Manual 6-spd', cylinders: 8, displ: 6.2, sCharger: 'S' }), 'Man 6-spd, 8 cyl, 6.2 L, Sup Charg');
  assert.equal(optionText({ trany: 'Automatic (A1)', cylinders: null, displ: null }), 'Auto (A1)');
  assert.equal(serviceDate('Fri Nov 03 00:00:00 EDT 2017'), '2017-11-03T00:00:00-04:00');
  assert.equal(serviceDate('Tue Mar 05 00:00:00 EST 2019'), '2019-03-05T00:00:00-05:00');
  assert.equal(serviceDate('not a date'), 'not a date');
});

test('menus come from the local copy, newest year first, makes and models in case-insensitive order', async () => {
  calls = [];
  const years = await catalog('year', {}, opts);
  assert.deepEqual(years.data, [{ value: '2018', text: '2018' }]);
  assert.deepEqual([years.data_source.source, years.data_source.fallback_reason, years.data_source.file_date], ['mcp_vin_epa_local', null, '2026-11-20T14:30:38Z']);
  assert.equal(years.source.url, 'https://www.fueleconomy.gov/feg/download.shtml');
  assert.deepEqual((await catalog('make', { year: 2018 }, opts)).data.map(i => i.text), ['Aston Martin', 'BMW', 'Nissan']);
  assert.deepEqual((await catalog('model', { year: 2018, make: 'nissan' }, opts)).data.map(i => i.text), ['Rogue AWD', 'Rogue FWD']);
  const options = await catalog('options', { year: 2018, make: 'BMW', model: '328d xDrive' }, opts);
  assert.deepEqual(options.data, [{ value: '38001', text: 'Auto (S8), 4 cyl, 2.0 L, Diesel, Turbo' }, { value: '38002', text: 'Man 6-spd, 4 cyl, 2.0 L, Diesel, Turbo' }]);
  assert.deepEqual((await catalog('options', { year: 2018, make: 'Nissan', model: 'Rogue AWD' }, opts)).data, [{ value: '39691', text: 'Auto (variable gear ratios), 4 cyl, 2.5 L' }]);
  // a model the copy lacks is the service's "nothing": an empty list, not a live request
  assert.deepEqual((await catalog('options', { year: 2018, make: 'Nissan', model: 'Absent' }, opts)).data, []);
  assert.deepEqual(calls, []);
});

test('a vehicle record and its emissions have every CSV column, ISO dates and each sales-area row', async () => {
  calls = [];
  const r = await epaRecord('39691', opts);
  assert.equal(r.available, true);
  assert.deepEqual([r.data.make, r.data.model, r.data.city08, r.data.highway08, r.data.comb08, r.data.drive], ['Nissan', 'Rogue AWD', '25', '32', '27', 'All-Wheel Drive']);
  assert.deepEqual([r.data.createdOn, r.data.modifiedOn], ['2017-11-03T00:00:00-04:00', '2019-03-05T00:00:00-05:00']);
  assert.equal(r.data.atvType, '');    // an empty cell stays the text the file has, as the service sends it
  assert.deepEqual(r.data.emissionsList.emissionsInfo.map(e => [e.efid, e.id, e.salesArea, e.standard]), [['JNSXV02.5G2A', '39691', '7', 'T3B70'], ['JNSXV02.5G2A', '39691', '3', 'L3ULEV70']]);
  assert.equal(r.reference_url, 'https://www.fueleconomy.gov/feg/Find.do?action=sbs&id=39691');
  // one row: an object, as the service sends it; none: null
  assert.equal((await epaRecord('38001', opts)).data.emissionsList.emissionsInfo.standard, 'T3B30');
  assert.equal((await epaRecord('39690', opts)).data.emissionsList, null);
  // the answer says what it lacks next to the live service's record, and that the fuel costs are EPA's file values
  assert.equal(r.data_source.live_only_fields_absent.length, 19);
  assert.deepEqual(r.data_source.live_only_fields_absent, EPA_LIVE_ONLY_FIELDS);
  assert.ok(EPA_LIVE_ONLY_FIELDS.every(f => !(f in r.data)));
  assert.match(r.data_source.note, /19 fields only the live service sends are absent/);
  assert.match(r.data_source.note, /fuelCost08 and youSaveSpend are EPA's file values .* recomputes with current prices/);
  const e = await emissions('39691', opts);
  assert.deepEqual([e.available, e.data_source.source, e.data.emissionsInfo.length], [true, 'mcp_vin_epa_local', 2]);
  assert.match(e.data_source.note, /in the file's order/);
  assert.equal((await catalog('year', {}, opts)).data_source.note, undefined);
  assert.equal((await emissions('39690', opts)).data, null);
  assert.deepEqual(calls, []);
});

test('the live service answers what the copy lacks, and says why', async () => {
  calls = [];
  answer = url => (url.endsWith('/vehicle/999990') ? Response.json({ id: '999990', year: '2027', make: 'Fixture', model: 'New' }) : new Response('', { status: 503 }));
  const r = await epaRecord('999990', opts);
  assert.equal(r.available, true);
  assert.deepEqual([r.data.model, r.data_source.source, r.data_source.fallback_reason, r.data_source.local_file_date], ['New', 'fueleconomy_gov_api', 'not_in_dataset', '2026-11-20T14:30:38Z']);
  assert.deepEqual(calls, ['https://www.fueleconomy.gov/ws/rest/vehicle/999990']);
  // a model year newer than the file asks the live menu
  calls = [];
  answer = () => Response.json({ menuItem: { text: 'Fixture', value: 'Fixture' } });
  const makes = await catalog('make', { year: 2027 }, opts);
  assert.deepEqual([makes.data, makes.data_source.fallback_reason], [[{ value: 'Fixture', text: 'Fixture' }], 'not_in_dataset']);
  assert.equal(calls.length, 1);
  // no local file at all
  calls = [];
  const none = await emissions('39692', { file: join(dir, 'missing.db'), now: NOW });
  assert.deepEqual([none.data_source.fallback_reason, none.data_source.local_file_date, calls.length], ['dataset_not_installed', null, 1]);
});

test('a copy not confirmed against EPA for 90 days asks the live service first, and is used again when it fails', async () => {
  const later = new Date('2027-03-01T00:00:00Z');
  assert.equal(epaFallbackReason({ available: true, info: { confirmed_at: '2026-11-20T14:30:38Z' } }, later), 'dataset_stale');
  assert.equal(epaFallbackReason({ available: true, info: { confirmed_at: '2027-02-27T08:30:00Z', file_date: '2026-08-01T00:00:00Z' } }, later), null);  // a quiet EPA is no stale copy
  assert.equal(epaFallbackReason({ available: true, info: { confirmed_at: null, file_date: '2026-11-20T14:30:38Z' } }, later), 'dataset_date_unknown');
  // no status line: confirmed when built (the fixture was built just now), so 91 days on it is stale
  const built = epaLocalInfo({ file, state: noState }).built_at;
  assert.equal(epaLocalInfo({ file, state: noState }).confirmed_at, built);
  const stale = new Date(Date.parse(built) + 91 * 86_400_000);
  calls = [];
  answer = () => new Response('', { status: 503 });
  const r = await epaRecord('39690', { file, now: stale, state: noState });
  assert.deepEqual([r.available, r.data.comb08, r.data_source.source, r.data_source.fallback_reason, r.data_source.live_api], [true, '29', 'mcp_vin_epa_local', 'dataset_stale', 'failed']);
  assert.match(r.data_source.note, /^The live FuelEconomy\.gov service was asked .* this is the local copy\. From EPA's files/);
  assert.equal(calls.length, 1);
  // the web server's status line (the build server's daily check) confirmed this very build yesterday: the copy answers
  const state = join(dir, 'state');
  mkdirSync(state, { recursive: true });
  const confirmed = new Date(stale.getTime() - 86_400_000).toISOString();
  writeFileSync(join(state, 'status.jsonl'), JSON.stringify({ dataset: 'vpic', state: 'installed' }) + '\n' +
    JSON.stringify({ dataset: 'fueleconomy', state: 'installed', built_at: built, confirmed_at: confirmed }) + '\n');
  calls = [];
  const ok = await epaRecord('39690', { file, now: stale, state });
  assert.deepEqual([ok.data_source.source, ok.data_source.fallback_reason, ok.data_source.confirmed_at, calls.length], ['mcp_vin_epa_local', null, confirmed, 0]);
  // a status line about another build does not count for this file
  writeFileSync(join(state, 'status.jsonl'), JSON.stringify({ dataset: 'fueleconomy', state: 'installed', built_at: '2026-01-01T00:00:00+00:00', confirmed_at: confirmed }) + '\n');
  assert.equal(epaLocalInfo({ file, state }).confirmed_at, built);
  // a file built by the importer before 2026-11-28 (schema 1, no full records) is not used for these lookups
  const old = join(dir, 'schema1.db'), db = new Database(old);
  db.exec("CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT); INSERT INTO metadata VALUES('source', '{\"model_years\": [1984, 2026]}')");
  db.close();
  assert.deepEqual([localMenu('year', {}, { file: old }).available, localMenu('year', {}, { file: old }).reason], [false, 'dataset_outdated']);
  assert.deepEqual(localMenu('year', {}, { file: join(dir, 'missing.db') }), { available: false, reason: 'dataset_not_installed' });
  assert.deepEqual(localMenu('year', {}, { file: null }), { available: false, reason: 'local_data_off' });
});
