// lib/model-names.mjs: which of a source's model names a decoded VIN pins down. One test per rule. The four VINs from
// the defect report (2026-11-28) are fixtures as decoded fields, never live calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { vinNameFacts, resolveNames, readLabel, readVariant, aliasesFor, modelNameAliases, nameTokens, familyGeneral, shorterNames, longerVpicModels } from '../lib/model-names.mjs';

/** A parsed decode as lib/vpic-parse.mjs gives it, from the vPIC fields a test names. */
function decode({ year, make, model, trim = null, body = null, doors = null, vtype = null, fuel = 'Gasoline', ev = null, drive = null, gvwr = null, ...raw }) {
  return {
    vehicle: { year, make, model, trim, body_class: body, doors, vehicle_type: vtype },
    engine: { fuel_type: fuel, ev_type: ev },
    transmission: { drive_type: drive },
    dimensions: { gvwr },
    raw: { DriveType: drive, GVWR: gvwr, ...raw },
  };
}
const facts = d => vinNameFacts(decode(d));

// 1GCUYAEF2LZ114448 (a dealer listing), as decoded: 2020 Chevrolet Silverado, Series 1500, crew cab 4WD, Work Truck.
const SILVERADO_1500 = { year: 2020, make: 'CHEVROLET', model: 'Silverado', trim: 'Work Truck', body: 'Pickup', vtype: 'TRUCK', Series: '1500',
  BodyCabType: 'Crew/Super Crew/Crew Max', drive: '4WD/4-Wheel Drive/4x4', gvwr: 'Class 2F: 7,001 - 8,000 lb (3,175 - 3,629 kg)' };
// 1FTEX1EP4FFD06976 (mcp.vin's examples page), as decoded: 2015 Ford F-150 SuperCab 4x4.
const F150_2015 = { year: 2015, make: 'FORD', model: 'F-150', body: 'Pickup', vtype: 'TRUCK', BodyCabType: 'Extra/Super/Quad/Double/King/Extended',
  drive: '4WD/4-Wheel Drive/4x4', gvwr: 'Class 2E: 6,001 - 7,000 lb (2,722 - 3,175 kg)' };
// WZ1DB0G01TW072071 (a dealer listing, "GR Supra 3.0"), as decoded: 2026 Toyota Supra (EPA and dealers: GR Supra).
const SUPRA_2026 = { year: 2026, make: 'TOYOTA', model: 'Supra', trim: 'Supra 3.0', body: 'Coupe', vtype: 'PASSENGER CAR', drive: 'RWD/Rear-Wheel Drive',
  BodyCabType: 'Not Applicable', gvwr: 'Class 1C: 4,001 - 5,000 lb (1,814 - 2,268 kg)' };
// WVW3E7CD0TW243024 (a dealer listing), as decoded: 2026 Volkswagen Golf GTI SE (EPA: GTI).
const GTI_2026 = { year: 2026, make: 'VOLKSWAGEN', model: 'Golf GTI', trim: 'SE', Trim2: 'w/ Leather Seats Pkg', body: 'Hatchback/Liftback/Notchback', vtype: 'PASSENGER CAR',
  BodyCabType: 'Not Applicable', gvwr: 'Class 1C: 4,001 - 5,000 lb (1,814 - 2,268 kg)' };

test('model + series: the 2020 Silverado with Series 1500 is NHTSA\'s SILVERADO 1500; 2500 is another vehicle; plain SILVERADO is general', () => {
  const r = resolveNames(facts(SILVERADO_1500), ['SILVERADO', 'SILVERADO 1500', 'SILVERADO 2500', 'SILVERADO 3500', 'SILVERADO EV'], { source: "NHTSA's recall data" });
  assert.deepEqual([r.match, r.names, r.general, r.rule], ['exact', ['SILVERADO 1500'], ['SILVERADO'], 'model_series']);
  assert.match(r.note, /^Filed as SILVERADO 1500 by NHTSA's recall data: 1500 \(the VIN's series\)\.$/);
  assert.equal(readLabel('SILVERADO 2500', facts(SILVERADO_1500)).contradicted, true);
  assert.equal(readLabel('SILVERADO EV', facts(SILVERADO_1500)).contradicted, true);      // gasoline is not electric
});

