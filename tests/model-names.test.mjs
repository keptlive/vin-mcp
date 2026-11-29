// lib/model-names.mjs: which of a source's model names a decoded VIN pins down. One test per rule. The four VINs from
// the defect report (2026-11-28) are fixtures as decoded fields, never live calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { vinNameFacts, resolveNames, readLabel, readVariant, aliasesFor, modelNameAliases, nameTokens, familyGeneral, shorterNames, longerVpicModels, modelAlternatives } from '../lib/model-names.mjs';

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
// vPIC's model list of the make: the decoded model alone unless a test gives one (null: the list could not be read).
const facts = (d, makeModels = [d.model]) => ({ ...vinNameFacts(decode(d)), makeModels });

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

const exactVariant = r => r.fits && r.bodyPinned && r.drivePinned && r.allPinned;
test('NHTSA rating versions: the one that fits the VIN', () => {
  const f = facts(SILVERADO_1500);
  const names = ['SILVERADO 1500'];
  const cc = readVariant('2020 Chevrolet Silverado 1500 PU/CC 4WD', f, { names });
  assert.deepEqual([cc.fits, exactVariant(cc), cc.unknown], [true, true, []]);
  assert.equal(readVariant('2020 Chevrolet Silverado 1500 PU/RC 2WD', f, { names }).fits, false);
  const noCab = readVariant('2020 Chevrolet Silverado 1500 PU/CC 4WD', facts({ ...SILVERADO_1500, BodyCabType: undefined }), { names });
  assert.deepEqual([noCab.fits, exactVariant(noCab), noCab.unknown], [true, false, ['cab']]);
  // a cab word beside the cab code (the ratings file's "Regular PU/RC", "Quad PU/EC") is the same cab, never another name
  const reg = { year: 2012, make: 'RAM', model: '1500', body: 'Pickup', vtype: 'TRUCK', BodyCabType: 'Regular', drive: '4WD/4-Wheel Drive/4x4' };
  assert.equal(exactVariant(readVariant('2012 Ram 1500 Regular PU/RC 4WD', facts(reg), { names: ['1500'] })), true);
  assert.equal(readVariant('2014 Ram 1500 Quad PU/EC 4WD', facts(reg), { names: ['1500'] }).fits, false);
  // a car's model number is not read as a weight series
  const gle = readVariant('2016 Mercedes-Benz GLE 350 SUV 4WD', facts({ year: 2016, make: 'MERCEDES-BENZ', model: 'GLE-Class', body: 'SUV', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', drive: '4WD/4-Wheel Drive/4x4' }), { names: ['GLE 350'] });
  assert.equal(exactVariant(gle), true);
});

// Reviewer cases 2026-11-28, as decoded (dealer listings): every body code the ratings file uses is read.
// 1FA6P8CF6H5319900: 2017 Ford Mustang GT Coupe, 2 doors, drive from the decode checks (RWD).
const MUSTANG_2017 = { year: 2017, make: 'FORD', model: 'Mustang', trim: 'GT Coupe', body: 'Coupe', doors: 2, vtype: 'PASSENGER CAR', drive: 'RWD/Rear-Wheel Drive', PlantCity: 'FLAT ROCK' };
test('rating body codes: C is a convertible, HB a hatchback, "2 DR" a closed car; a coupe is never rated as the convertible', () => {
  const m = facts(MUSTANG_2017), mustang = { names: ['MUSTANG'] };
  assert.equal(readVariant('2017 Ford Mustang C RWD', m, mustang).fits, false);
  assert.equal(exactVariant(readVariant('2017 Ford Mustang 2 DR RWD', m, mustang)), true);
  assert.equal(readVariant('2026 FORD MUSTANG C N/A RWD', facts({ ...MUSTANG_2017, year: 2026 }), mustang).fits, false);
  assert.equal(exactVariant(readVariant('2026 FORD MUSTANG 2 DR N/A RWD', facts({ ...MUSTANG_2017, year: 2026 }), mustang)), true);
  // 2012 Chrysler 200 sedan: "C FWD" is the convertible
  const c200 = facts({ year: 2012, make: 'CHRYSLER', model: '200', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR', drive: 'FWD/Front-Wheel Drive' });
  assert.equal(readVariant('2012 Chrysler 200 C FWD', c200, { names: ['200'] }).fits, false);
  assert.equal(exactVariant(readVariant('2012 Chrysler 200 4 DR FWD', c200, { names: ['200'] })), true);
  // 2012 Mazda3 sedan: "5 HB FWD" is the hatchback
  const m3 = facts({ year: 2012, make: 'MAZDA', model: 'Mazda3', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR', drive: 'FWD/Front-Wheel Drive' });
  assert.equal(readVariant('2012 Mazda Mazda3 5 HB FWD', m3, { names: ['MAZDA3'] }).fits, false);
  assert.equal(exactVariant(readVariant('2012 Mazda Mazda3 4 DR FWD', m3, { names: ['MAZDA3'] })), true);
  // 2015 Camaro convertible: "2 DR RWD" is the coupe
  const cam = facts({ year: 2015, make: 'CHEVROLET', model: 'Camaro', body: 'Convertible/Cabriolet', doors: 2, vtype: 'PASSENGER CAR', drive: 'RWD/Rear-Wheel Drive' });
  assert.equal(readVariant('2015 Chevrolet Camaro 2 DR RWD', cam, { names: ['CAMARO'] }).fits, false);
  assert.equal(exactVariant(readVariant('2015 Chevrolet Camaro C RWD', cam, { names: ['CAMARO'] })), true);
  // the drive unknown: it fits, never exact
  const noDrive = readVariant('2017 Ford Mustang 2 DR RWD', facts({ ...MUSTANG_2017, drive: null }), mustang);
  assert.deepEqual([noDrive.fits, exactVariant(noDrive), noDrive.unknown], [true, false, ['drive']]);
  // a word the reader does not know (another version's word) is never exact
  assert.equal(readVariant('2026 FORD MUSTANG NO REAR SEAT 2 DR N/A RWD', facts({ ...MUSTANG_2017, year: 2026 }), mustang).allPinned, false);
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
  // the source's names that are the decoded name's leading words, with what they leave out; `stated` only when every
  // left-out word is a qualifier the decode states (2500 of a Promaster 2500, L of a Navigator L, HYBRID of a CR-V Hybrid)
  const short = (d, labels) => shorterNames(facts(d), labels).map(x => [x.name, x.stated, x.left.map(q => q.dim)]);
  const pm = { year: 2025, make: 'RAM', model: 'Promaster 2500', body: 'Cargo Van', vtype: 'TRUCK' };
  assert.deepEqual(short(pm, ['1500', '2500', 'PROMASTER', 'PROMASTER BEV', 'PROMASTER CITY']), [['PROMASTER', true, ['weight']]]);
  assert.deepEqual(short({ year: 2026, make: 'LINCOLN', model: 'Navigator L' }, ['AVIATOR', 'NAVIGATOR']), [['NAVIGATOR', true, ['length']]]);
  assert.deepEqual(short({ year: 2026, make: 'LINCOLN', model: 'Navigator' }, ['NAVIGATOR']), []);
  assert.deepEqual(short({ year: 2023, make: 'HONDA', model: 'CR-V Hybrid', ev: 'Strong HEV (Hybrid Electric Vehicle)' }, ['CR-V']), [['CR-V', true, ['power']]]);
  // other words make another vehicle: CITY, CROSS, and the reviewer's LIMITED / PLAY (decoded fields below)
  assert.deepEqual(short({ year: 2019, make: 'RAM', model: 'Promaster City', body: 'Cargo Van', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }, ['PROMASTER']), [['PROMASTER', false, ['other']]]);
  assert.deepEqual(short({ year: 2026, make: 'TOYOTA', model: 'COROLLA CROSS' }, ['COROLLA']), [['COROLLA', false, ['other']]]);
  // 2G1WA5E35E1114121 (2014 Impala Limited LS Fleet), 1G11C5SA2GF113138 (2016 Malibu Limited), 3N1CP5BV0SL499583 (2025 Kicks Play S)
  assert.deepEqual(short({ year: 2014, make: 'CHEVROLET', model: 'Impala Limited', trim: 'LS Fleet', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR' }, ['IMPALA']), [['IMPALA', false, ['other']]]);
  assert.deepEqual(short({ year: 2016, make: 'CHEVROLET', model: 'Malibu Limited', trim: 'LT (1LT)', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR' }, ['MALIBU']), [['MALIBU', false, ['other']]]);
  assert.deepEqual(short({ year: 2025, make: 'NISSAN', model: 'Kicks Play', trim: 'S', body: 'Hatchback/Liftback/Notchback', doors: 4, vtype: 'PASSENGER CAR', drive: '4x2' }, ['KICKS']), [['KICKS', false, ['other']]]);
  // CLASSIC is a generation (Ram 1500 Classic), not a qualifier the decode states; a model with a slash has none
  assert.deepEqual(short({ year: 2022, make: 'RAM', model: '1500 Classic', body: 'Pickup', vtype: 'TRUCK' }, ['1500']), []);   // a number alone is never a name
  assert.deepEqual(short({ year: 2008, make: 'CHEVROLET', model: 'Silverado Classic', body: 'Pickup', vtype: 'TRUCK' }, ['SILVERADO']), [['SILVERADO', false, ['generation']]]);
  assert.deepEqual(short({ year: 2006, make: 'DODGE', model: 'Caravan/Grand Caravan', body: 'Van' }, ['CARAVAN', 'GRAND CARAVAN']), []);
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

// ---- reviewer cases 2026-11-28 (decoded fields of dealer listings; no live calls) ----

test('a model vPIC gives as two names ("Caravan/Grand Caravan") is resolved per name: "one of these", the model unknown', () => {
  // 1D4GP45R36B663071: 2006 Dodge Caravan/Grand Caravan, Series RS, trim SXT, FWD van.
  const d = { year: 2006, make: 'DODGE', model: 'Caravan/Grand Caravan', trim: 'SXT', body: 'Van', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', drive: 'FWD/Front-Wheel Drive', Series: 'RS', Trim2: 'H (High Line)', PlantCity: 'FENTON' };
  assert.deepEqual(modelAlternatives('Caravan/Grand Caravan'), ['Caravan', 'Grand Caravan']);
  assert.deepEqual(modelAlternatives('C/K Pickup'), []);
  const r = resolveNames(facts(d), ['CARAVAN', 'GRAND CARAVAN', 'GRAND CARAVAN SE', 'GRAND CARAVAN SXT'], { source: "NHTSA's recall data" });
  assert.deepEqual([r.match, r.names, r.unknown, r.general], ['candidates', ['CARAVAN', 'GRAND CARAVAN SXT', 'GRAND CARAVAN'], ['model'], []]);
  assert.match(r.note, /^The VIN decode gives the model only as either of Caravan or Grand Caravan: /);
});

test('a chassis cab is filed under its weight series: Ram Chassis Cab with Series 5500 is RAM 5500, never the plain RAM alone', () => {
  // 3D6WA7ELXBG537471: 2011 Dodge Ram Chassis Cab, Series 5500, regular cab, 4x2, diesel.
  const d = { year: 2011, make: 'DODGE', model: 'Ram Chassis Cab', trim: 'DP0, DP5', body: 'Incomplete - Chassis Cab (Single Cab)', vtype: 'INCOMPLETE VEHICLE', fuel: 'Diesel', drive: '4x2',
    gvwr: 'Class 5: 16,001 - 19,500 lb (7,258 - 8,845 kg)', Series: '5500', Trim2: 'X (Special)', BodyCabType: 'Regular', PlantCity: 'SALTILLO' };
  const f = facts(d);
  assert.equal(f.body, 'chassis');
  const r = resolveNames(f, ['RAM', 'RAM 1500', 'RAM 2500', 'RAM 3500', 'RAM 4500', 'RAM 5500'], { source: "NHTSA's recall data" });
  assert.deepEqual([r.match, r.names], ['exact', ['RAM 5500']]);
  // RAM is the make's name for all its trucks: a general name (shorterNames), stated by the decode's body
  assert.deepEqual(shorterNames(f, ['RAM']).map(x => [x.name, x.stated]), [['RAM', true]]);
});

test('a model number is matched as a whole word: trim G550 is NHTSA\'s G550, not the AMG G55', () => {
  const g = facts({ year: 2010, make: 'MERCEDES-BENZ', model: 'G-Class', trim: 'G550', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' });
  const r = resolveNames(g, ['G500', 'G55', 'G550', 'GL320', 'GL350', 'GL450', 'GL550', 'GLK350']);
  assert.deepEqual([r.match, r.names], ['exact', ['G550']]);
  // "C300" still lines up with "C 300"
  const c = facts({ year: 2016, make: 'MERCEDES-BENZ', model: 'C-Class', trim: 'C300', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' });
  assert.deepEqual(resolveNames(c, ['C 300', 'C 30', 'C 3']).names, ['C 300']);
});

// W1KCG2DB9PA035582: 2023 EQS-Class Sedan "EQS 450+" (rear drive; vPIC gives no drive). 4JGDM2DB3PA010244: 2023 EQS-Class
// SUV "EQS450+". The decode checks fill in AWD for both.
const EQS_SEDAN = { year: 2023, make: 'MERCEDES-BENZ', model: 'EQS-Class Sedan', trim: 'EQS 450+', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR', fuel: 'Electric', ev: 'BEV (Battery Electric Vehicle)',
  gvwr: 'Class 2E: 6,001 - 7,000 lb (2,722 - 3,175 kg)', BodyCabType: 'Not Applicable', PlantCity: 'SINDELFINGEN' };
const EQS_SUV = { year: 2023, make: 'MERCEDES-BENZ', model: 'EQS-Class SUV', trim: 'EQS450+', body: 'Sport Utility Vehicle [SUV]/Multipurpose Vehicle [MPV]', doors: 4, vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)',
  fuel: 'Electric', ev: 'BEV (Battery Electric Vehicle)', gvwr: 'Class 2F: 7,001 - 8,000 lb (3,175 - 3,629 kg)', PlantCity: 'VANCE' };
const EQS_LABELS = ['AMG EQS', 'AMG EQS 53 4MATIC', 'EQS 450 4MATIC', 'EQS 450+', 'EQS 580', 'EQS 580 4MATIC', 'EQS SUV 450 4MATIC', 'EQS SUV 450+', 'EQS SUV 580 4MATIC', 'EQS450', 'EQS580', 'REDUNDANT EQS 450'];
test('"+" is part of a model number, and a body the decoded model names keeps the other body\'s names out', () => {
  const checked = d => vinNameFacts(decode({ ...d, drive: 'AWD/All-Wheel Drive' }), decode(d));
  const sedan = { ...checked(EQS_SEDAN), makeModels: ['EQS-Class Sedan', 'EQS-Class SUV'] };
  assert.equal(sedan.checked.drive, true);
  assert.deepEqual(resolveNames(sedan, EQS_LABELS).names, ['EQS 450+']);
  const suv = { ...checked(EQS_SUV), makeModels: ['EQS-Class Sedan', 'EQS-Class SUV'] };
  assert.deepEqual(resolveNames(suv, EQS_LABELS).names, ['EQS SUV 450+']);
  // the SUV's names exist, so the sedan's "EQS 450+" is not the SUV's even without the SUV labels' "+"
  assert.deepEqual(resolveNames(suv, ['EQS 450+', 'EQS SUV 450 4MATIC']).match, 'none');
  // a drive the decode checks filled in is never presented as the VIN's own
  const r = resolveNames(sedan, ['EQS 450 4MATIC', 'EQS 580 4MATIC'], { source: "NHTSA's recall data" });
  assert.equal(r.match, 'none');                                                                  // 450 is not 450+
  const rwd = resolveNames({ ...checked({ ...EQS_SEDAN, trim: 'EQS 450 4MATIC' }), makeModels: ['EQS-Class Sedan'] }, ['EQS 450 4MATIC'], { source: "NHTSA's recall data" });
  assert.match(rwd.note, /4MATIC \(the VIN's drive\)/);                                     // the trim says 4MATIC: the VIN's own
  const filled = resolveNames({ ...checked({ ...EQS_SEDAN, trim: 'EQS 450' }), makeModels: ['EQS-Class Sedan'] }, ['EQS 450 4MATIC'], { source: "NHTSA's recall data" });
  assert.match(filled.note, /4MATIC \(the drive mcp\.vin's decode checks give from NHTSA's test cars or EPA's configurations, not from this VIN\)/);
});

test('without vPIC\'s model list, names that add a trim word or a version name are not used, and the answer says so', () => {
  const nLine = { year: 2023, make: 'HYUNDAI', model: 'Elantra', trim: 'N Line', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' };
  const r = resolveNames(facts(nLine, null), ['ELANTRA', 'ELANTRA HYBRID', 'ELANTRA N']);
  assert.deepEqual([r.match, r.names, r.unchecked], ['exact', ['ELANTRA'], ['vpic_models']]);
  const corolla = { year: 2023, make: 'TOYOTA', model: 'Corolla', trim: 'LE', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR', ev: 'Strong HEV (Hybrid Electric Vehicle)' };
  const c = resolveNames(facts(corolla, null), ['COROLLA', 'COROLLA CROSS', 'COROLLA CROSS HYBRID', 'GR COROLLA']);
  assert.deepEqual([c.match, c.names, c.unchecked], ['exact', ['COROLLA'], ['vpic_models']]);
  // with the list both are checked
  assert.deepEqual(resolveNames(facts(corolla, ['Corolla', 'COROLLA CROSS', 'GR COROLLA']), ['COROLLA', 'COROLLA CROSS', 'COROLLA CROSS HYBRID']).names, ['COROLLA']);
});

test('a VIN that states a hybrid: the name without a powertrain word is the other version (2026 Accord hybrid is not ACCORD SEDAN)', () => {
  // 1HGCY2F59TA078006: 2026 Honda Accord Sport, Strong HEV, 4x2 sedan.
  const a = facts({ year: 2026, make: 'HONDA', model: 'Accord', trim: 'Sport', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR', ev: 'Strong HEV (Hybrid Electric Vehicle)', drive: '4x2' });
  const r = resolveNames(a, ['ACCORD HYBRID', 'ACCORD SEDAN'], { source: "NHTSA's 5-Star Safety Ratings" });
  assert.deepEqual([r.match, r.names, r.general], ['exact', ['ACCORD HYBRID'], ['ACCORD SEDAN']]);
  // a gasoline Accord stays ACCORD SEDAN
  const g = facts({ year: 2026, make: 'HONDA', model: 'Accord', trim: 'LX', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR' });
  assert.deepEqual(resolveNames(g, ['ACCORD HYBRID', 'ACCORD SEDAN']).names, ['ACCORD SEDAN']);
});

// ---- the adversarial scan of review round 4 (every vPIC model and one-model VIN schema against the source names) ----
// Decoded fields only (vPIC's model names for the make and year), no VINs.

test('scan: a bracket-less name several vPIC models share is not counted (Honda VT750 (Shadow Aero 750) -> VT750)', () => {
  const aero = { year: 2007, make: 'HONDA', model: 'VT750 (Shadow Aero 750)', vtype: 'MOTORCYCLE', body: 'Motorcycle - Cruiser' };
  const list = ['VT750 (Shadow Aero 750)', 'VT750 (Shadow Spirit 750)', 'VT750 (Shadow Tourer)', 'VT1100 (Shadow Spirit 1100)'];
  const r = resolveNames(facts(aero, list), ['VT750', 'VT750DC', 'VT1100'], { source: "NHTSA's recall data" });
  assert.deepEqual([r.match, r.names, r.rule, r.unknown], ['candidates', ['VT750'], 'shared_name', ['name']]);
  assert.match(r.note, /a name vPIC also gives VT750 \(Shadow Spirit 750\), VT750 \(Shadow Tourer\)/);
  // a bracket-less name only this vPIC model has is its spelling (NSS250 (Reflex) -> NSS250; Prius Prime (PHEV))
  const reflex = { year: 2005, make: 'HONDA', model: 'NSS250 (Reflex)', vtype: 'MOTORCYCLE' };
  assert.deepEqual(resolveNames(facts(reflex, ['NSS250 (Reflex)', 'VT750 (Shadow Aero 750)']), ['NSS250', 'VT750']).names, ['NSS250']);
  // without vPIC's list that cannot be checked: not used, and said
  const none = resolveNames(facts(reflex, null), ['NSS250']);
  assert.deepEqual([none.match, none.unchecked], ['none', ['vpic_models']]);
});

test('scan: a model that is only a number is not the HD model of that number (Chevrolet 4500 -> 4500HD)', () => {
  const lcf = { year: 2020, make: 'CHEVROLET', model: '4500', body: 'Incomplete - Chassis Cab (Single Cab)', vtype: 'INCOMPLETE VEHICLE',
    gvwr: 'Class 5: 16,001 - 19,500 lb (7,258 - 8,845 kg)' };
  const r = resolveNames(facts(lcf), ['4500HD', '4500XD', '5500HD']);
  assert.notEqual(r.match, 'exact');
  assert.ok(!(r.names || []).includes('4500XD'));
  // a decode that names HD pins it; the weight series still implies HD on a named pickup (Silverado series 2500)
  assert.equal(resolveNames(facts({ ...lcf, Series: '4500HD' }), ['4500HD', '4500XD']).match, 'exact');
  const hd = { year: 2015, make: 'CHEVROLET', model: 'Silverado', Series: '2500', body: 'Pickup', vtype: 'TRUCK' };
  assert.deepEqual(resolveNames(facts(hd), ['SILVERADO HD', 'SILVERADO 1500']).names, ['SILVERADO HD']);
});

test('scan: on a motorcycle a number is the engine size, not a weight series (Kawasaki Vulcan 1500 -> VULCAN)', () => {
  const vulcan = { year: 2004, make: 'KAWASAKI', model: 'Vulcan 1500', vtype: 'MOTORCYCLE', body: 'Motorcycle - Cruiser' };
  assert.deepEqual(shorterNames(facts(vulcan), ['VULCAN', 'VULCAN 2000']).map(s => [s.name, s.stated]), [['VULCAN', false]]);
  // a van's 1500 is its weight series (Promaster 1500 -> PROMASTER, all versions)
  const pm = { year: 2019, make: 'RAM', model: 'Promaster 1500', body: 'Cargo Van', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' };
  assert.deepEqual(shorterNames(facts(pm), ['PROMASTER']).map(s => [s.name, s.stated]), [['PROMASTER', true]]);
});

test('scan: a shorter name without the body or duty word is the other vehicle when the source names this one with it', async () => {
  const { resolveSourceList } = await import('../lib/source-names.mjs');
  const now = new Date('2026-11-27T00:00:00Z');
  const list = names => ({ available: true, info: { file_date: '2026-11-26T05:00:00Z' }, names });
  const run = (d, names, models) => resolveSourceList('recalls', facts(d, models), list(names), now, () => [], true);
  // Hyundai's Genesis Coupe beside the Genesis sedan; MINI's Cooper Convertible beside the Cooper hardtop; Isuzu's NPR-HD
  const coupe = run({ year: 2012, make: 'HYUNDAI', model: 'Genesis Coupe', body: 'Coupe', vtype: 'PASSENGER CAR' }, ['GENESIS', 'GENESIS COUPE', 'SONATA']);
  assert.deepEqual([coupe.match, coupe.names, coupe.general, coupe.siblings], ['exact', ['GENESIS COUPE'], [], ['GENESIS']]);
  const conv = run({ year: 2008, make: 'MINI', model: 'Cooper Convertible', body: 'Convertible/Cabriolet', vtype: 'PASSENGER CAR' }, ['COOPER', 'COOPER CONVERTIBLE']);
  assert.deepEqual([conv.names, conv.general, conv.siblings], [['COOPER CONVERTIBLE'], [], ['COOPER']]);
  const npr = run({ year: 2018, make: 'ISUZU', model: 'NPR-HD', body: 'Incomplete - Chassis Cab (Single Cab)', vtype: 'INCOMPLETE VEHICLE' }, ['NPR', 'NPR-HD']);
  assert.deepEqual([npr.names, npr.general, npr.siblings], [['NPR-HD'], [], ['NPR']]);
  // a weight series is not such a word: PROMASTER beside PROMASTER 2500 stays the general name of all its versions
  const pm = run({ year: 2019, make: 'RAM', model: 'Promaster 2500', body: 'Cargo Van', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }, ['PROMASTER', 'PROMASTER 2500']);
  assert.deepEqual([pm.names, pm.general], [['PROMASTER 2500'], ['PROMASTER']]);
  // nothing under the body name: the shorter name is the general name alone, as before (general_only)
  const only = run({ year: 2014, make: 'MINI', model: 'Cooper Convertible', body: 'Convertible/Cabriolet', vtype: 'PASSENGER CAR' }, ['COOPER', 'COOPER S']);
  assert.deepEqual([only.general, only.general_only], [['COOPER'], true]);
});

// MINI, with NHTSA's own name lists for the make and year (local copies, 2026-11-29) and vPIC's MINI models of the year.
const MINI_MODELS_2013 = ['Hardtop', 'Cooper Coupe', 'Countryman', 'Clubman', 'Cooper Convertible', 'Cooper Roadster', 'Paceman'];
// WMWZF3C54DT490832 and WMWZG3C55DT575983 (dealer listings), as decoded: 2013 MINI Clubman, Series Cooper and Cooper S.
const CLUBMAN_2013 = { year: 2013, make: 'MINI', model: 'Clubman', body: 'Hatchback/Liftback/Notchback', doors: 3, vtype: 'PASSENGER CAR',
  Series: 'Cooper', Series2: 'Shooting Brake Body Style' };
test('MINI: the plain model name (CLUBMAN, COUNTRYMAN) is the family of the names with series words before it, counted with them', async () => {
  const { resolveSourceList } = await import('../lib/source-names.mjs');
  const now = new Date('2026-11-27T00:00:00Z');
  const list = names => ({ available: true, info: { file_date: '2026-11-26T05:00:00Z' }, names });
  const cmp13 = ['CLUBMAN', 'COOPER', 'COOPER CLUBMAN', 'COOPER COUNTRYMAN', 'COOPER COUPE', 'COOPER ROADSTER', 'COOPER S', 'JCW', 'PACEMAN'];
  // 2013: 3 complaints under COOPER CLUBMAN, 13 under CLUBMAN (from Cooper, Cooper S and JCW Clubman VINs alike)
  for (const Series of ['Cooper', 'Cooper S']) {
    const r = resolveSourceList('complaints', facts({ ...CLUBMAN_2013, Series }, MINI_MODELS_2013), list(cmp13), now, () => [], true);
    assert.deepEqual([r.match, r.names, r.general, r.siblings], ['exact', ['COOPER CLUBMAN'], ['CLUBMAN'], undefined], Series);
  }
  const cmp12 = ['CLUBMAN', 'COOPER', 'COOPER COUNTRYMAN', 'COOPER COUPE', 'COOPER ROADSTER', 'COOPER S', 'COOPER S CLUBMAN', 'COOPER S CONVERTIBLE', 'COOPER S COUNTRYMAN', 'JCW'];
  const s12 = resolveSourceList('complaints', facts({ ...CLUBMAN_2013, year: 2012, Series: 'Cooper S' }, MINI_MODELS_2013), list(cmp12), now, () => [], true);
  assert.deepEqual([s12.names, s12.general], [['COOPER S CLUBMAN'], ['CLUBMAN']]);
  // 2025 Countryman, Series JCW ALL4: JCW COUNTRYMAN ALL4 and the plain COUNTRYMAN of every version
  const countryman = { year: 2025, make: 'MINI', model: 'Countryman', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', doors: 4,
    vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', Series: 'JCW ALL4' };
  const rec25 = ['COOPER', 'COOPER CONVERTIBLE', 'COOPER S', 'COUNTRYMAN', 'COUNTRYMAN S ALL4', 'COUNTRYMAN SE ALL4', 'JCW COUNTRYMAN ALL4'];
  const c25 = resolveSourceList('recalls', facts(countryman, ['Countryman', 'Hardtop', 'Cooper Convertible']), list(rec25), now, () => [], true);
  assert.deepEqual([c25.names, c25.general], [['JCW COUNTRYMAN ALL4'], ['COUNTRYMAN']]);
  // unchanged: the 2005 Cooper S Convertible counts COOPER S CONVERTIBLE only; COOPER (the hatch's name) stays related
  const conv05 = { year: 2005, make: 'MINI', model: 'Cooper Convertible', body: 'Convertible/Cabriolet', doors: 2, vtype: 'PASSENGER CAR', Series: 'Cooper S' };
  const c05 = resolveSourceList('complaints', facts(conv05, ['Cooper', 'Cooper Convertible']), list(['COOPER', 'COOPER CONVERTIBLE', 'COOPER S', 'COOPER S CONVERTIBLE']), now, () => [], true);
  assert.deepEqual([c05.names, c05.general, c05.siblings], [['COOPER S CONVERTIBLE'], [], ['COOPER']]);
  // the rule needs the make and vPIC's model name itself
  const f13 = facts(CLUBMAN_2013, MINI_MODELS_2013);
  assert.deepEqual(familyGeneral(f13, ['JCW CLUBMAN'], ['CLUBMAN', 'COUNTRYMAN', 'PACEMAN']), ['CLUBMAN']);
  const jeep = facts({ year: 2020, make: 'JEEP', model: 'Cherokee', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }, ['Cherokee', 'Grand Cherokee']);
  assert.deepEqual(familyGeneral(jeep, ['GRAND CHEROKEE'], ['CHEROKEE']), []);       // other makes: words before a model make another vehicle
});

test('MINI ratings: a name with another model\'s word rates that model (COOPER ROADSTER is not a Cooper Convertible); CONVERTIBLE from 2017', async () => {
  const { resolveSourceList } = await import('../lib/source-names.mjs');
  const now = new Date('2026-11-27T00:00:00Z');
  const list = names => ({ available: true, info: { file_date: '2026-11-26T05:00:00Z' }, names });
  const rate = (d, models, names, near = []) => resolveSourceList('ratings', facts(d, models), list(names), now, () => near, true);
  const conv = { make: 'MINI', model: 'Cooper Convertible', body: 'Convertible/Cabriolet', doors: 2, vtype: 'PASSENGER CAR', drive: 'FWD/Front-Wheel Drive' };
  // WMWZN3C53FT266750 (a dealer listing): 2015 Cooper Convertible, Series Cooper
  const rat15 = ['COOPER', 'COOPER CONVERTIBLE', 'COOPER COUNTRYMAN', 'COOPER HARDTOP', 'COOPER PACEMAN', 'COOPER ROADSTER', 'COOPER S', 'COOPER S COUNTRYMAN',
    'COOPER S COUNTRYMAN ALL4', 'COOPER S HARDTOP', 'COOPER S PACEMAN', 'COOPER S PACEMAN ALL4', 'COOPER S ROADSTER', 'JCW', 'JCW COUNTRYMAN', 'JCW PACEMAN', 'JCW ROADSTER'];
  const models15 = ['Hardtop', 'Cooper Convertible', 'Cooper Roadster', 'Cooper Coupe', 'Countryman', 'Paceman'];
  assert.deepEqual(rate({ ...conv, year: 2015, Series: 'Cooper' }, models15, rat15).names, ['COOPER CONVERTIBLE']);
  // WMWZN3C56ET266482 (a dealer listing): 2014 Cooper Convertible; NHTSA rated no Cooper Convertible for 2014, only the Roadster
  const rat14 = ['COOPER CLUBMAN', 'COOPER COUNTRYMAN', 'COOPER COUPE', 'COOPER HARDTOP', 'COOPER PACEMAN', 'COOPER ROADSTER', 'COOPER S CLUBMAN', 'COOPER S CONVERTIBLE',
    'COOPER S COUNTRYMAN', 'COOPER S COUNTRYMAN ALL4', 'COOPER S COUPE', 'COOPER S HARDTOP', 'COOPER S PACEMAN', 'COOPER S PACEMAN ALL4', 'COOPER S ROADSTER',
    'JCW CLUBMAN', 'JCW CONVERTIBLE', 'JCW COUNTRYMAN ALL4', 'JCW COUPE', 'JCW PACEMAN', 'JCW ROADSTER'];
  const r14 = rate({ ...conv, year: 2014, Series: 'Cooper' }, models15, rat14, ['COOPER ROADSTER', 'COOPER S ROADSTER']);
  assert.deepEqual([r14.match, r14.names], ['none', []]);
  // WMWSY3C50CT144710 (a dealer listing): 2012 Cooper Roadster, Series Cooper S, rated as COOPER S ROADSTER only
  const rat12 = ['COOPER CLUBMAN', 'COOPER CONVERTIBLE', 'COOPER COUNTRYMAN', 'COOPER HARDTOP', 'COOPER ROADSTER', 'COOPER S CLUBMAN', 'COOPER S CONVERTIBLE', 'COOPER S COUNTRYMAN',
    'COOPER S COUNTRYMAN ALL4', 'COOPER S HARDTOP', 'COOPER S ROADSTER', 'JCW CLUBMAN', 'JCW CONVERTIBLE', 'JCW COUPE', 'JCW HARDTOP', 'JCW ROADSTER'];
  const roadster = { year: 2012, make: 'MINI', model: 'Cooper Roadster', body: 'Convertible/Cabriolet', doors: 2, vtype: 'PASSENGER CAR', Series: 'Cooper S' };
  assert.deepEqual(rate(roadster, ['Cooper Convertible', 'Clubman', 'Hardtop', 'Countryman', 'Cooper Coupe', 'Cooper Roadster'], rat12).names, ['COOPER S ROADSTER']);
  // WMWWG5C34H3C68617 (a dealer listing): 2017 Cooper Convertible, rated as CONVERTIBLE (reviewed alias, ratings only, 2017 on)
  const c17 = { ...conv, year: 2017, Series: 'Cooper' };
  const r17 = rate(c17, ['Countryman', 'Cooper Convertible', 'Hardtop', 'Paceman', 'Clubman'], ['CLUBMAN', 'CLUBMAN ALL4', 'CONVERTIBLE', 'HARDTOP']);
  assert.deepEqual([r17.match, r17.names, r17.rule], ['exact', ['CONVERTIBLE'], 'alias']);
  assert.deepEqual(aliasesFor(facts(c17), 'recalls'), []);
  assert.deepEqual(aliasesFor(facts({ ...c17, year: 2016 }), 'ratings'), []);
});

test('general_only never counts the plain nameplate of a vPIC electric model name that other powertrains share', async () => {
  const { resolveSourceList } = await import('../lib/source-names.mjs');
  const now = new Date('2026-11-27T00:00:00Z');
  const list = names => ({ available: true, info: { file_date: '2026-11-26T05:00:00Z' }, names });
  const kona = { year: 2021, make: 'HYUNDAI', model: 'Kona Electric', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)',
    vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', fuel: 'Electric', ev: 'BEV (Battery Electric Vehicle)' };
  // vPIC also has a plain "Kona" that year (gasoline): KONA is shared, so "one of these", count unknown
  const shared = resolveSourceList('recalls', facts(kona, ['Kona', 'Kona Electric']), list(['KONA', 'SONATA']), now, () => [], true);
  assert.deepEqual([shared.match, shared.general_only, shared.general, shared.names], ['candidates', undefined, [], ['KONA']]);
  // without vPIC's model list: not counted either, and the answer says the list was not checked
  const unknownList = resolveSourceList('recalls', facts(kona, null), list(['KONA', 'SONATA']), now, () => [], true);
  assert.equal(unknownList.general_only, undefined);
  assert.ok(unknownList.unchecked?.includes('vpic_models'));
  // the nameplate is electric only (no plain vPIC model of that name): the general name alone, counted
  const own = resolveSourceList('recalls', facts(kona, ['Kona Electric']), list(['KONA', 'SONATA']), now, () => [], true);
  assert.deepEqual([own.general_only, own.general], [true, ['KONA']]);
});

test('scan: a body the source names apart only in the years either side is not counted under the body-less names (2023 GLC Coupe)', () => {
  // vPIC's "GLC-Class Coupe", trim GLC300 4MATIC, 2023: NHTSA lists only GLC 300 and GLC 300 4MATIC (the new SUV's name)
  // for 2023, and names the coupe apart from 2024 on (GLC 300 4MATIC COUPE)
  const glc = { year: 2023, make: 'MERCEDES-BENZ', model: 'GLC-Class Coupe', trim: 'GLC300 4MATIC', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)',
    vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', drive: 'AWD/All-Wheel Drive' };
  const y23 = ['AMG GLC43', 'GLC 300', 'GLC 300 4MATIC'];
  const near = ['GLC 300', 'GLC 300 4MATIC', 'GLC 300 4MATIC COUPE', 'AMG GLC43 4MATIC COUPE'];
  const r = resolveNames(facts(glc), y23, { source: "NHTSA's recall data", nearby: () => near });
  assert.deepEqual([r.match, r.names, r.rule, r.unknown.includes('body')], ['candidates', ['GLC 300', 'GLC 300 4MATIC'], 'body_apart', true]);
  assert.match(r.note, /names the coupe apart in the model years either side \(GLC 300 4MATIC COUPE\); for 2023 it lists this model only without the body word/);
  // years whose neighbours never name the body apart (2016-2022): the body-less names stand
  assert.equal(resolveNames(facts({ ...glc, year: 2021, trim: 'GLC300 4MATIC' }), ['GLC 300', 'AMG GLC43'], { nearby: () => ['GLC 300'] }).match, 'exact');
});

test('version name: a hybrid VIN takes the year\'s one hybrid name even when it has a length word (2025 4Runner: 4RUNNER I-FORCE MAX HYBRID)', () => {
  const runner = { year: 2025, make: 'TOYOTA', model: '4Runner', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)',
    ev: 'HEV (Hybrid Electric Vehicle) - Level Unknown', FuelTypeSecondary: 'Electric' };
  const r = resolveNames(facts(runner, ['4Runner', 'Tacoma', 'Tundra']), ['4RUNNER', '4RUNNER I-FORCE MAX HYBRID', 'TACOMA']);
  assert.deepEqual([r.match, r.names, r.general], ['exact', ['4RUNNER I-FORCE MAX HYBRID'], ['4RUNNER']]);
});

test('the long-version sibling needs the length word first: YUKON beside YUKON XL, not 4RUNNER beside 4RUNNER I-FORCE MAX HYBRID', async () => {
  const { resolveSourceList } = await import('../lib/source-names.mjs');
  const list = names => ({ available: true, info: { file_date: '2026-11-26T05:00:00Z' }, names });
  const now = new Date('2026-11-27T00:00:00Z');
  const runner = { year: 2025, make: 'TOYOTA', model: '4Runner', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)',
    ev: 'HEV (Hybrid Electric Vehicle) - Level Unknown', FuelTypeSecondary: 'Electric' };
  const r = resolveSourceList('complaints', facts(runner, ['4Runner', 'Tacoma']), list(['4RUNNER', '4RUNNER I-FORCE MAX HYBRID']), now, () => [], true);
  assert.deepEqual([r.names, r.general, r.siblings], [['4RUNNER I-FORCE MAX HYBRID'], ['4RUNNER'], undefined]);
  const xl = { year: 2024, make: 'GMC', model: 'Yukon XL', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' };
  const y = resolveSourceList('recalls', facts(xl, ['Yukon', 'Yukon XL']), list(['YUKON', 'YUKON XL']), now, () => [], true);
  assert.deepEqual([y.names, y.general, y.siblings], [['YUKON XL'], [], ['YUKON']]);
});

test('rating bodies: SUV, wagon and hatchback do not rule each other out; sedans, coupes and convertibles still do', () => {
  // vPIC calls the Crosstrek an SUV, NHTSA rates it as "SW"; the Golf R a hatchback, NHTSA a bare "4 DR"
  const crosstrek = facts({ year: 2026, make: 'SUBARU', model: 'Crosstrek', trim: 'Wilderness', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', drive: 'AWD/All-Wheel Drive' });
  const sw = readVariant('2026 SUBARU CROSSTREK WILDERNESS SW N/A AWD', crosstrek, { names: ['CROSSTREK'] });
  assert.deepEqual([sw.fits, exactVariant(sw)], [true, false]);
  const golf = facts({ year: 2027, make: 'VOLKSWAGEN', model: 'Golf R', body: 'Hatchback/Liftback/Notchback', doors: 4, vtype: 'PASSENGER CAR', drive: 'AWD/All-Wheel Drive' });
  const dr = readVariant('2027 VOLKSWAGEN GOLF R 4 DR ICE AWD', golf, { names: ['GOLF R'] });
  assert.deepEqual([dr.fits, exactVariant(dr)], [true, false]);
  // a hatchback VIN still takes the "5 HB" version as exact, and a sedan never the "5 HB"
  const hb = facts({ year: 2012, make: 'MAZDA', model: 'Mazda3', body: 'Hatchback/Liftback/Notchback', doors: 5, vtype: 'PASSENGER CAR', drive: 'FWD/Front-Wheel Drive' });
  assert.equal(exactVariant(readVariant('2012 Mazda Mazda3 5 HB FWD', hb, { names: ['MAZDA3'] })), true);
  const sedan = facts({ year: 2012, make: 'MAZDA', model: 'Mazda3', body: 'Sedan/Saloon', doors: 4, vtype: 'PASSENGER CAR', drive: 'FWD/Front-Wheel Drive' });
  assert.equal(readVariant('2012 Mazda Mazda3 5 HB FWD', sedan, { names: ['MAZDA3'] }).fits, false);
  assert.equal(readVariant('2026 SUBARU CROSSTREK SW N/A AWD', sedan, { names: ['CROSSTREK'] }).fits, false);
});

test('a missing reviewed aliases file is logged as an error, not silently switched off', () => {
  const logged = [], orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    assert.deepEqual(modelNameAliases('/nonexistent/model-name-aliases.json'), []);
    assert.equal(logged.length, 1);
    assert.match(logged[0], /model-name aliases could not be read \(\/nonexistent\/model-name-aliases\.json\).*renamed models are not matched/);
  } finally { console.error = orig; modelNameAliases(); }
  assert.ok(modelNameAliases().length > 0, 'the default file is read again');
});
