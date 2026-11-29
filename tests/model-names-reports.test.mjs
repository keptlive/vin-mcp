// lib/reports.mjs with resolved NHTSA names (lib/model-names.mjs): exact names merged and disclosed, the general name
// counted with them (one per campaign or complaint, split in count_by_name), "one of these" answers with an unknown
// (null) count, sibling versions kept apart as related, the rated version that fits the VIN. Live answers are stubbed;
// no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { modelYearRecalls, modelYearComplaints, chooseRatingVariant } from '../lib/reports.mjs';
import { recallCache, complaintCache } from '../lib/cache.mjs';
import { vinNameFacts } from '../lib/model-names.mjs';

const CAMPAIGNS = {
  'SILVERADO 1500': [['20V001000', '01/02/2020'], ['20V002000', '03/04/2020']],
  SILVERADO: [['20V003000', '05/06/2020'], ['20V001000', '01/02/2020']],   // 20V001000 is filed under both names
  'SILVERADO 2500': [['20V004000', '07/08/2020']],
  'F-150 REGULAR CAB': [['15V100000', '01/02/2015']],
  'F-150 SUPERCAB': [['15V100000', '01/02/2015'], ['15V200000', '02/02/2015']],
  PROMASTER: [['25V500000', '01/02/2025']],
  'EQUINOX EV': [['24V900000', '01/02/2024']],
  EQUINOX: [['24V901000', '02/02/2024'], ['24V900000', '01/02/2024']],   // 24V900000 is filed under both names
};
const COMPLAINTS = { 'WRANGLER 4XE': 2, WRANGLER: 40, 'SUBURBAN 1500': 3, SUBURBAN: 5, 'EQUINOX EV': 4, EQUINOX: 30 };

function stub() {
  const original = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async url => {
    const u = new URL(String(url));
    asked.push(u.pathname + ' ' + (u.searchParams.get('model') || ''));
    const model = (u.searchParams.get('model') || '').toUpperCase();
    if (u.pathname.endsWith('/products/vehicle/models')) {
      return Response.json({ results: ['SILVERADO', 'SILVERADO 1500', 'SILVERADO 2500', 'F-150 REGULAR CAB', 'F-150 SUPERCAB', 'PROMASTER', 'EQUINOX', 'EQUINOX EV'].map(model => ({ model })) });
    }
    if (u.pathname.endsWith('/recallsByVehicle') && model === 'BROKEN') return new Response('down', { status: 503 });
    if (u.pathname.endsWith('/recallsByVehicle')) {
      const rows = (CAMPAIGNS[model] || []).map(([n, d]) => ({ NHTSACampaignNumber: n, Component: 'X', ReportReceivedDate: d, Summary: 's', Make: 'M', Model: model }));
      return Response.json({ Count: rows.length, results: rows });
    }
    if (u.pathname.endsWith('/complaintsByVehicle') && model === 'BROKEN') return new Response('down', { status: 503 });
    if (u.pathname.endsWith('/complaintsByVehicle')) {
      const rows = Array.from({ length: COMPLAINTS[model] || 0 }, (_, i) => ({ odiNumber: `${model}-${i}`, components: 'ENGINE', summary: 's', dateComplaintFiled: '01/02/2024', crash: false, fire: false, numberOfInjuries: 0, numberOfDeaths: 0 }));
      return Response.json({ count: rows.length, results: rows });
    }
    return Response.json({ results: [] });
  };
  return { asked, restore: () => { globalThis.fetch = original; recallCache.clear(); complaintCache.clear(); } };
}

const exact = (names, extra = {}) => ({ match: 'exact', names, general: [], rule: 'model_series', rules: ['model_series'], basis: ['1500 (the VIN\'s series)'], unknown: [],
  note: `Filed as ${names.join(' and ')} by NHTSA's recall data: 1500 (the VIN's series).`, decoded_model: 'Silverado', ...extra });