test('model + cab: the 2015 F-150 SuperCab is rated as F-150 SUPERCAB; without a cab in the decode it is one of three', () => {
  const labels = ['F-150 REGULAR CAB', 'F-150 SUPER CREW', 'F-150 SUPERCAB'];
  const r = resolveNames(facts(F150_2015), labels, { source: "NHTSA's 5-Star Safety Ratings" });
  assert.deepEqual([r.match, r.names, r.rule], ['exact', ['F-150 SUPERCAB'], 'model_cab']);
  const { BodyCabType, ...noCab } = F150_2015;
  const u = resolveNames(facts(noCab), labels, { source: 'NHTSA' });
  assert.deepEqual([u.match, u.names, u.unknown], ['candidates', labels, ['cab']]);
  assert.match(u.note, /does not give the cab: NHTSA files this vehicle as one of F-150 REGULAR CAB, F-150 SUPER CREW, F-150 SUPERCAB\./);
  // Series2 names the cab when BodyCabType is blank; two fields that disagree leave it unknown.
  assert.equal(facts({ ...noCab, Series2: 'SuperCrew' }).cab, 'crew');
  assert.equal(facts({ ...F150_2015, Series2: 'Super Crew' }).cab, null);
});

test('cab, drive and powertrain words in either spelling: F-150 (SUPER CREW) GAS for a gasoline crew cab', () => {
  const f = facts({ year: 2026, make: 'FORD', model: 'F-150', trim: 'XLT', body: 'Pickup', vtype: 'TRUCK', Series: 'F-Series', Series2: 'Crew Cab', BodyCabType: 'Crew/Super Crew/Crew Max' });
  const r = resolveNames(f, ['F-150 (REGULAR CAB) GAS', 'F-150 (SUPER CAB) GAS', 'F-150 (SUPER CREW) GAS', 'F-150 (SUPER CREW) HEV', 'F-150 (SUPER CREW) LIGHTNING BEV'], { source: 'NHTSA' });
  assert.deepEqual([r.match, r.names], ['exact', ['F-150 (SUPER CREW) GAS']]);
});

test('renamed models come only from the reviewed alias file: Supra is EPA\'s GR Supra, Golf GTI is GTI', () => {
  const supra = facts(SUPRA_2026), gti = facts(GTI_2026);
  assert.deepEqual(aliasesFor(supra, 'epa'), ['GR Supra']);
  assert.deepEqual(aliasesFor(gti, 'epa'), ['GTI']);
  const r = resolveNames(supra, ['GR Supra', 'GR86', 'Camry'], { source: 'EPA', aliases: aliasesFor(supra, 'epa') });
  assert.deepEqual([r.match, r.names, r.rule], ['exact', ['GR Supra'], 'alias']);
  assert.deepEqual(resolveNames(gti, ['GTI', 'Golf R', 'Jetta'], { aliases: aliasesFor(gti, 'epa') }).names, ['GTI']);
  assert.deepEqual(resolveNames(supra, ['GR Supra'], { aliases: [] }).match, 'none');     // no rule turns Supra into GR Supra
  assert.deepEqual(aliasesFor({ ...supra, year: 1995 }, 'epa'), []);                       // only for the years reviewed
  for (const a of modelNameAliases()) {
    assert.ok(a.make && a.names?.length >= 2 && a.sources?.length && a.reason && a.evidence, `alias entry ${a.names} is reviewed`);
  }
});

