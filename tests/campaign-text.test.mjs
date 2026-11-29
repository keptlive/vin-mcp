import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { vinNameFacts } from '../lib/model-names.mjs';
import { resolveSourceList } from '../lib/source-names.mjs';
import { setAsideByText, namesVersion, labelFamily, textMentions, labelSet } from '../lib/campaign-text.mjs';
import { withCampaignText, withRelatedRecalls } from '../lib/reports.mjs';

// NHTSA's own campaign texts (tests/fixtures/nhtsa-campaign-texts.json, from the recall flat file).
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/nhtsa-campaign-texts.json', import.meta.url), 'utf8'));
const TEXT = FIXTURE.campaigns;
// Every name NHTSA files campaigns under for a make and year (the source list the report resolves a VIN among; the
// text check reads another of these names in a list as another vehicle).
const LABELS = (make, year) => FIXTURE.labels[`${make} ${year}`];
const MB = year => LABELS('MERCEDES-BENZ', year);
const NOW = new Date('2026-11-27T00:00:00Z');
const list = names => ({ available: true, info: { file_date: '2026-11-26T05:00:00Z' }, names });
function decode({ year, make, model, trim = null, series = null, body = null, vtype = null, drive = null, gvwr = null, cab = null }) {
  return { vehicle: { year, make, model, trim, body_class: body, vehicle_type: vtype }, engine: { fuel_type: 'Gasoline' }, transmission: { drive_type: drive },
    dimensions: { gvwr }, raw: { Series: series, Trim: trim, BodyCabType: cab, DriveType: drive, GVWR: gvwr } };
}
// The recall names of a decode as the report resolves them (lib/source-names.mjs), for a source list of `labels`.
// `filled`: fields a decode check filled in (the report's checked decode; the official decode is `d`).
const namesFor = (d, labels, filled = null) => resolveSourceList('recalls', { ...vinNameFacts(decode({ ...d, ...filled }), filled ? decode(d) : null), makeModels: [d.model] },
  list(labels), NOW, () => [], true);
const camp = (id, nhtsa_model, name_class = 'specific') => ({ campaign_number: id, summary: TEXT[id], nhtsa_model, name_class, report_received_date: id.slice(0, 2) });
const block = recalls => ({ available: true, count: recalls.length, recalls });
const asideIds = r => (r.set_aside?.recalls || []).map(x => x.campaign_number).sort();