test('recalls under the resolved name and its general name: one count, split in one line; siblings stay related', async () => {
  const s = stub();
  try {
    const r = await modelYearRecalls('CHEVROLET', 'Silverado', 2020, exact(['SILVERADO 1500'], { general: ['SILVERADO'] }));
    assert.equal(r.count, 3);                                        // 2 under SILVERADO 1500 + 1 more under SILVERADO (20V001000 once)
    assert.deepEqual(r.recalls.map(c => [c.campaign_number, c.nhtsa_model, c.name_class]),
      [['20V003000', 'SILVERADO', 'general'], ['20V002000', 'SILVERADO 1500', 'specific'], ['20V001000', 'SILVERADO 1500', 'specific']]);
    assert.deepEqual(r.count_by_name, { specific: { names: ['SILVERADO 1500'], count: 2 }, general: { names: ['SILVERADO'], count: 1 } });
    assert.deepEqual([r.name_resolution.match, r.name_resolution.source_names, r.name_resolution.decoded_model], ['exact', ['SILVERADO 1500'], 'Silverado']);
    assert.match(r.count_note, /^Filed as SILVERADO 1500 by NHTSA's recall data/);
    assert.match(r.count_note, /3 campaigns: 2 filed under SILVERADO 1500, 1 under SILVERADO \(all versions\)\./);
    const related = r.related_models.models.map(m => [m.nhtsa_model, m.match]);
    assert.deepEqual(related, [['SILVERADO 2500', 'longer_name']]);   // a sibling version: may or may not apply, not counted
    assert.ok(!s.asked.includes('/recalls/recallsByVehicle Silverado'), 'the decoded name is not looked up when a resolved name stands for it');
  } finally { s.restore(); }
});

test('the only name NHTSA uses (PROMASTER for a Promaster 2500) is counted as the general name; a failed general lookup is not zero', async () => {
  const s = stub();
  try {
    const names = { match: 'none', names: [], general: ['PROMASTER'], general_only: true, rule: 'shorter_name', rules: [], basis: [], unknown: [],
      note: 'NHTSA\'s recall data has never used the name Promaster 2500 for this make: it files the model under PROMASTER, with its other versions.', decoded_model: 'Promaster 2500' };
    const r = await modelYearRecalls('RAM', 'Promaster 2500', 2025, names);
    assert.equal(r.count, 1);
    assert.deepEqual(r.count_by_name, { specific: { names: ['Promaster 2500'], count: 0 }, general: { names: ['PROMASTER'], count: 1 } });
    assert.deepEqual([r.name_resolution.match, r.name_resolution.general_names], ['general_only', ['PROMASTER']]);
    assert.match(r.count_note, /1 campaign, all filed under PROMASTER \(all versions\)\./);
    assert.ok(!r.related_models.models.some(m => m.nhtsa_model === 'PROMASTER'), 'the general name is not also related');
    const broken = await modelYearRecalls('CHEVROLET', 'Silverado', 2020, exact(['SILVERADO 1500'], { general: ['BROKEN'] }));
    assert.deepEqual([broken.count, broken.count_by_name.general], [2, { names: ['BROKEN'], count: null }]);
    assert.match(broken.count_note, /2 campaigns filed under SILVERADO 1500; those under BROKEN \(all versions\) could not be checked, so the count may be incomplete\./);
    assert.equal(broken.incomplete, true);                                                   // never shown as a plain (or green) count
  } finally { s.restore(); }
});

test('"one of these": the count is unknown (null), never zero, with each possible name\'s campaigns', async () => {
  const s = stub();
  try {
    const names = { match: 'candidates', names: ['F-150 REGULAR CAB', 'F-150 SUPERCAB'], general: [], rule: 'one_of', rules: [], basis: [], unknown: ['cab'],
      note: 'The VIN decode does not give the cab: NHTSA\'s recall data files this vehicle as one of F-150 REGULAR CAB, F-150 SUPERCAB.', decoded_model: 'F-150' };
    const r = await modelYearRecalls('FORD', 'F-150', 2015, names);
    assert.equal(r.count, null);
    assert.equal(r.exact_count, 0);
    assert.deepEqual(r.candidates.map(c => [c.nhtsa_model, c.count]), [['F-150 REGULAR CAB', 1], ['F-150 SUPERCAB', 2]]);
    assert.equal(r.name_resolution.match, 'one_of');
    assert.match(r.count_note, /does not give the cab.*Campaigns: F-150 REGULAR CAB 1, F-150 SUPERCAB 2\. Not VIN repair status\./);
    assert.ok(!r.related_models.models.some(m => /F-150 (REGULAR CAB|SUPERCAB)/.test(m.nhtsa_model)), 'candidates are not related names');
  } finally { s.restore(); }
});

test('without a resolution the old lookup is unchanged: the decoded name, no name_resolution', async () => {
  const s = stub();
  try {
    const r = await modelYearRecalls('CHEVROLET', 'Silverado', 2020, null);
    assert.equal(r.count, 2);
    assert.equal(r.name_resolution, undefined);
    assert.equal(r.count_by_name, undefined);
    assert.ok(r.related_models.models.some(m => m.nhtsa_model === 'SILVERADO 1500' && m.match === 'longer_name'));
  } finally { s.restore(); }
});

test('complaints: the resolved name and the general name count together, one per complaint, split in count_by_name', async () => {
  const s = stub();
  try {
    const names = { match: 'exact', names: ['WRANGLER 4XE'], general: ['WRANGLER'], rule: 'model_powertrain', rules: ['model_powertrain'], basis: ['4XE (the VIN\'s powertrain)'], unknown: [],
      note: 'Filed as WRANGLER 4XE by NHTSA\'s complaint data: 4XE (the VIN\'s powertrain).', decoded_model: 'Wrangler' };
    const c = await modelYearComplaints('JEEP', 'Wrangler', 2021, names);
    assert.equal(c.count, 42);
    assert.equal(c.complaints.length, 42);
    assert.equal(c.name_resolution.source_names[0], 'WRANGLER 4XE');
    assert.deepEqual(c.count_by_name, { specific: { names: ['WRANGLER 4XE'], count: 2 }, general: { names: ['WRANGLER'], count: 40 } });
    assert.equal(c.count_note, '42 complaints: 2 filed under WRANGLER 4XE, 40 under WRANGLER (all versions).');
    assert.deepEqual([c.complaints.filter(x => x.name_class === 'general').length, c.summary.crashes], [40, 0]);
    assert.equal(c.related_names, undefined);
  } finally { s.restore(); }
});

test('rated versions that differ only by NHTSA\'s release words are "one of these", never exact (2024 Carnival, 2026 Encore GX)', () => {
  const v = (id, description, overall) => ({ vehicle_id: id, description, overall, frontal_driver: overall });
  // KNDNE5H32R6420646 and KNDNC5H36R6316604 (dealer listings) as decoded: 2024 Kia Carnival, Minivan, 4x2
  const carnival = { vehicle: { year: 2024, make: 'KIA', model: 'Carnival', trim: 'SX, SX Prestige', body_class: 'Minivan', vehicle_type: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' },
    engine: { fuel_type: 'Gasoline' }, transmission: { drive_type: '4x2' }, dimensions: {}, raw: { Trim: 'SX, SX Prestige' } };
  const kr = { rated: true, make: 'KIA', model: 'CARNIVAL', overall: null, variants: [v(1, '2024 Kia Carnival PV FWD', null), v(2, '2024 Kia Carnival PV Later Release FWD', 5)] };
  const k = chooseRatingVariant(kr, vinNameFacts(carnival), { names: ['CARNIVAL'], make: 'KIA' });
  assert.deepEqual([k.variant_match.match, k.variant_match.fitting, k.variant_match.unknown], ['one_of', [1, 2], ['release']]);
  assert.match(k.variant_match.note, /this is one of 2 rated versions \(2024 Kia Carnival PV FWD; 2024 Kia Carnival PV Later Release FWD\)\./);
  // KL4AMDSL2TB311732 (a dealer listing) as decoded: 2026 Buick Encore GX, SUV, FWD; the AWD versions do not fit
  const encore = { vehicle: { year: 2026, make: 'BUICK', model: 'Encore GX', trim: 'Sport Touring', body_class: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)',
    vehicle_type: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }, engine: { fuel_type: 'Gasoline' }, transmission: { drive_type: 'FWD/Front-Wheel Drive' }, dimensions: {}, raw: { Trim: 'Sport Touring' } };
  const er = { rated: true, make: 'BUICK', model: 'ENCORE GX', overall: null, variants: [v(11, '2026 BUICK ENCORE GX SUV N/A FWD', null), v(12, '2026 BUICK ENCORE GX SUV N/A FWD EARLY RELEASE', 5),
    v(13, '2026 BUICK ENCORE GX SUV N/A AWD', null), v(14, '2026 BUICK ENCORE GX SUV N/A AWD EARLY RELEASE', 5)] };
  const e = chooseRatingVariant(er, vinNameFacts(encore), { names: ['ENCORE GX'], make: 'BUICK' });
  assert.deepEqual([e.variant_match.match, e.variant_match.fitting, e.variant_match.unknown, e.variants.slice(0, 2).map(x => x.vehicle_id)], ['one_of', [11, 12], ['release'], [11, 12]]);
  assert.match(e.variant_match.note, /^The VIN decode does not give .+: this is one of 2 rated versions \(2026 BUICK ENCORE GX SUV N\/A FWD; 2026 BUICK ENCORE GX SUV N\/A FWD EARLY RELEASE\)\.$/);
  // a release version alone: the only one that fits, which may or may not be this vehicle's (as before)
  const one = chooseRatingVariant({ ...er, variants: [er.variants[1], er.variants[3]] }, vinNameFacts(encore), { names: ['ENCORE GX'], make: 'BUICK' });
  assert.deepEqual([one.variant_match.match, one.variant_match.fitting, one.overall], ['one_of', [12], 5]);
  assert.match(one.variant_match.note, /NHTSA's only rated version that fits is 2026 BUICK ENCORE GX SUV N\/A FWD EARLY RELEASE, which may or may not be this vehicle's\.$/);
});

test('the rated version that fits the VIN leads; unknown details say "one of"; none fitting says so', () => {
  const v = (id, description, overall) => ({ vehicle_id: id, description, overall, frontal_driver: overall });
  const ratings = { rated: true, overall: 4, variants: [v(1, '2020 Chevrolet Silverado 1500 PU/RC 2WD', 4), v(2, '2020 Chevrolet Silverado 1500 PU/CC 4WD', 5)] };
  const d = cab => ({ vehicle: { year: 2020, make: 'CHEVROLET', model: 'Silverado', body_class: 'Pickup', vehicle_type: 'TRUCK' }, engine: { fuel_type: 'Gasoline' },
    transmission: { drive_type: '4WD/4-Wheel Drive/4x4' }, dimensions: {}, raw: { Series: '1500', BodyCabType: cab } });
  const crew = chooseRatingVariant(ratings, vinNameFacts(d('Crew/Super Crew/Crew Max')));
  assert.deepEqual([crew.overall, crew.variants[0].vehicle_id, crew.variant_match.match], [5, 2, 'exact']);
  assert.equal(crew.variant_match.note, undefined);
  // the drive filled in by the decode checks (NHTSA's decode gives none): the version is chosen by it, and the note says
  // whose drive it is, never the VIN's own
  const official = { ...d('Crew/Super Crew/Crew Max'), transmission: { drive_type: null } };
  const filled = chooseRatingVariant(ratings, vinNameFacts(d('Crew/Super Crew/Crew Max'), official));
  assert.deepEqual([filled.variants[0].vehicle_id, filled.variant_match.match], [2, 'exact']);
  assert.match(filled.variant_match.note, /^Its drive is the drive mcp\.vin's decode checks give .*, not from this VIN\.$/);
  const both = { rated: true, overall: 5, variants: [v(1, '2020 Chevrolet Silverado 1500 PU/CC 4WD', 5), v(2, '2020 Chevrolet Silverado 1500 PU/RC 4WD', 4)] };
  const nocab = chooseRatingVariant(both, vinNameFacts(d(undefined)));
  assert.equal(nocab.variant_match.match, 'one_of');
  assert.match(nocab.variant_match.note, /does not give the cab: this is one of 2 rated versions/);
  const twoWd = { rated: true, overall: 4, variants: [v(1, '2020 Chevrolet Silverado 1500 PU/RC 2WD', 4)] };
  const none = chooseRatingVariant(twoWd, vinNameFacts(d('Crew/Super Crew/Crew Max')));
  assert.equal(none.variant_match.match, 'none_fit');
  assert.match(none.variant_match.note, /None of NHTSA's 1 rated version matches/);
});

test('complaints under two names of the same vehicle are one list, counted once each', async () => {
  const s = stub();
  try {
    const names = { match: 'exact', names: ['SUBURBAN 1500', 'SUBURBAN'], general: [], rule: 'model_series', rules: ['model_series', 'only_weight_series'], basis: [], unknown: [],
      note: 'Filed as SUBURBAN 1500 and SUBURBAN by NHTSA\'s complaint data.', decoded_model: 'Suburban' };
    const c = await modelYearComplaints('CHEVROLET', 'Suburban', 2023, names);
    assert.equal(c.count, 8);
    assert.equal(c.complaints.length, 8);
    assert.deepEqual([...new Set(c.complaints.map(x => x.nhtsa_model))].sort(), ['SUBURBAN', 'SUBURBAN 1500']);
    assert.equal(c.related_names, undefined);
  } finally { s.restore(); }
});

test('a battery-electric vehicle\'s plain nameplate (EQUINOX for an EQUINOX EV) is related, not counted', async () => {
  const s = stub();
  try {
    const names = { match: 'exact', names: ['EQUINOX EV'], general: [], siblings: ['EQUINOX'], rule: 'model_powertrain', rules: ['model_powertrain'], basis: ['EV (the VIN\'s powertrain)'], unknown: [],
      note: 'Filed as EQUINOX EV by NHTSA\'s recall data: EV (the VIN\'s powertrain).', decoded_model: 'Equinox' };
    const r = await modelYearRecalls('CHEVROLET', 'Equinox', 2024, names);
    assert.equal(r.count, 1);
    assert.equal(r.count_by_name, undefined);
    assert.deepEqual(r.related_models.models.map(m => [m.nhtsa_model, m.match, m.count]), [['EQUINOX', 'plain_name', 1]]);   // 24V900000 counted once, as EQUINOX EV
    assert.match(r.count_note, /NHTSA files 1 more campaign for this make and year under related model names.*may or may not apply/);
    const c = await modelYearComplaints('CHEVROLET', 'Equinox', 2024, { ...names, note: 'Filed as EQUINOX EV by NHTSA\'s complaint data.' });
    assert.deepEqual([c.count, c.complaints.length, c.count_by_name], [4, 4, undefined]);
    assert.deepEqual(c.related_models, { available: true, count: 30, models: [{ nhtsa_model: 'EQUINOX', match: 'plain_name', count: 30 }] });
    assert.match(c.count_note, /30 more complaints for this make and year under EQUINOX, the plain model name shared with other versions \(related_models\)\. They may or may not apply/);
  } finally { s.restore(); }
});

test('"one of these" with a possible name that could not be checked: unknown and incomplete, never the decoded name\'s zero', async () => {
  const s = stub();
  try {
    // 3N1CP5BV0SL499583-like: NHTSA never used the decoded name; the shorter name is one possibility (shorter_name candidates)
    const names = { match: 'candidates', names: ['BROKEN'], general: [], rule: 'shorter_name', rules: [], basis: [], unknown: ['name'],
      note: "NHTSA's recall data has never used the name Kicks Play for this make. It may file this vehicle under BROKEN, a name other vehicles share (PLAY is not a version the VIN decode states), so those are not counted.", decoded_model: 'Kicks Play' };
    const r = await modelYearRecalls('NISSAN', 'Kicks Play', 2025, names);
    assert.deepEqual([r.count, r.exact_count, r.incomplete, r.candidates], [null, 0, true, undefined]);
    assert.match(r.count_note, /could not be checked, so the count is unknown\./);
    const c = await modelYearComplaints('NISSAN', 'Kicks Play', 2025, { ...names, note: names.note.replace('recall', 'complaint') });
    assert.deepEqual([c.count, c.exact_count, c.incomplete], [null, 0, true]);
    assert.match(c.count_note, /The complaints under BROKEN could not be checked, so the count is unknown\./);
  } finally { s.restore(); }
});

test('a general complaint lookup that fails is incomplete, with the split saying so; every complaint carries name_class', async () => {
  const s = stub();
  try {
    const names = { match: 'exact', names: ['SUBURBAN 1500'], general: ['BROKEN'], rule: 'model_series', rules: ['model_series'], basis: ['1500 (the VIN\'s series)'], unknown: [],
      note: 'Filed as SUBURBAN 1500 by NHTSA\'s complaint data: 1500 (the VIN\'s series).', decoded_model: 'Suburban' };
    const c = await modelYearComplaints('CHEVROLET', 'Suburban', 2020, names);
    assert.deepEqual([c.count, c.incomplete, c.count_by_name.general], [3, true, { names: ['BROKEN'], count: null }]);
    assert.match(c.count_note, /3 complaints filed under SUBURBAN 1500; those under BROKEN \(all versions\) could not be checked, so the count may be incomplete\./);
    assert.ok(c.complaints.every(x => x.name_class === 'specific'));
    const plain = await modelYearComplaints('JEEP', 'Wrangler', 2021);
    assert.ok(plain.complaints.length === 40 && plain.complaints.every(x => x.name_class === 'specific'), 'name_class is set without a resolution too');
  } finally { s.restore(); }
});