test('powertrain: a stated hybrid is the HYBRID name; an unstated one may be; a gasoline car is never an EV name', () => {
  const hybrid = facts({ year: 2024, make: 'HONDA', model: 'CR-V', body: 'SUV', ev: 'Strong HEV (Hybrid Electric Vehicle)' });
  const r = resolveNames(hybrid, ['CR-V', 'CR-V HYBRID'], { source: 'NHTSA' });
  assert.deepEqual([r.names, r.general, r.rule], [['CR-V HYBRID'], ['CR-V'], 'model_powertrain']);
  const gas = facts({ year: 2024, make: 'HONDA', model: 'CR-V', body: 'SUV' });
  assert.deepEqual(resolveNames(gas, ['CR-V', 'CR-V HYBRID']).names, ['CR-V']);
  // Camry 2025+ is sold only as a hybrid, and vPIC may not say so: "may or may not be", never exact, never zero.
  const camry = resolveNames(facts({ year: 2026, make: 'TOYOTA', model: 'Camry', body: 'Sedan/Saloon' }), ['CAMRY HYBRID'], { source: 'NHTSA' });
  assert.deepEqual([camry.match, camry.unknown], ['candidates', ['power']]);
  assert.match(camry.note, /lists this model only as CAMRY HYBRID, which may or may not be this vehicle/);
});