// Decoded fields of dealer-listing VINs from the second review (2026-11-29).
// WDDKK6FF8HF359516: 2017 Mercedes-Benz E-Class, trim E400, Convertible/Cabriolet.
const E400_CABRIO = { year: 2017, make: 'MERCEDES-BENZ', model: 'E-Class', trim: 'E400', body: 'Convertible/Cabriolet', vtype: 'PASSENGER CAR', drive: 'RWD/Rear-Wheel Drive' };
// WDDZH6GB3JA483639: 2018 E-Class, trim E400-4M, Wagon, no drive type; the decode check fills in AWD from "4M"
// (NHTSA: E 400 4MATIC WAGON; general E 400, E 400 4MATIC).
const E400_WAGON = { year: 2018, make: 'MERCEDES-BENZ', model: 'E-Class', trim: 'E400-4M', body: 'Wagon', vtype: 'PASSENGER CAR' };
// WDDUG8FB9GA223619: 2016 S-Class, trim S550-4M, sedan, AWD filled in from "4M" (NHTSA: S550 4MATIC; general S550).
const S550 = { year: 2016, make: 'MERCEDES-BENZ', model: 'S-Class', trim: 'S550-4M', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' };
// 3C6TRVND5FE512498: 2015 Ram Promaster 1500, Cargo Van, TRUCK (NHTSA: PROMASTER only).
const PROMASTER_1500 = { year: 2015, make: 'RAM', model: 'Promaster 1500', body: 'Cargo Van', vtype: 'TRUCK', drive: 'FWD/Front-Wheel Drive', gvwr: 'Class 2G: 8,001 - 9,000 lb (3,629 - 4,082 kg)' };
// 3D6WU6CL8BG617999: 2011 Dodge Ram Chassis Cab, Series 4500, crew cab (NHTSA: RAM 4500; general RAM).
const RAM_4500 = { year: 2011, make: 'DODGE', model: 'Ram Chassis Cab', series: '4500', trim: 'DP4, DP9', body: 'Incomplete - Chassis Cab (Double Cab)', vtype: 'INCOMPLETE VEHICLE',
  drive: '4WD/4-Wheel Drive/4x4', gvwr: 'Class 4: 14,001 - 16,000 lb (6,350 - 7,257 kg)', cab: 'Crew/Super Crew/Crew Max' };
// 1GYS3HKJ3FR227864: 2015 Cadillac Escalade, trim ESV Luxury, SUV (NHTSA: ESCALADE ESV; ESCALADE related).
const ESV = { year: 2015, make: 'CADILLAC', model: 'Escalade', trim: 'ESV Luxury', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)', drive: '4x2' };

test('campaign text: a name with a body word after it, read word by word', () => {
  assert.equal(labelFamily('E 400 4MATIC'), 'E 400');
  assert.equal(labelFamily('RAM 4500'), 'RAM 4500');
  // C250 Coupe only (21V638000) for a C250 sedan; the E350 Cabrio is named, so an E350 convertible keeps it
  assert.deepEqual(setAsideByText(TEXT['21V638000'], 'C250', { bodies: ['sedan'], labels: MB(2014) })?.reason, "NHTSA's campaign text names the C250 Coupe only");
  assert.equal(setAsideByText(TEXT['21V638000'], 'E350', { bodies: ['convertible'], labels: MB(2014) }), null);
  // without the make's names, "C350 Coupe" in the list is a word the reader does not know: doubt, counted
  assert.equal(setAsideByText(TEXT['21V638000'], 'C250', { bodies: ['sedan'] }), null);
  // a bare mention ("2014 C250," in 19V010000) is the sedan too: counted
  assert.equal(setAsideByText(TEXT['19V010000'], 'C250', { bodies: ['sedan'] }), null);
  // Mercedes-Benz's four-door "CLA250 Coupe" is the CLA sedan (vPIC: Sedan): counted (21V197000)
  assert.equal(setAsideByText(TEXT['21V197000'], 'CLA250', { make: 'MERCEDES-BENZ', bodies: ['sedan'] }), null);
  // SUV, wagon and hatchback may be the same car in other words; so may pickup and chassis cab: never evidence
  assert.equal(setAsideByText('certain 2020 Outback Wagon vehicles', 'OUTBACK', { bodies: ['suv'] }), null);
  assert.equal(setAsideByText('certain 2011 Ram 3500 pickups', 'RAM', { bodies: ['chassis'] }), null);
  // a door count or an unknown word after the name: not plain evidence
  assert.equal(setAsideByText('certain 2014 Mazda3 5-door vehicles', 'MAZDA3', { bodies: ['sedan'] }), null);
  assert.equal(setAsideByText('certain 2016 C300 Coupe and C300 Sport vehicles', 'C300', { bodies: ['sedan'] }), null);
  // weight series: "Promaster 2500 and 3500" (19V333000) is not a 1500; "light duty pickup" (10V475000) not a 4500
  assert.deepEqual(setAsideByText(TEXT['19V333000'], 'PROMASTER', { bodies: ['van'], weight: 1 })?.reason, "NHTSA's campaign text names the Promaster 2500 and 3500 only");
  assert.equal(setAsideByText(TEXT['19V333000'], 'PROMASTER', { bodies: ['van'], weight: 2 }), null);
  assert.deepEqual(setAsideByText(TEXT['10V475000'], 'RAM', { bodies: ['chassis'], weight: 4 })?.basis, 'weight');
  assert.equal(setAsideByText(TEXT['10V475000'], 'RAM', { bodies: ['pickup'], weight: 1 }), null);
  // Known limit: NHTSA's body codes (D2, DJ, DS) say nothing the reader can check (10V474000): counted
  assert.equal(setAsideByText(TEXT['10V474000'], 'RAM', { bodies: ['chassis'], weight: 4 }), null);
  // "Silverado 1500" names the VIN's own series; "Silverado HD" alone would not
  assert.equal(setAsideByText(TEXT['14V007000'], 'SILVERADO', { bodies: ['pickup'], weight: 1 }), null);
  assert.equal(setAsideByText('certain 2015 Chevrolet Silverado HD vehicles', 'SILVERADO', { bodies: ['pickup'], weight: 1 })?.basis, 'weight');
  // the long version named in the text
  assert.equal(namesVersion(TEXT['14V007000'], ['ESCALADE ESV'], 2015)?.reason, "NHTSA's campaign text names the Escalade ESV (2015)");
  assert.equal(namesVersion(TEXT['14V007000'], ['ESCALADE ESV'], 2016), null);          // "2015 model year ... Escalade ESV"
  assert.equal(namesVersion(TEXT['14V007000'], ['YUKON XL'], 2015)?.named, 'Yukon XL');
  assert.equal(namesVersion(TEXT['18V586000'], ['ESCALADE ESV']), null);
  assert.equal(namesVersion('certain 2021 Jeep Grand Cherokee Laredo vehicles', ['GRAND CHEROKEE L']), null);
});

test('campaign text: a coupe, cabriolet or wagon campaign under a shared Mercedes-Benz name is set aside for the other bodies (second review)', () => {
  // NHTSA's own label lists for these model years (the recall file's names of the make and year).
  // 2017 E400 Cabriolet: 19V676000 and 17V114000 name the E400 only as the 4MATIC Wagon; 16V831000 and 19V010000 name
  // the E400 Convertible / Cabrio, so they count
  const cab = namesFor(E400_CABRIO, MB(2017));
  assert.deepEqual(cab.names, ['E400']);
  const c1 = withCampaignText(block(['19V676000', '17V114000', '16V831000', '19V010000'].map(id => camp(id, 'E400'))), null, cab).recalls;
  assert.deepEqual([c1.count, asideIds(c1)], [2, ['17V114000', '19V676000']]);
  assert.equal(c1.set_aside.recalls.find(r => r.campaign_number === '19V676000').text_check.reason, "NHTSA's campaign text names the E400 Wagon only");
  assert.deepEqual(c1.set_aside.recalls[0].text_check.result, 'set_aside');
  // 2018 E 400 4MATIC Wagon: the general names' coupe and cabriolet campaigns are set aside; "E400 4Matic," (18V515000)
  // and the wagon's own (19V676000, 26V216000) count
  const wagon = namesFor(E400_WAGON, MB(2018),
    { drive: 'AWD/All-Wheel Drive' });
  assert.deepEqual([wagon.names, wagon.general], [['E 400 4MATIC WAGON'], ['E 400', 'E 400 4MATIC']]);
  const gen = ['18V207000', '18V513000', '18V515000', '18V850000', '18V872000', '19V130000', '19V676000', '25V023000'].map(id => camp(id, 'E 400', 'general'));
  const w = withCampaignText({ ...block([camp('26V216000', 'E 400 4MATIC WAGON'), ...gen]), count_by_name: { specific: { names: ['E 400 4MATIC WAGON'], count: 1 }, general: { names: ['E 400', 'E 400 4MATIC'], count: 8 } } }, null, wagon).recalls;
  assert.deepEqual([w.count, w.recalls.map(r => r.campaign_number).sort(), asideIds(w)], [3, ['18V515000', '19V676000', '26V216000'], ['18V207000', '18V513000', '18V850000', '18V872000', '19V130000', '25V023000']]);
  assert.deepEqual([w.count_by_name.specific.count, w.count_by_name.general.count], [1, 2]);
  assert.equal(w.set_aside.recalls.find(r => r.campaign_number === '25V023000').text_check.reason, "NHTSA's campaign text names the E 400 Cabriolet and Coupe only");
  // 2016 S550 4MATIC sedan: the coupe and convertible campaigns under the general S550; 19V787000 and 23V854000 name
  // no S550 (a list elsewhere, "S-Class"): counted as today
  const s = namesFor(S550, MB(2016), { drive: 'AWD/All-Wheel Drive' });
  assert.deepEqual([s.names, s.general], [['S550 4MATIC'], ['S550']]);
  const s1 = withCampaignText(block(['16V760000', '16V829000', '19V787000', '23V854000'].map(id => camp(id, 'S550', 'general'))), null, s).recalls;
  assert.deepEqual([s1.count, asideIds(s1)], [2, ['16V760000', '16V829000']]);
  // sedans under NHTSA's pooled C 300, C250 and E350 labels (2019 and 2017 C 300, 2014 C250, 2012/2014 and 2007 E350)
  const sedan = (model, trim, year, labels) => namesFor({ year, make: 'MERCEDES-BENZ', model, trim, body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' }, labels);
  const c19 = sedan('C-Class', 'C300-4M', 2019, MB(2019));
  assert.deepEqual([c19.names, asideIds(withCampaignText(block([camp('18V839000', 'C 300')]), null, c19).recalls)], [['C 300'], ['18V839000']]);
  const c17 = sedan('C-Class', 'C300', 2017, MB(2017));
  assert.deepEqual(asideIds(withCampaignText(block(['19V130000', '18V456000', '18V207000', '18V850000', '17V114000'].map(id => camp(id, 'C 300'))), null, c17).recalls),
    ['18V207000', '18V456000', '19V130000']);
  const c250 = sedan('C-Class', 'C250', 2014, MB(2014));
  assert.deepEqual(asideIds(withCampaignText(block([camp('21V638000', 'C250'), camp('19V010000', 'C250')]), null, c250).recalls), ['21V638000']);
  // 19V010000 for the 2012 and 2014 E350 sedan: "E350 Coupe, SLS AMG Cabrio" lists a name NHTSA files under another make spelling
  // (MERCEDES BENZ SLS), a word the reader does not know: doubt, counted (it was set aside before review round 6)
  for (const [year, ids, aside] of [[2012, ['21V638000', '19V010000', '17V017000'], ['17V017000', '21V638000']],
    [2014, ['21V638000', '19V010000'], ['21V638000']], [2007, ['12V264000'], ['12V264000']]]) {
    const e = sedan('E-Class', year === 2007 ? 'E350 4 MATIC' : 'E350', year, MB(year));
    assert.deepEqual(asideIds(withCampaignText(block(ids.map(id => camp(id, 'E350'))), null, e).recalls), aside, `${year} E350`);
  }
  // the CLA250 "Coupe" is the CLA sedan (Mercedes-Benz's four-door coupe; vPIC: Sedan): counted (2014, 2016 and 2019 CLA)
  const cla = namesFor({ year: 2014, make: 'MERCEDES-BENZ', model: 'CLA-Class', trim: 'CLA250 4MATIC', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR' }, MB(2014));
  const k = withCampaignText(block([camp('21V197000', 'CLA250')]), null, cla).recalls;
  assert.deepEqual([k.count, k.set_aside], [1, undefined]);
  // a body the decode filled in (a decode check) is never used: the campaign counts as today
  const filled = { ...cab, text_facts: { ...cab.text_facts, bodies: [] } };
  assert.equal(withCampaignText(block([camp('19V676000', 'E400')]), null, filled).recalls.count, 1);
});

test('campaign text: a weight series the text leaves out is set aside (Promaster 1500, Ram 4500); NHTSA body codes are a known limit', () => {
  const pm = namesFor(PROMASTER_1500, ['PROMASTER', 'PROMASTER CITY']);
  assert.deepEqual([pm.general, pm.general_only, pm.text_facts.weight], [['PROMASTER'], true, 1]);
  const p = withCampaignText(block([camp('19V333000', 'PROMASTER', 'general')]), null, pm).recalls;
  assert.deepEqual([p.count, asideIds(p), p.set_aside.recalls[0].text_check.basis], [0, ['19V333000'], 'weight']);
  const ram = namesFor(RAM_4500, ['RAM', 'RAM 1500', 'RAM 2500', 'RAM 3500', 'RAM 4500', 'RAM 5500']);
  assert.deepEqual([ram.names, ram.general], [['RAM 4500'], ['RAM']]);
  const r = withCampaignText(block([camp('10V475000', 'RAM', 'general'), camp('10V474000', 'RAM', 'general')]), null, ram).recalls;
  assert.deepEqual([r.recalls.map(x => x.campaign_number), asideIds(r)], [['10V474000'], ['10V475000']]);
  // the count line says what is not counted and why
  const note = withRelatedRecalls(r, { available: true, count: 0, models: [] }, ram).count_note;
  assert.match(note, /Not counted: 1 campaign whose NHTSA text names only other versions \(the RAM Light Duty Pickup only; set_aside\)\./);
});

test('campaign text: a long version counts a campaign under its plain name when the text names it (2015 Escalade ESV: 6 -> 7)', () => {
  const esv = namesFor(ESV, ['ESCALADE', 'ESCALADE ESV']);
  assert.deepEqual([esv.names, esv.siblings, esv.text_facts.long_names, esv.text_facts.long_siblings], [['ESCALADE ESV'], ['ESCALADE'], ['ESCALADE ESV'], ['ESCALADE']]);
  const own = ['14V259000', '14V624000'].map(id => camp(id, 'ESCALADE ESV'));
  const related = { available: true, count: 3, models: [{ nhtsa_model: 'ESCALADE', match: 'plain_name', count: 3, recalls: ['14V007000', '18V586000', '19V645000'].map(id => ({ campaign_number: id, summary: TEXT[id] })) }] };
  const out = withCampaignText(block(own), related, esv);
  assert.equal(out.recalls.count, 3);
  const added = out.recalls.recalls.find(x => x.campaign_number === '14V007000');
  assert.deepEqual([added.name_class, added.nhtsa_model, added.text_check.reason], ['text', 'ESCALADE', "NHTSA's campaign text names the Escalade ESV (2015)"]);
  assert.deepEqual(out.recalls.count_by_name.text, { names: ['ESCALADE'], count: 1 });
  // "Cadillac Escalade" alone (18V586000, 19V645000): still related, not counted
  assert.deepEqual([out.related.count, out.related.models[0].recalls.map(x => x.campaign_number)], [2, ['18V586000', '19V645000']]);
  assert.equal(related.models[0].recalls.length, 3, 'the cached related answer is not changed');
  const line = withRelatedRecalls(out.recalls, out.related, esv).count_note;
  assert.match(line, /3 campaigns: 2 filed under ESCALADE ESV, 1 under ESCALADE whose text names this version\./);
  // older texts that name no model ("ON CERTAIN SPORT UTILITY VEHICLES"): nothing recovered (2004 Escalade EXT, Envoy XL)
  const ext = namesFor({ year: 2004, make: 'CADILLAC', model: 'Escalade', series: '1500 (1/2 ton)', trim: 'EXT', body: 'Sport Utility Vehicle (SUV)/Multipurpose Vehicle (MPV)', vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' }, ['ESCALADE', 'ESCALADE EXT', 'ESCALADE ESV']);
  const old = { available: true, count: 1, models: [{ nhtsa_model: 'ESCALADE', match: 'plain_name', count: 1, recalls: [{ campaign_number: '05V163000', summary: 'ON CERTAIN CREW CAB PICKUP TRUCKS AND SPORT UTILITY VEHICLES, THE 2ND ROW CENTER OCCUPANT SEAT BELT ROUTING MAY MAKE IT DIFFICULT' }] }] };
  assert.equal(withCampaignText(block([camp('14V259000', 'ESCALADE EXT')]), old, ext).recalls.count, 1);
});

test('campaign text: what the hand check of every set-aside campaign found (second review samples, 29 November 2026)', () => {
  const aside = (id, label, own) => setAsideByText(TEXT[id], label, own);
  // a list that goes on past a word the first reader stopped at: "E-350 Wagons, Extended Wagons, Cargo Vans" names
  // the cargo van (2012 E-350 and 2011 E-150 cargo vans, 14V426000)
  assert.equal(aside('14V426000', 'E-350', { bodies: ['van'], weight: 3 }), null);
  assert.equal(aside('14V426000', 'E-150', { bodies: ['van'], weight: 1 }), null);
  // "2019 F-150, Super Duty F-250, F-350": the Super Duty is the F-250's, the F-150 is named on its own (22V252000)
  assert.equal(aside('22V252000', 'F-150', { bodies: ['pickup'], weight: 1 }), null);
  // "Ram Promaster vans and 1500 pickups": every Promaster van; the 1500 is the Ram pickup's (2020 Promaster 3500, 20V374000)
  assert.equal(aside('20V374000', 'PROMASTER', { bodies: ['van'], weight: 3 }), null);
  assert.equal(aside('20V374000', 'PROMASTER', { bodies: ['chassis'], weight: 3 }), null);
  // "Elantra sedan, coupe and GT vehicles": GT is the hatchback, a list item the reader does not know (17V769000)
  assert.equal(aside('17V769000', 'ELANTRA', { bodies: ['hatchback'] }), null);
  // "conversion vans built on Ford E150, E250, and E350 chassis": the platform, not a body (2008-2009 E-350 vans, 10V243000)
  assert.equal(aside('10V243000', 'E-350', { bodies: ['van'], weight: 3 }), null);
  // "Chevrolet Express and GMC Savana vans" may include the cutaway (2025 Savana 3500 cutaway, 25V087000)
  assert.equal(aside('25V087000', 'SAVANA', { bodies: ['chassis'], weight: 3 }), null);
  // still set aside: a Promaster chassis-cab campaign for a complete van (22V947000), Silverado 1500 campaigns for a
  // 2015 Silverado 2500 (16V209000), the Yukon XL Heavy Duty's for a 1/2-ton Yukon XL (12V112000)
  assert.equal(aside('22V947000', 'PROMASTER', { bodies: ['van'], weight: 3 })?.reason, "NHTSA's campaign text names the Promaster Chassis Cab only");
  assert.equal(aside('16V209000', 'SILVERADO', { bodies: ['pickup'], weight: 2 })?.reason, "NHTSA's campaign text names the Silverado 1500 only");
  assert.equal(aside('12V112000', 'YUKON XL', { bodies: ['suv'], weight: 1 })?.reason, "NHTSA's campaign text names the YUKON XL Heavy Duty only");
  assert.equal(aside('15V088000', 'E400', { make: 'MERCEDES-BENZ', bodies: ['coupe'], labels: MB(2015) })?.reason, "NHTSA's campaign text names the E400 Sedan only");
  assert.equal(aside('17V241000', 'E400', { make: 'MERCEDES-BENZ', bodies: ['convertible'], labels: MB(2016) })?.reason, "NHTSA's campaign text names the E400 Coupe only");
  // a long version counted by text only for the model years the text gives it: "2024 Jeep Grand Cherokee L" (26V413000)
  // is a 2024's, not a 2023's; "2023-2025 Jeep Grand Cherokee L" (26V328000) is not a 2026's; "2023 Jeep Gladiator,
  // Jeep Grand Cherokee, Jeep Grand Cherokee L" (24V199000) is a 2023's
  assert.equal(namesVersion(TEXT['26V413000'], ['GRAND CHEROKEE L'], 2024)?.reason, "NHTSA's campaign text names the Grand Cherokee L (2024)");
  assert.equal(namesVersion(TEXT['26V413000'], ['GRAND CHEROKEE L'], 2023), null);
  assert.equal(namesVersion(TEXT['26V328000'], ['GRAND CHEROKEE L'], 2026), null);
  assert.equal(namesVersion(TEXT['26V328000'], ['GRAND CHEROKEE L'], 2024)?.named, 'Grand Cherokee L');
  assert.equal(namesVersion(TEXT['24V199000'], ['GRAND CHEROKEE L'], 2023)?.reason, "NHTSA's campaign text names the Grand Cherokee L (2023)");
});

// Decoded fields of dealer-listing VINs from the third review (2026-11-29).
// 1GD9G5B64A1107545 and 1GD9G5B62A1109374: 2010 GMC Savana, Series 4500 Cutaway (NHTSA: SAVANA).
const SAVANA_4500 = { year: 2010, make: 'GMC', model: 'Savana', series: '4500 Cutaway', body: 'Incomplete - Cutaway', vtype: 'INCOMPLETE VEHICLE',
  drive: 'RWD/Rear-Wheel Drive', gvwr: 'Class 4: 14,001 - 16,000 lb (6,350 - 7,258 kg)' };
// 3D6WD76L69G529996: 2009 Dodge Ram Chassis Cab, Series 5500, single cab (NHTSA: RAM 5500; general RAM).
const RAM_5500 = { year: 2009, make: 'DODGE', model: 'Ram Chassis Cab', series: '5500', body: 'Incomplete - Chassis Cab (Single Cab)', vtype: 'INCOMPLETE VEHICLE',
  drive: '4WD/4-Wheel Drive/4x4', gvwr: 'Class 5: 16,001 - 19,500 lb (7,258 - 8,845 kg)' };
// 4JGED6EB4GA017519 and 4JGED6EB4GA040895: 2016 Mercedes-Benz GLE-Class, trim GLE450 (the GLE450 AMG Coupe), body SUV.
const GLE450_COUPE = { year: 2016, make: 'MERCEDES-BENZ', model: 'GLE-Class', trim: 'GLE450', body: 'Sport Utility Vehicle [SUV]/Multipurpose Vehicle [MPV]',
  vtype: 'MULTIPURPOSE PASSENGER VEHICLE (MPV)' };
// JN1CV6APXBM502056: 2011 Infiniti G37 sedan (NHTSA: G37).
const G37_SEDAN = { year: 2011, make: 'INFINITI', model: 'G37', body: 'Sedan/Saloon', vtype: 'PASSENGER CAR', drive: '4x2' };

test('campaign text: a list item that does not plainly go on with the list is doubt, so the campaign counts (third review)', () => {
  const aside = (id, label, own) => setAsideByText(TEXT[id], label, own);
  // "2010 Chevrolet Express and GMC Savana vans 2500, 3500 and 4500 series": the 4500 cutaways count (both VINs above);
  // a 1500 van is still set aside, and the reason names all three series
  const sav = namesFor(SAVANA_4500, LABELS('GMC', 2010));
  const s = withCampaignText(block([camp('10V138000', 'SAVANA')]), null, sav).recalls;
  assert.deepEqual([s.count, s.set_aside], [1, undefined]);
  assert.equal(aside('10V138000', 'SAVANA', { make: 'GMC', bodies: ['van'], weight: 1, labels: LABELS('GMC', 2010) })?.reason,
    "NHTSA's campaign text names the SAVANA 2500, 3500 and 4500 Vans only");
  // "Ram 2500/3500 pickup trucks heavy duty cab chassis": "3500 pickup" mixes a series and a body; the 5500 chassis cab counts
  const ram = namesFor(RAM_5500, LABELS('DODGE', 2009));
  assert.deepEqual([ram.names, ram.general], [['RAM 5500'], ['RAM']]);
  const r = withCampaignText(block([camp('09V078000', 'RAM', 'general')]), null, ram).recalls;
  assert.deepEqual([r.count, r.set_aside], [1, undefined]);
  // "Sterling Bullet 4500 and 5500 cab chassis" (16V880000): both series count
  for (const weight of [4, 5]) assert.equal(aside('16V880000', 'BULLET', { make: 'STERLING', bodies: ['chassis'], weight, labels: LABELS('STERLING', 2009) }), null, `Bullet ${weight}500`);
  // "Murcielago Coupes and Roadsters fitted with ...": the roadster counts; the reason for any other body names both
  for (const bodies of [['convertible'], ['coupe']]) assert.equal(aside('13V470000', 'MURCIELAGO', { make: 'LAMBORGHINI', bodies, labels: LABELS('LAMBORGHINI', 2008) }), null);
  assert.equal(aside('13V470000', 'MURCIELAGO', { make: 'LAMBORGHINI', bodies: ['sedan'], labels: LABELS('LAMBORGHINI', 2008) })?.reason,
    "NHTSA's campaign text names the Murcielago Coupes and Roadsters only");
  // BMW E46 air bags (14V428000): "325i sedans, coupes, convertibles, and Sport Wagons", "325xi sedans and Sports
  // Wagons", "2000 323i sedans, coupes, convertibles, and Sports Wagons": the wagons count
  assert.equal(aside('14V428000', '325I', { make: 'BMW', bodies: ['wagon'], labels: LABELS('BMW', 2004) }), null);
  assert.equal(aside('14V428000', '325XI', { make: 'BMW', bodies: ['wagon'], labels: LABELS('BMW', 2004) }), null);
  assert.equal(aside('14V428000', '323I', { make: 'BMW', bodies: ['wagon'], labels: LABELS('BMW', 2000) }), null);
  // ... while "2001-2006 330i sedans, coupes, and convertibles" is read in full, three items; a 330i wagon still counts:
  // "Sport Wagons" elsewhere in the text follows a word the reader does not know
  const m330 = textMentions(TEXT['14V428000'], '330I', labelSet(LABELS('BMW', 2004)));
  assert.deepEqual(m330.map(m => [[...m.bodies.keys()], m.items, m.doubt]), [[['sedan', 'coupe', 'convertible'], 3, false]]);
  assert.equal(aside('14V428000', '330I', { make: 'BMW', bodies: ['wagon'], labels: LABELS('BMW', 2004) }), null);
  // another of the make's NHTSA names ends a list plainly ("C300 4Matic Cabriolet, C43 AMG 4Matic Cabriolet": NHTSA's
  // AMG C43); a name the reader does not know is doubt (without the make's names, "C350 Coupe")
  assert.equal(aside('18V207000', 'C 300', { make: 'MERCEDES-BENZ', bodies: ['sedan'], labels: MB(2017) })?.basis, 'body');
  assert.equal(aside('18V207000', 'C 300', { make: 'MERCEDES-BENZ', bodies: ['sedan'] }), null);
  // the VIN's own body elsewhere in the text is doubt unless it belongs to another of the make's names: in 16V363000
  // every "Sedan" is a C300's, C350's or C63 AMG's ("C300 4-Matic Sedan", "C63 AMG Sedan": NHTSA's AMG C63), so a 2011
  // E350 sedan is still set aside; a text that says "Gran Coupe" after a word the reader does not know is doubt
  assert.equal(aside('16V363000', 'E350', { make: 'MERCEDES-BENZ', bodies: ['sedan'], labels: MB(2011) })?.reason,
    "NHTSA's campaign text names the E350 Coupe and Convertible only");
  assert.equal(setAsideByText('certain 2022 M440i Convertible and 228i xDrive Gran Coupe vehicles', 'M440I', { make: 'BMW', bodies: ['coupe'], labels: ['M440I', '228I'] }), null);
  assert.equal(setAsideByText('certain 2022 M440i Convertible and 228i xDrive Coupe vehicles', 'M440I', { make: 'BMW', bodies: ['coupe'], labels: ['M440I', '228I'] })?.basis, 'body');
});

test('campaign text: a coupe-shaped SUV is never set aside for a coupe campaign (2016 GLE450 Coupe, third review)', () => {
  const gle = namesFor(GLE450_COUPE, MB(2016));
  assert.deepEqual(gle.names, ['GLE450']);
  const ids = ['15V709000', '16V440000', '17V081000', '18V272000', '21V197000'];
  const g = withCampaignText(block(ids.map(id => camp(id, 'GLE450'))), null, gle).recalls;
  assert.deepEqual([g.count, g.set_aside], [5, undefined]);
  // SUV against coupe alone is never evidence, either way
  assert.equal(setAsideByText('certain 2020 GLE450 SUV vehicles', 'GLE450', { make: 'MERCEDES-BENZ', bodies: ['coupe'] }), null);
});

test('campaign text: a zero with campaigns set aside (2011 G37 sedan, 11V538000 names the G37 Coupe only)', () => {
  const g37 = namesFor(G37_SEDAN, LABELS('INFINITI', 2011));
  const r = withCampaignText(block([camp('11V538000', 'G37')]), null, g37).recalls;
  assert.deepEqual([r.count, asideIds(r), r.set_aside.recalls[0].text_check.reason], [0, ['11V538000'], "NHTSA's campaign text names the G37 Coupe only"]);
});

test('campaign text: a long version counted by text only for its own model years, never when negated or inside a longer name', () => {
  // "2020 and 2023" is two model years, not 2020 through 2023
  const two = 'FCA US LLC is recalling certain 2020 and 2023 Jeep Grand Cherokee L vehicles.';
  assert.equal(namesVersion(two, ['GRAND CHEROKEE L'], 2021), null);
  assert.equal(namesVersion(two, ['GRAND CHEROKEE L'], 2023)?.reason, "NHTSA's campaign text names the Grand Cherokee L (2020, 2023)");
  assert.equal(namesVersion('certain 2021, 2022, and 2023 Jeep Grand Cherokee L vehicles.', ['GRAND CHEROKEE L'], 2022)?.reason,
    "NHTSA's campaign text names the Grand Cherokee L (2021-2023)");
  assert.equal(namesVersion('certain 2015 through 2017 Cadillac Escalade ESV vehicles.', ['ESCALADE ESV'], 2016)?.named, 'Escalade ESV');
  // a negated mention does not count
  assert.equal(namesVersion('FCA US LLC is recalling certain 2022 Jeep Grand Cherokee vehicles. Grand Cherokee L vehicles are not affected.', ['GRAND CHEROKEE L'], 2022), null);
  assert.equal(namesVersion('certain 2022 Jeep Grand Cherokee vehicles, excluding the Grand Cherokee L.', ['GRAND CHEROKEE L'], 2022), null);
  assert.equal(namesVersion('certain 2022 Jeep Grand Cherokee vehicles, but not the 2022 Grand Cherokee L.', ['GRAND CHEROKEE L'], 2022), null);
  assert.equal(namesVersion('certain 2022 Jeep Grand Cherokee vehicles; this does not include the Grand Cherokee L.', ['GRAND CHEROKEE L'], 2022), null);
  // a "not" that only narrows the vehicles, or one in the next sentence, negates nothing: 21V797000 ("2021 Jeep Grand
  // Cherokee L vehicles not equipped with automatic high beams") and 14V152000 ("model year 2015 Yukon and Yukon XL
  // vehicles equipped with ... (feature code MYC).  The subject vehicles may have a ... line that is not securely seated")
  assert.equal(namesVersion(TEXT['21V797000'], ['GRAND CHEROKEE L'], 2021)?.reason, "NHTSA's campaign text names the Grand Cherokee L (2021)");
  assert.equal(namesVersion(TEXT['14V152000'], ['YUKON XL'], 2015)?.reason, "NHTSA's campaign text names the Yukon XL (2015)");
  // years the text takes out after the name
  assert.equal(namesVersion('certain 2021-2023 Jeep Grand Cherokee L vehicles, except 2022 models.', ['GRAND CHEROKEE L'], 2022), null);
  assert.equal(namesVersion('certain 2021-2023 Jeep Grand Cherokee L vehicles, except 2022 models.', ['GRAND CHEROKEE L'], 2023)?.reason,
    "NHTSA's campaign text names the Grand Cherokee L (2021, 2023)");
  // "Wagoneer L" inside "Grand Wagoneer L" is the Grand Wagoneer L's
  assert.equal(namesVersion('FCA US LLC is recalling certain 2023 Jeep Wagoneer and Grand Wagoneer L vehicles.', ['WAGONEER L'], 2023), null);
  assert.equal(namesVersion('FCA US LLC is recalling certain 2023 Jeep Wagoneer L and Grand Wagoneer L vehicles.', ['WAGONEER L'], 2023)?.named, 'Wagoneer L');
});