test('version name: the one electric name of the year is the electric version, extra words and all', () => {
  const ev = facts({ year: 2023, make: 'FORD', model: 'F-150', trim: 'SuperCrew', body: 'Pickup', vtype: 'TRUCK', fuel: 'Electric', ev: 'BEV (Battery Electric Vehicle)', BodyCabType: 'Crew/Super Crew/Crew Max' });
  const r = resolveNames(ev, ['F-150 (SUPER CREW) GAS', 'F-150 (SUPER CREW) HEV', 'F-150 (SUPER CREW) LIGHTNING BEV'], { source: 'NHTSA' });
  assert.deepEqual([r.match, r.names], ['exact', ['F-150 (SUPER CREW) LIGHTNING BEV']]);
  assert.match(r.note, /LIGHTNING \(the name of that version\)/);
  // two names state the same powertrain: neither is promoted
  assert.equal(resolveNames(ev, ['F-150 LIGHTNING BEV', 'F-150 RAPTOR BEV']).match, 'none');
  // a gasoline truck never gets it
  const gas = facts({ year: 2023, make: 'FORD', model: 'F-150', body: 'Pickup', vtype: 'TRUCK', BodyCabType: 'Crew/Super Crew/Crew Max' });
  assert.equal(readLabel('F-150 (SUPER CREW) LIGHTNING BEV', gas).contradicted, true);
  // vPIC's own models of the make: "F-150 Heritage" is no "Lightning", so the version name stands...
  assert.deepEqual(resolveNames({ ...ev, makeModels: ['F-150', 'F-150 Heritage'] }, ['F-150 (SUPER CREW) GAS', 'F-150 (SUPER CREW) LIGHTNING BEV']).names,
    ['F-150 (SUPER CREW) LIGHTNING BEV']);
  // ...but "COROLLA CROSS" is a model of its own: a 2027 Corolla hybrid sedan is never the COROLLA CROSS HYBRID
  const corolla = { ...facts({ year: 2027, make: 'TOYOTA', model: 'Corolla', trim: 'LE, SE, XLE', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR', ev: 'Strong HEV (Hybrid Electric Vehicle)' }),
    makeModels: ['Corolla', 'COROLLA CROSS', 'Corolla Matrix', 'COROLLA iM'] };
  assert.deepEqual(resolveNames(corolla, ['CAMRY HYBRID', 'COROLLA CROSS', 'COROLLA CROSS HYBRID']).match, 'none');
});

test('family + trim: C-Class C300 4MATIC is C 300 4MATIC; on a car 350/450 are model numbers, not weight series', () => {
  const c = facts({ year: 2026, make: 'MERCEDES-BENZ', model: 'C-Class', trim: 'C300', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR', drive: 'AWD/All-Wheel Drive' });
  const r = resolveNames(c, ['C 300', 'C 300 4MATIC', 'AMG C 43'], { source: 'NHTSA' });
  assert.deepEqual([r.names, r.general, r.rule], [['C 300 4MATIC'], ['C 300'], 'family_trim']);
  // GLE450 4MATIC in the trim, no DriveType: the trim gives the drive; "GLE450" and "GLE 450" line up.
  const gle = facts({ year: 2025, make: 'MERCEDES-BENZ', model: 'GLE-Class', trim: 'GLE450 4MATIC', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' });
  assert.equal(gle.drive, 'all');
  assert.equal(gle.weight, null);
  assert.deepEqual(resolveNames(gle, ['AMG GLE53 4MATIC+', 'GLE 350 4MATIC', 'GLE 450 4MATIC', 'GLE 450E 4MATIC']).names, ['GLE 450 4MATIC']);
  assert.deepEqual(nameTokens('GLE450E 4MATIC'), ['GLE', '450', 'E', '4MATIC']);
  // the family letters alone never stand for a model
  assert.equal(resolveNames(gle, ['GLE']).match, 'none');
});

test('words the VIN does not pin keep a name out: never exact, never a candidate', () => {
  const ex = facts({ year: 2024, make: 'FORD', model: 'Explorer', body: 'SUV', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' });
  const r = resolveNames(ex, ['EXPLORER', 'EXPLORER POLICE INTERCEPTOR']);
  assert.deepEqual([r.names, r.general], [['EXPLORER'], []]);
  assert.equal(resolveNames(facts({ year: 2020, make: 'JEEP', model: 'Cherokee', body: 'SUV' }), ['GRAND CHEROKEE']).match, 'none');
});

test('a trim given as a list of possible trims: each is resolved; different names make "one of these" with the trim unknown', () => {
  // 2020 Porsche 911, vPIC trim "Carrera S / Carrera 4S": the VIN is one of two trims, never the base Carrera or Carrera 4.
  const p = facts({ year: 2020, make: 'PORSCHE', model: '911', trim: 'Carrera S / Carrera 4S', body: 'Coupe', vtype: 'PASSENGER CAR', Series: 'Type 992' });
  assert.deepEqual(p.trimAlternatives.map(a => a.trim), ['Carrera S', 'Carrera 4S']);
  const rat = resolveNames(p, ['911 CARRERA', '911 CARRERA 4', '911 CARRERA 4S', '911 CARRERA S'], { source: "NHTSA's 5-Star Safety Ratings" });
  assert.deepEqual([rat.match, rat.names, rat.unknown], ['candidates', ['911 CARRERA S', '911 CARRERA 4S'], ['trim']]);
  assert.match(rat.note, /^The VIN decode gives the trim only as one of Carrera S, Carrera 4S: /);
  // the same names whatever the trim: exact as before
  const forte = facts({ year: 2024, make: 'KIA', model: 'Forte', trim: 'LX, LXS', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' });
  assert.deepEqual([resolveNames(forte, ['FORTE', 'K5']).match, resolveNames(forte, ['FORTE', 'K5']).names], ['exact', ['FORTE']]);
  // one trim whose name has no words of its own in the list stays plain; a slash inside one trim is not a list
  const trims = ['R/T', 'R/T SCAT PACK', '1/2 Ton', 'LT w/1LT', 'Big Horn/Lonestar', '1LS/ 1LT', 'SX; X-Line SX; X-Line SX-Prestige, X-Pro SX-Prestige'];
  assert.deepEqual(trims.map(t => facts({ year: 2024, make: 'X', model: 'Y', trim: t }).trimAlternatives.length), [0, 0, 0, 0, 2, 2, 4]);
});

test('the most specific exact name wins by its words too, and part of a VIN word pins only with the rest of that word', () => {
  // A Carrera S: "911 CARRERA" is the general name beside "911 CARRERA S".
  const s = facts({ year: 2020, make: 'PORSCHE', model: '911', trim: 'Carrera S', body: 'Coupe', vtype: 'PASSENGER CAR' });
  const r = resolveNames(s, ['911', '911 CARRERA', '911 CARRERA S']);
  assert.deepEqual([r.match, r.names, r.general], ['exact', ['911 CARRERA S'], ['911', '911 CARRERA']]);
  // A Carrera 4S: the "S" of "4S" does not make it a "911 CARRERA S", nor the "4" a "911 CARRERA 4".
  const s4 = facts({ year: 2020, make: 'PORSCHE', model: '911', trim: 'Carrera 4S', body: 'Coupe', vtype: 'PASSENGER CAR' });
  assert.deepEqual(resolveNames(s4, ['911 CARRERA', '911 CARRERA S', '911 CARRERA 4']).names, ['911 CARRERA']);
  assert.deepEqual(resolveNames(s4, ['911 CARRERA', '911 CARRERA S', '911 CARRERA 4S']).names, ['911 CARRERA 4S']);
  // ...while "C 350 E" still lines up with the trim "C350e", and "TX 500H" with "500h"
  const c = facts({ year: 2020, make: 'MERCEDES-BENZ', model: 'C-Class', trim: 'C350e', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR', fuel: 'Gasoline', ev: 'PHEV (Plug-in Hybrid Electric Vehicle)' });
  assert.deepEqual(resolveNames(c, ['C 300', 'C 350 E', 'AMG C 43']).names, ['C 350 E']);
  const tx = facts({ year: 2024, make: 'LEXUS', model: 'TX', trim: '500h', body: 'SUV', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' });
  assert.deepEqual(resolveNames(tx, ['TX 350', 'TX 500H', 'TX 550H+']).names, ['TX 500H']);
  // two letters pin alone (GM's "2SS" is an SS, "1LT" an LT), but "1LT" is not the "LT1" and "M40i" is not the "X4 M"
  const camaro = t => facts({ year: 2022, make: 'CHEVROLET', model: 'Camaro', trim: t, body: 'Coupe', vtype: 'PASSENGER CAR' });
  assert.deepEqual(resolveNames(camaro('2SS'), ['CAMARO', 'CAMARO LT1', 'CAMARO SS', 'CAMARO ZL1']).names, ['CAMARO SS']);
  assert.deepEqual(resolveNames(camaro('1LT'), ['CAMARO', 'CAMARO LT1', 'CAMARO SS', 'CAMARO ZL1']).names, ['CAMARO']);
  const x4 = facts({ year: 2023, make: 'BMW', model: 'X4', trim: 'M40i', body: 'SUV', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' });
  assert.deepEqual(resolveNames(x4, ['X4', 'X4 M']).names, ['X4']);
  // a model number leading a trim list belongs to every trim of it
  const rz = facts({ year: 2023, make: 'LEXUS', model: 'RZ', trim: '450e Luxury/Premium', body: 'SUV', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' });
  assert.deepEqual(rz.trimAlternatives.map(a => a.trim), ['450e Luxury', '450e Premium']);
  assert.deepEqual([resolveNames(rz, ['RZ 300E', 'RZ 450E']).match, resolveNames(rz, ['RZ 300E', 'RZ 450E']).names], ['exact', ['RZ 450E']]);
});

test('Silverado HD with Series 2500 is SILVERADO 2500; a heavy-duty truck is never a 1500', () => {
  const hd = facts({ year: 2026, make: 'CHEVROLET', model: 'Silverado HD', trim: 'LT', body: 'Pickup', vtype: 'TRUCK', Series: '2500' });
  assert.deepEqual(resolveNames(hd, ['SILVERADO 1500', 'SILVERADO 2500', 'SILVERADO 3500']).names, ['SILVERADO 2500']);
  const f250 = facts({ year: 2011, make: 'FORD', model: 'F-250', body: 'Pickup', vtype: 'TRUCK', Series: 'Super Duty', gvwr: 'Class 2H: 9,001 - 10,000 lb' });
  assert.deepEqual(resolveNames(f250, ['F-250', 'F-250 SD']).names, ['F-250 SD', 'F-250']);   // no other F-250 duty listed
});

test('a plain name stays this vehicle only when no other weight series is listed for the year', () => {
  const sub = facts({ year: 2023, make: 'CHEVROLET', model: 'Suburban', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', Series: '1500' });
  const r = resolveNames(sub, ['SUBURBAN', 'SUBURBAN 1500'], { source: 'NHTSA' });
  assert.deepEqual([r.names, r.general, r.rules], [['SUBURBAN 1500', 'SUBURBAN'], [], ['model_series', 'only_weight_series']]);
  assert.match(r.note, /SUBURBAN \(no other weight series listed\)/);
  const s = resolveNames(facts(SILVERADO_1500), ['SILVERADO', 'SILVERADO 1500', 'SILVERADO 2500']);
  assert.deepEqual([s.names, s.general], [['SILVERADO 1500'], ['SILVERADO']]);
});

test('Ram 1500 Classic and the new Ram 1500: the plant tells them apart', () => {
  const base = { year: 2022, make: 'RAM', model: '1500', trim: 'Big Horn', body: 'Pickup', vtype: 'TRUCK', BodyCabType: 'Crew/Super Crew/Crew Max' };
  const labels = ['1500 CLASSIC CREW CAB', '1500 CLASSIC QUAD CAB', '1500 CREW CAB', '1500 QUAD CAB', '1500 CREW CAB TRX'];
  assert.deepEqual(resolveNames(facts({ ...base, PlantCity: 'STERLING HEIGHTS' }), labels).names, ['1500 CREW CAB']);
  assert.deepEqual(resolveNames(facts({ ...base, PlantCity: 'WARREN' }), labels).names, ['1500 CLASSIC CREW CAB']);
  const unknown = resolveNames(facts(base), labels);
  assert.deepEqual([unknown.names, unknown.general], [['1500 CREW CAB'], []]);   // CLASSIC is a word the VIN does not pin
});

test('NHTSA rating versions: the one that fits the VIN', () => {
  const f = facts(SILVERADO_1500);
  assert.deepEqual(readVariant('2020 Chevrolet Silverado 1500 PU/CC 4WD', f), { fits: true, exact: true, unknown: [] });
  assert.equal(readVariant('2020 Chevrolet Silverado 1500 PU/RC 2WD', f).fits, false);
  assert.deepEqual(readVariant('2020 Chevrolet Silverado 1500 PU/CC 4WD', facts({ ...SILVERADO_1500, BodyCabType: undefined })), { fits: true, exact: false, unknown: ['cab'] });
  // a car's model number is not read as a weight series
  assert.equal(readVariant('2016 Mercedes-Benz GLE 350 SUV 4WD', facts({ year: 2016, make: 'MERCEDES-BENZ', model: 'GLE-Class', body: 'SUV', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', drive: '4WD/4-Wheel Drive/4x4' })).exact, true);
});

test('general names counted with the specific ones: only the family name (leading words, not another vPIC model of the make)', () => {
  const s = { ...facts(SILVERADO_1500), makeModels: ['Silverado', 'Silverado HD', 'Silverado LD', 'Silverado LTD'] };
  assert.deepEqual(familyGeneral(s, ['SILVERADO 1500'], ['SILVERADO']), ['SILVERADO']);
  assert.deepEqual(familyGeneral(s, ['SILVERADO 2500'], ['SILVERADO HD']), []);          // not the leading words of the specific name
  const corolla = { ...facts({ year: 2026, make: 'TOYOTA', model: 'Corolla', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' }), makeModels: ['Corolla', 'COROLLA CROSS'] };
  assert.deepEqual(familyGeneral(corolla, ['COROLLA HYBRID'], ['COROLLA']), ['COROLLA']);
  const cross = { ...facts({ year: 2026, make: 'TOYOTA', model: 'COROLLA CROSS', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }), makeModels: ['Corolla', 'COROLLA CROSS'] };
  assert.deepEqual(familyGeneral(cross, ['COROLLA CROSS HYBRID'], ['COROLLA', 'COROLLA CROSS']), ['COROLLA CROSS']);   // COROLLA is shorter than vPIC's COROLLA CROSS
  assert.deepEqual(familyGeneral(corolla, ['COROLLA CROSS HYBRID'], ['COROLLA']), []);    // COROLLA + CROSS starts vPIC's COROLLA CROSS
  const glc = { ...facts({ year: 2026, make: 'MERCEDES-BENZ', model: 'GLC-Class', trim: 'GLC300 4MATIC', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }), makeModels: ['GLC-Class', 'GLC-Class Coupe'] };
  assert.deepEqual(familyGeneral(glc, ['GLC 300 4MATIC'], ['GLC 300']), ['GLC 300']);
  const eqs = { ...facts({ year: 2023, make: 'MERCEDES-BENZ', model: 'EQS-Class Sedan', vtype: 'PASSENGER CAR' }), makeModels: [] };
  assert.deepEqual(familyGeneral(eqs, ['EQS 450 4MATIC'], ['EQS 450+']), []);              // the + version is a sibling, not the family
  // the source's names that are the decoded name's leading words (used only where the source never uses the decoded name)
  const pm = facts({ year: 2025, make: 'RAM', model: 'Promaster 2500', body: 'Cargo Van', vtype: 'TRUCK' });
  assert.deepEqual(shorterNames(pm, ['1500', '2500', 'PROMASTER', 'PROMASTER BEV']), ['PROMASTER']);
  assert.deepEqual(shorterNames(facts({ year: 2026, make: 'LINCOLN', model: 'Navigator L' }), ['AVIATOR', 'NAVIGATOR']), ['NAVIGATOR']);
  assert.deepEqual(shorterNames(facts({ year: 2026, make: 'LINCOLN', model: 'Navigator' }), ['NAVIGATOR']), []);
  // vocabOnly: only when the left-out words are qualifiers the decode states (2500 of a Promaster 2500), never another
  // word (L of Navigator L, CITY of Promaster City, CROSS of COROLLA CROSS): those need the source's own non-use
  assert.deepEqual(shorterNames(pm, ['PROMASTER', 'PROMASTER CITY'], { vocabOnly: true }), ['PROMASTER']);
  assert.deepEqual(shorterNames(facts({ year: 2026, make: 'LINCOLN', model: 'Navigator L' }), ['NAVIGATOR'], { vocabOnly: true }), []);
  assert.deepEqual(shorterNames(facts({ year: 2019, make: 'RAM', model: 'Promaster City', body: 'Cargo Van', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }), ['PROMASTER'], { vocabOnly: true }), []);
  assert.deepEqual(shorterNames(facts({ year: 2026, make: 'TOYOTA', model: 'COROLLA CROSS' }), ['COROLLA'], { vocabOnly: true }), []);
});

test('a name of a longer vPIC model of the make is another vehicle: an Elantra "N Line" is not NHTSA\'s ELANTRA N', () => {
  const nLine = { ...facts({ year: 2023, make: 'HYUNDAI', model: 'Elantra', trim: 'N Line', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' }), makeModels: ['Elantra', 'Elantra GT', 'Elantra N'] };
  assert.deepEqual(longerVpicModels(nLine), [['ELANTRA', 'GT'], ['ELANTRA', 'N']]);
  // a longer model by a vocabulary word only is a version the qualifier rules judge: NHTSA's BOLT EV for a 2027 "Bolt"
  const bolt = { ...facts({ year: 2027, make: 'CHEVROLET', model: 'Bolt', trim: 'LT', vtype: 'PASSENGER CAR', fuel: 'Electric', ev: 'BEV (Battery Electric Vehicle)' }), makeModels: ['Bolt', 'Bolt EV', 'Bolt EUV'] };
  assert.deepEqual(longerVpicModels(bolt), [['BOLT', 'EUV']]);
  const r = resolveNames(nLine, ['ELANTRA', 'ELANTRA HYBRID', 'ELANTRA N']);
  assert.deepEqual([r.match, r.names, r.rule], ['exact', ['ELANTRA'], 'decoded_name']);
  const n = { ...facts({ year: 2023, make: 'HYUNDAI', model: 'Elantra N', trim: 'N', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' }), makeModels: ['Elantra', 'Elantra GT', 'Elantra N'] };
  assert.deepEqual(resolveNames(n, ['ELANTRA', 'ELANTRA HYBRID', 'ELANTRA N']).names, ['ELANTRA N']);
});
