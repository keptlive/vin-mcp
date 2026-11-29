/**
 * Which of a data source's model names a decoded VIN pins down (pure functions, no I/O).
 *
 * The report decodes a VIN with NHTSA's vPIC and then looks up recalls, complaints, 5-Star ratings, fuel economy and
 * prices by make + model + year. vPIC's model name often differs from the name the other source files the same vehicle
 * under: vPIC "Silverado" + Series "1500" is NHTSA's "SILVERADO 1500"; vPIC "F-150" with a SuperCab is NHTSA's
 * 2015 rating model "F-150 SUPERCAB"; vPIC "Golf GTI" is EPA's "GTI". Matching on the decoded name alone then finds
 * nothing for very common vehicles. This module resolves the decoded vehicle to each source's own names using the
 * other fields the VIN gives.
 *
 * A source name (label) is read as: [make words] + the decoded model name (in some spelling) + qualifiers. Each
 * qualifier is classified by a small vocabulary that mirrors vPIC's own value names (BodyCabType "Extra/Super/Quad/
 * Double/King/Extended", DriveType, ElectrificationLevel, BodyClass, Doors, GVWR class) and checked against the VIN:
 *   pinned        the VIN states it (Series "1500" pins "1500"; BodyCabType "Crew/Super Crew/Crew Max" pins "SUPER CREW";
 *                 ElectrificationLevel "Strong HEV" pins "HYBRID"; a word of the VIN's Series/Trim pins that word);
 *   contradicted  the VIN states something else (a 1500 is not a "2500"; a gasoline car is not an "EV");
 *   unknown       the VIN does not say (no cab in the decode; hybrid or not is not stated).
 * Then, per source:
 *   exact        names whose every qualifier is pinned; the most specific win ("SILVERADO 1500" over a plain
 *                "SILVERADO"; "CR-V HYBRID" over "CR-V" for a hybrid). A plain name passed over this way is returned
 *                as `general` (its data stays "related, may or may not apply");
 *   candidates   no exact name, but names that differ only in what the VIN does not say (cab, drive, powertrain,
 *                body, doors, weight series, NHTSA's "early/later release"): "one of these", with what is unknown;
 *   none         neither: the caller keeps the decoded name (and its related-name search).
 * A trim vPIC gives as a list of possible trims ("Carrera S / Carrera 4S") is resolved per trim: the same names for
 * all stand, different names are candidates with the trim unknown.
 * A name with a word the VIN does not pin and the vocabulary does not know ("EXPLORER POLICE INTERCEPT") is never
 * exact or a candidate. Names reached only through the reviewed alias file (data-src/model-name-aliases.json: renamed
 * models such as Supra -> GR Supra) are exact and say so.
 *
 * Measured on 5,000 VINs of US dealer listings, before -> after, with a hold-out half: see docs/model-names.md.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { vinPowertrain } from './fueleconomy-match.mjs';

export const MODEL_NAME_ALIASES_FILE = fileURLToPath(new URL('../data-src/model-name-aliases.json', import.meta.url));

const up = v => String(v ?? '').toUpperCase();
export const compact = v => up(v).replace(/[^A-Z0-9]/g, '');
/**
 * Letters-and-digits runs: "F-150 (SUPER CREW) GAS" -> F, 150, SUPER, CREW, GAS. A "+" stays on its word: Mercedes'
 * "EQS 450+" (rear drive) is another version than "EQS 450 4MATIC", and "450h+" is not "450h".
 */
export const tokens = v => up(v).match(/[A-Z0-9]+\+?/g) || [];

// ---- vocabulary: compact phrase -> [dimension, value] ----
const VOCAB = new Map();
const add = (dim, val, ...phrases) => phrases.forEach(p => VOCAB.set(p, [dim, val]));
add('cab', 'regular', 'REGULARCAB', 'REGCAB', 'STANDARDCAB', 'SINGLECAB');
add('cab', 'extended', 'SUPERCAB', 'EXTENDEDCAB', 'EXTCAB', 'QUADCAB', 'DOUBLECAB', 'KINGCAB', 'ACCESSCAB', 'EXTRACAB', 'CLUBCAB', 'XTRACAB');
add('cab', 'crew', 'CREWCAB', 'SUPERCREW', 'SUPERCREWCAB', 'CREWMAX', 'CREW');
add('cab', 'mega', 'MEGACAB');
add('drive', 'two', '2WD', '4X2');
add('drive', 'all', '4WD', '4X4', 'AWD', '4MATIC', 'XDRIVE', 'QUATTRO', '4MOTION', 'ALLWHEELDRIVE');
add('drive', 'front', 'FWD');
add('drive', 'rear', 'RWD', 'SDRIVE');
add('power', 'phev', 'PLUGINHYBRID', 'PHEV', 'PLUGIN', 'ENERGI', '4XE');
add('power', 'hev', 'HYBRID', 'HEV', 'FHEV');
add('power', 'ev', 'BEV', 'EV', 'ELECTRIC');
add('power', 'gas', 'GAS', 'GASOLINE');
add('power', 'diesel', 'DIESEL', 'ECODIESEL');
add('body', 'sedan', 'SEDAN');
add('body', 'coupe', 'COUPE');
add('body', 'convertible', 'CONVERTIBLE', 'CABRIOLET', 'ROADSTER');
add('body', 'hatchback', 'HATCHBACK');
add('body', 'wagon', 'WAGON', 'SPORTWAGEN');
add('body', 'suv', 'SUV');
add('body', 'chassis', 'CHASSISCAB', 'CABCHASSIS', 'CHASSIS', 'CUTAWAY');
for (const n of [2, 3, 4, 5]) add('doors', n, `${n}DOOR`, `${n}DOORS`, `${n}DR`);
// Long-wheelbase versions vPIC names as models of their own ("Navigator L", "Expedition MAX", "Yukon XL", "Escalade ESV").
add('length', 'long', 'L', 'EL', 'XL', 'MAX', 'ESV', 'LWB', 'EXT');
add('weight', 1, '1500', '150');
add('weight', 2, '2500', '250');
add('weight', 3, '3500', '350');
add('weight', 4, '4500', '450');
add('weight', 5, '5500', '550');
add('weight', 6, '6500');
add('duty', 'hd', 'HD', 'HEAVYDUTY');
add('duty', 'sd', 'SD', 'SUPERDUTY');
add('release', 'early', 'EARLYRELEASE');
add('release', 'later', 'LATERRELEASE');
add('generation', 'classic', 'CLASSIC');
add('steering', 'right', 'RHD');
// Words vPIC adds to a model name that the sources leave out ("Kicks MPV"); never qualifiers of a source name.
const NAME_SUFFIX_WORDS = new Set(['MPV', 'SUV', 'CUV']);
// Family words of vPIC model names ("C-Class", "3 Series"): the source names the model number instead ("C 300").
const FAMILY_WORDS = new Set(['CLASS', 'SERIES']);
// Dimensions a VIN decode can leave unstated: names that differ only here are "one of these" candidates.
export const VARIANT_DIMS = new Set(['cab', 'drive', 'power', 'body', 'doors', 'weight', 'duty', 'release', 'generation']);
export const UNKNOWN_TEXT = {
  cab: 'the cab', drive: 'the drive', power: 'the powertrain (hybrid, plug-in or not)', body: 'the body style', doors: 'the number of doors',
  weight: 'the weight series (1500/2500/3500)', duty: 'the duty rating', release: "which of NHTSA's production releases it is", generation: 'the generation',
  trim: 'the trim', model: 'the model', name: "which of the vehicles sharing that name it is",
  equipment: 'the rated equipment (such as side air bags)', other: 'the version NHTSA names', length: 'the length',
};

/**
 * Tokens split where letters meet digits, except vocabulary words ("4MATIC", "4X4", "2DR", "1500"): "GLE350" -> GLE, 350;
 * "C40BEV" -> C, 40, BEV; "500h" -> 500, H. Source names and VIN text then line up however they are spaced.
 */
export const nameTokens = v => tokens(v).flatMap(t => VOCAB.has(t) || VOCAB.has(t.replace(/\+$/, '')) ? [t] : t.match(/[A-Z]+\+?|[0-9]+\+?/g));

/** The vocabulary entry of a compact phrase; a drive word may carry Mercedes-AMG's "+" ("4MATIC+"). */
function vocabOf(c) {
  if (VOCAB.has(c)) return VOCAB.get(c);
  const base = c.endsWith('+') ? VOCAB.get(c.slice(0, -1)) : null;
  return base?.[0] === 'drive' ? base : null;
}

/** Classify the tokens of a name part into vocabulary phrases (longest first) and other words. */
export function classify(toks, offset = 0) {
  const out = [];
  for (let i = 0; i < toks.length;) {
    let hit = null;
    for (let n = Math.min(3, toks.length - i); n >= 1 && !hit; n--) {
      const c = toks.slice(i, i + n).join(''), v = vocabOf(c);
      if (v) hit = { n, c, raw: toks.slice(i, i + n).join(' '), dim: v[0], val: v[1], i: offset + i };
    }
    if (hit) { out.push(hit); i += hit.n; } else { out.push({ n: 1, c: toks[i], raw: toks[i], dim: 'other', val: toks[i], i: offset + i }); i += 1; }
  }
  return out;
}

/**
 * vPIC gives a trim the VIN does not pin as a list of the possible trims: "Carrera S / Carrera 4S", "LX, LXS",
 * "SX; X-Line SX". Returns those alternatives, or [] for one trim. A slash between single characters ("R/T", "E/S",
 * "1/2") and "w/" belong to one trim.
 */
export function trimAlternatives(trim) {
  const t = String(trim || '').replace(/\b([A-Za-z0-9])\/([A-Za-z0-9])\b/g, '$1\u0001$2').replace(/\bw\//gi, 'w\u0001');
  let parts = [...new Set(t.split(/[,;/]/).map(p => p.replace(/\u0001/g, '/').trim()).filter(p => tokens(p).length))];
  // A model number leading the list belongs to every trim of it when the others name none: "450e Luxury/Premium".
  const lead = parts.length > 1 && /\d/.test(tokens(parts[0])[0] || '') ? parts[0].split(/\s+/)[0] : null;
  if (lead && parts.slice(1).every(p => !tokens(p).some(w => /\d/.test(w)))) parts = [parts[0], ...parts.slice(1).map(p => `${lead} ${p}`)];
  return parts.length > 1 ? parts : [];
}

// ---- facts the VIN gives ----

const cabOf = text => {
  const t = up(text);
  if (!t || /NOT APPLICABLE|MDHD/.test(t)) return null;
  if (/^REGULAR/.test(t)) return 'regular';
  if (/^EXTRA\/SUPER\/QUAD/.test(t)) return 'extended';
  if (/^CREW\/SUPER CREW/.test(t)) return 'crew';
  if (/^MEGA/.test(t)) return 'mega';
  for (const part of classify(tokens(t))) if (part.dim === 'cab') return part.val;
  return null;
};
const driveOf = d => {
  const t = String(d || '');
  if (!t || /2WD\s*\/\s*4WD|4WD\s*\/\s*2WD/i.test(t)) return null;
  if (/4WD|AWD|4x4|all.wheel|4-wheel/i.test(t)) return 'all';
  if (/FWD|front/i.test(t)) return 'front';
  if (/RWD|rear/i.test(t)) return 'rear';
  if (/4x2|2WD/i.test(t)) return 'two';
  return null;
};
const bodyOf = b => {
  const t = String(b || '');
  if (!t) return null;
  if (/chassis|cutaway/i.test(t)) return 'chassis';
  if (/pickup/i.test(t)) return 'pickup';
  if (/convertible|cabrio|roadster/i.test(t)) return 'convertible';
  if (/coupe/i.test(t)) return 'coupe';
  if (/hatchback|liftback/i.test(t)) return 'hatchback';
  if (/sedan|saloon/i.test(t)) return 'sedan';
  if (/wagon/i.test(t)) return 'wagon';
  if (/sport utility|SUV|MPV|crossover/i.test(t)) return 'suv';
  if (/van/i.test(t)) return 'van';
  return null;
};
/** GVWR class letter/number -> light (<= 8,000 lb, classes 1-2G), heavy (class 3+, over 10,000 lb), else null. */
const gvwrDuty = g => {
  const m = String(g || '').match(/Class\s*(\d)([A-H])?/i);
  if (!m) return null;
  const n = Number(m[1]), letter = up(m[2] || '');
  if (n === 1 || (n === 2 && letter && letter < 'H')) return 'light';
  if (n >= 3) return 'heavy';
  return null;
};
const WEIGHT_TEXT = [[/\b1\/2\s*TON\b/, 1], [/\b3\/4\s*TON\b/, 2], [/(^|[^/\d])1\s*TON\b/, 3]];

/**
 * vPIC gives a model it cannot tell apart from the VIN as both names: "Caravan/Grand Caravan". Returns the names, or []
 * for one model ("C/K Pickup", a slash between single letters, is one name).
 */
export function modelAlternatives(model) {
  const parts = String(model || '').replace(/\b([A-Za-z0-9])\/([A-Za-z0-9])\b/g, '$1\u0001$2').split('/')
    .map(p => p.replace(/\u0001/g, '/').trim()).filter(p => tokens(p).length);
  return parts.length > 1 ? [...new Set(parts)] : [];
}

/**
 * Facts for name resolution from a parsed decode ({vehicle, engine, transmission, dimensions, raw}). With `official`
 * (the decode before mcp.vin's decode checks), a drive or powertrain the checks filled in or changed is marked in
 * `checked` ({drive: true, power: true}): a name it pins says so ("4MATIC (the drive mcp.vin's decode checks give;
 * vPIC's decode gives none)"), it is never presented as the VIN's own.
 */
export function vinNameFacts(decoded, official = null) {
  const v = decoded?.vehicle || {}, raw = decoded?.raw || {}, e = decoded?.engine || {};
  const fields = { series: raw.Series, series2: raw.Series2, trim: v.trim ?? raw.Trim, trim2: raw.Trim2 };
  const text = Object.entries(fields).filter(([, x]) => x && String(x).trim()).map(([k, x]) => ({ field: k, text: String(x).trim() }));
  const textTokens = new Map(), wholeTokens = new Set(), wordPieces = new Map(), textRuns = new Set();
  // Whole words and their parts split at digits ("GLE350" gives GLE and 350; "500h" gives 500 and H; "4MATIC" stays whole).
  // A one-character or number part pins a source name's word only with the word's other parts (piecesInLabel).
  for (const f of text) {
    for (const t of [...tokens(f.text), ...nameTokens(f.text)]) if (!textTokens.has(t)) textTokens.set(t, f.field);
    for (const w of tokens(f.text)) {
      wholeTokens.add(w);
      const pieces = nameTokens(w);
      if (pieces.length > 1) for (const p of pieces) wordPieces.set(p, [...(wordPieces.get(p) || []), pieces]);
    }
    // Whole words and runs of up to three of them written together ("C300", "EQS 450+" as EQS450+): a source word with
    // the model letters must be one of these, so trim "G550" does not give NHTSA's "G55".
    for (const part of [f.text, ...f.text.split(/[,/]/)]) {
      const w = tokens(part);
      for (let i = 0; i < w.length; i++) for (let n = 1; n <= 3 && i + n <= w.length; n++) textRuns.add(w.slice(i, i + n).join(''));
    }
  }
  // 150/250/350 are Ford-style weight series only on trucks and vans; on a car they are model numbers (GLE 350, ES 350).
  const work = /TRUCK|INCOMPLETE|BUS/i.test(v.vehicle_type || '') || /pickup|van|chassis|cutaway|incomplete/i.test(v.body_class || '');
  // On a motorcycle a number is the engine size ("Vulcan 1500" beside VULCAN 900 and VULCAN 2000), never a weight series.
  const moto = /MOTORCYCLE/i.test(v.vehicle_type || '');
  // Cab: vPIC's BodyCabType, else a cab named in Series2/Series/Trim; two that disagree leave it unknown.
  const cabs = [cabOf(raw.BodyCabType), ...text.map(f => cabOf(f.text))].filter(Boolean);
  const cab = new Set(cabs).size === 1 ? cabs[0] : null;
  // Weight series: a number or ton rating in the model, series or trim; GVWR says light or heavy duty.
  const weights = new Set();
  for (const s of [v.model, ...text.map(f => f.text)]) {
    if (moto) continue;
    for (const p of classify(tokens(s))) if (p.dim === 'weight' && (work || p.c.length === 4)) weights.add(p.val);
    for (const [re, w] of WEIGHT_TEXT) if (re.test(up(s))) weights.add(w);
  }
  const weight = weights.size === 1 ? [...weights][0] : null;
  const modelToks = tokens(v.model);
  const allText = up([v.model, ...text.map(f => f.text)].join(' '));
  let duty = gvwrDuty(decoded?.dimensions?.gvwr ?? raw.GVWR);
  const dutyText = modelToks.includes('HD') || nameTokens(v.model).includes('HD') || textTokens.has('HD') || /\bSUPER\s*DUTY\b|\bHEAVY\s*DUTY\b|\bHD\b/.test(allText);
  // A model that is only a number (Chevrolet's "4500" low-cab-forward truck): NHTSA's "4500HD" is another model of the
  // make, not its heavy-duty version, so neither its weight series nor its weight rating says HD; only its decode's words.
  const bareModel = modelToks.length > 0 && /^\d+$/.test(modelToks.join(''));
  if (dutyText || (weight && weight >= 2 && duty !== 'light' && !bareModel)) duty = 'heavy';
  const power = vinPowertrain(decoded);
  const powerStated = Boolean(String(e.ev_type || '').trim()) || (power && !['gas', 'ffv'].includes(power));
  const steering = /right/i.test(raw.SteeringLocation || '') ? 'right' : /left/i.test(raw.SteeringLocation || '') ? 'left' : null;
  // Drive: vPIC's DriveType, else one drive word in the series or trim ("GLE450 4MATIC", "xDrive40i").
  const textDrives = new Set(text.flatMap(f => classify(nameTokens(f.text)).filter(p => p.dim === 'drive').map(p => p.val)));
  const drive = driveOf(decoded?.transmission?.drive_type) ?? (textDrives.size === 1 ? [...textDrives][0] : null);
  // A trim given as a list of possible trims: the facts of each, resolved one by one (resolveNames).
  const alternatives = trimAlternatives(fields.trim).map(a => ({
    trim: a, facts: vinNameFacts({ ...decoded, vehicle: { ...v, trim: a }, raw: { ...raw, Trim: a } }, official),
  }));
  // A model given as two names ("Caravan/Grand Caravan"): the facts of each, resolved one by one.
  const models = modelAlternatives(v.model).map(m => ({ model: m, facts: vinNameFacts({ ...decoded, vehicle: { ...v, model: m } }, official) }));
  // What the decode checks filled in or changed (they read NHTSA's test cars and EPA's configurations, not this VIN).
  const checked = {};
  if (official) {
    const od = driveOf(official.transmission?.drive_type);
    if (drive && od !== drive && !(textDrives.size === 1 && [...textDrives][0] === drive)) checked.drive = true;
    if (power && vinPowertrain(official) !== power) checked.power = true;
    if (v.body_class && bodyOf(official.vehicle?.body_class) !== bodyOf(v.body_class)) checked.body = true;
  }
  return {
    make: v.make || '', model: v.model || '', year: v.year ?? null, trimAlternatives: alternatives, modelAlternatives: models,
    text, textTokens, wholeTokens, wordPieces, textRuns,
    cab, drive, power, powerStated, body: bodyOf(v.body_class), doors: Number(v.doors) || null, checked,
    weight, duty, dutyText, bareModel, work, moto, superDuty: /\bSUPER\s*DUTY\b/.test(allText), plant: raw.PlantCity || null, steering,
    trimKnown: Boolean(String(v.trim || raw.Trim2 || '').trim()),
  };
}

// ---- reading a source name ----

/** The forms of the decoded model name a source name may start with, each with what it leaves out. */
function modelForms(facts, aliases = []) {
  const forms = [];
  const push = (name, kind, extra = {}) => { const t = nameTokens(name); if (t.length && !forms.some(f => f.toks.join(' ') === t.join(' '))) forms.push({ toks: t, kind, ...extra }); };
  const model = String(facts.model || '');
  push(model, 'decoded_name');
  const noParen = model.replace(/\([^)]*\)/g, ' ').trim();
  // "VT750 (Shadow Aero 750)": the name without its bracket is this vehicle only when no other vPIC model of the make
  // and year has that name ("VT750 (Shadow Spirit 750)"); otherwise it is several vehicles' name. Without vPIC's list
  // that cannot be checked (resolveNames).
  if (noParen !== model) {
    const shared = (facts.makeModels || []).filter(m => compact(m) !== compact(model) && compact(String(m).replace(/\([^)]*\)/g, ' ')) === compact(noParen));
    push(noParen, 'parenthetical', { shared, bracket: (model.match(/\(([^)]*)\)/) || [])[1] || '' });
  }
  const base = nameTokens(noParen);
  const bodyWords = toks => classify(toks).filter(q => q.dim === 'body').map(q => q.val);
  if (base.length > 1 && NAME_SUFFIX_WORDS.has(base[base.length - 1])) push(base.slice(0, -1).join(' '), 'spelling', { bodyDropped: bodyWords(base.slice(-1)) });
  // "Ram Chassis Cab" series 5500: NHTSA's "RAM 5500". Without its body words the name counts only with a qualifier the
  // VIN pins (5500); the bare "RAM" is the make's name for all its trucks, a general name at most (shorterNames).
  const parts = classify(base);
  let cut = parts.length;
  while (cut > 1 && parts[cut - 1].dim === 'body') cut--;
  if (cut < parts.length) push(parts.slice(0, cut).map(q => q.raw).join(' '), 'spelling', { needs: 'pinned', bodyDropped: parts.slice(cut).map(q => q.val) });
  const mk = nameTokens(facts.make);
  if (mk.length && base.length > mk.length && mk.every((t, i) => base[i] === t)) push(base.slice(mk.length).join(' '), 'make_name');
  // "Silverado HD" with series 2500: NHTSA's "SILVERADO 2500"; the HD is then implied by the weight series.
  if (base.length > 1 && base.includes('HD')) push(base.filter(t => t !== 'HD').join(' '), 'duty_dropped', { needs: 'weight' });
  // "C-Class" / "3 Series" / "EQS-Class SUV": the family letters, followed in the source by a model number the trim pins.
  // A body word left out here (SUV) is kept as a condition: when the source names that body ("EQS SUV 450+"), its names
  // without a body word are the other body's (resolveNames).
  if (base.some(t => FAMILY_WORDS.has(t))) {
    push(base.filter(t => !FAMILY_WORDS.has(t) && !VOCAB.has(t)).join(' '), 'family_name', { needs: 'other', bodyDropped: bodyWords(base.filter(t => !FAMILY_WORDS.has(t))) });
  }
  for (const a of aliases) push(a, 'alias');
  return forms;
}

/** Match form tokens at the start of `toks`, allowing different splits of the same letters (F150 = F 150, MACH E = MACH-E). */
function matchAt(toks, start, form) {
  let i = start, j = 0;
  while (j < form.length) {
    if (i >= toks.length) return -1;
    let ok = false;
    for (let a = 1; a <= 3 && !ok; a++) {
      for (let b = 1; b <= 3 && !ok; b++) {
        if (i + a > toks.length || j + b > form.length) continue;
        if (toks.slice(i, i + a).join('') === form.slice(j, j + b).join('')) { i += a; j += b; ok = true; }
      }
    }
    if (!ok) return -1;
  }
  return i;
}

const POWER_PINS = {
  hev: p => p === 'hev', phev: p => p === 'phev', ev: p => p === 'ev', gas: p => ['gas', 'ffv', 'mhev'].includes(p), diesel: p => p === 'diesel',
};
const BODY_FITS = { sedan: ['sedan'], coupe: ['coupe'], convertible: ['convertible'], hatchback: ['hatchback'], wagon: ['wagon'], suv: ['suv'], chassis: ['chassis'] };

/** pinned / contradicted / unknown for one qualifier, with the VIN field that decided it. */
function judge(q, facts, coreCompact, labelToks = null) {
  switch (q.dim) {
    case 'cab': return !facts.cab ? ['unknown'] : facts.cab === q.val ? ['pinned', 'cab'] : ['contradicted', 'cab'];
    case 'drive': {
      const d = facts.drive;
      if (!d) return ['unknown'];
      const fits = d === q.val || (q.val === 'two' && ['front', 'rear', 'two'].includes(d)) || (d === 'two' && ['front', 'rear'].includes(q.val));
      return fits ? ['pinned', 'drive'] : ['contradicted', 'drive'];
    }
    case 'power': {
      const p = facts.power;
      if (!p) return ['unknown'];
      if (POWER_PINS[q.val](p)) return ['pinned', 'power'];
      // A gasoline decode that says nothing about electrification may still be a hybrid: only EV and diesel are excluded.
      if (!facts.powerStated && ['hev', 'phev'].includes(q.val)) return ['unknown'];
      return ['contradicted', 'power'];
    }
    case 'body': {
      if (!facts.body) return ['unknown'];
      return BODY_FITS[q.val]?.includes(facts.body) ? ['pinned', 'body'] : ['contradicted', 'body'];
    }
    case 'doors': return !facts.doors ? ['unknown'] : facts.doors === q.val ? ['pinned', 'doors'] : ['contradicted', 'doors'];
    case 'weight': {
      if ((q.c.length < 4 && !facts.work) || facts.moto) return judge({ ...q, dim: 'other' }, facts, coreCompact);
      if (facts.weight) return facts.weight === q.val ? ['pinned', 'series'] : ['contradicted', 'series'];
      if (q.val === 1 && facts.duty === 'heavy') return ['contradicted', 'weight'];
      if (q.val >= 2 && facts.duty === 'light') return ['contradicted', 'weight'];
      if (q.val === 1 && facts.duty === 'light') return ['pinned', 'gvwr'];
      return ['unknown'];
    }
    case 'duty': {
      if (q.val === 'sd') return facts.superDuty ? ['pinned', 'series'] : facts.duty === 'light' ? ['contradicted', 'gvwr'] : ['unknown'];
      if (facts.bareModel && !facts.dutyText) return facts.duty === 'light' ? ['contradicted', 'gvwr'] : ['unknown'];
      return facts.duty === 'heavy' ? ['pinned', 'series'] : facts.duty === 'light' || facts.weight === 1 ? ['contradicted', 'gvwr'] : ['unknown'];
    }
    case 'release': return ['unknown'];
    case 'generation': {
      // Ram 1500 Classic and the new Ram 1500 were sold side by side; NHTSA's test trucks show the plant tells them apart
      // (lib/fueleconomy-match.mjs GENERATION_PLANTS): Warren built the Classic, Sterling Heights the new truck.
      if (/^WARREN$/i.test(facts.plant || '')) return ['pinned', 'plant'];
      if (/STERLING HEIGHTS/i.test(facts.plant || '')) return ['contradicted', 'plant'];
      return ['unknown'];
    }
    case 'steering': return facts.steering === 'right' ? ['pinned', 'steering'] : facts.steering === 'left' ? ['contradicted', 'steering'] : ['unknown'];
    // A long version ("NAVIGATOR L", "YUKON XL") only when the VIN's series or trim says it, like any other word: vPIC
    // decodes the long models as models of their own, so a VIN decoded as the short one is not "one of these".
    case 'length':
    default: {
      // Any other word counts only when the VIN's series or trim says it ("TX 500H" for trim "500h", "C 300" for trim "C300").
      const field = facts.textTokens.get(q.c);
      if (field && (!labelToks || facts.wholeTokens?.has(q.c) || piecesInLabel(q, facts, labelToks))) return ['pinned', field];
      // ...or writes it together with the model letters, as whole words: "C300" gives "C 300", "G550" does not give "G55".
      if (facts.textRuns?.has(coreCompact + q.c) || facts.textRuns?.has(q.c)) return ['pinned', 'trim'];
      return ['other'];
    }
  }
}

/**
 * A word part of the VIN's text in a source name: two or more letters pin alone ("SS" of GM's "2SS", "LT" of "1LT");
 * a single character or a number only with the word's other parts around it ("4S" pins "4S" or "4 S", not a lone
 * "S"; "M40i" does not pin "X4 M"; "350h" does not pin "NX 350").
 */
function piecesInLabel(q, facts, labelToks) {
  if (/^[A-Z]{2,}$/.test(q.c)) return true;
  for (const pieces of facts.wordPieces?.get(q.c) || []) {
    for (let k = Math.max(0, q.i - pieces.length + 1); k <= q.i; k++) {
      if (pieces.every((p, j) => labelToks[k + j] === p)) return true;
    }
  }
  return false;
}

/**
 * How one source name relates to the decoded vehicle, or null when it is another model name altogether.
 * {label, form, quals: [{dim, val, raw, state, by}], dims (pinned dims), exact, candidate, unknown: [dims]}
 */
export function readLabel(label, facts, { aliases = [] } = {}) {
  const toks = nameTokens(label);
  if (!toks.length) return null;
  const mk = nameTokens(facts.make);
  const starts = [0];
  if (mk.length && mk.every((t, i) => toks[i] === t)) starts.push(mk.length);
  let best = null;
  for (const form of modelForms(facts, aliases)) {
    for (const s of starts) {
      // The name may start with words the VIN's series or trim pins ("AMG C 43" for trim "AMG C43"); any other word
      // before the model is another vehicle ("GRAND CHEROKEE" is not a "Cherokee").
      for (let p = s; p <= Math.min(s + 2, toks.length - 1); p++) {
        const end = matchAt(toks, p, form.toks);
        if (end < 0) continue;
        const prefix = classify(toks.slice(s, p), s), rest = classify(toks.slice(end), end);
        const coreCompact = form.toks.join('');
        const quals = [...prefix, ...rest].map(q => {
          const [state, by] = judge(q, facts, coreCompact, toks);
          return { dim: q.dim === 'weight' && ((q.c.length < 4 && !facts.work) || facts.moto) ? 'other' : q.dim, val: q.val, raw: q.raw, state, by: by || null };
        });
        if (prefix.some(q => q.dim !== 'other' || quals.find(x => x.raw === q.raw)?.state !== 'pinned')) continue;
        if (form.needs && !quals.some(q => q.state === 'pinned' && (form.needs === 'pinned' || (form.needs === 'other' ? q.dim === 'other' : ['weight', 'duty'].includes(q.dim))))) continue;
        // a bracket-less name several vPIC models share: which vehicle it is, the decode does not say
        if (form.shared?.length) quals.push({ dim: 'name', val: null, raw: form.bracket, state: 'unknown', by: null });
        const cand = { label, form: form.kind, quals, ...(form.bodyDropped?.length ? { bodyDropped: form.bodyDropped, formToks: form.toks } : {}),
          ...(form.shared?.length ? { shared: form.shared } : {}) };
        if (!best || rank(cand) > rank(best)) best = cand;
      }
    }
  }
  if (!best) return null;
  const q = best.quals;
  best.contradicted = q.some(x => x.state === 'contradicted');
  best.exact = !best.contradicted && q.every(x => x.state === 'pinned');
  best.candidate = !best.contradicted && !best.exact && q.every(x => x.state === 'pinned' || (x.state === 'unknown' && (VARIANT_DIMS.has(x.dim) || x.dim === 'name')));
  best.dims = [...new Set(q.filter(x => x.state === 'pinned').map(x => x.dim))];
  best.unknown = [...new Set(q.filter(x => x.state === 'unknown').map(x => x.dim))];
  return best;
}
const rank = c => (c.form === 'decoded_name' ? 3 : c.form === 'alias' ? 2 : 1) * 100 - c.quals.filter(q => q.state !== 'pinned').length;

const FORM_RULE = { decoded_name: null, parenthetical: 'spelling', spelling: 'spelling', make_name: 'spelling', duty_dropped: null, family_name: 'family_trim', alias: 'alias' };
const DIM_RULE = { weight: 'model_series', duty: 'model_series', other: 'model_trim', length: 'model_trim', cab: 'model_cab', drive: 'model_drive', power: 'model_powertrain', body: 'model_body', doors: 'model_doors', generation: 'model_plant', steering: 'model_steering' };
const BY_TEXT = { series: "the VIN's series", series2: "the VIN's series", trim: "the VIN's trim", trim2: "the VIN's trim", cab: "the VIN's cab", drive: "the VIN's drive", power: "the VIN's powertrain",
  body: "the VIN's body style", doors: "the VIN's doors", gvwr: "the VIN's weight rating", plant: "the VIN's assembly plant", steering: "the VIN's steering side" };
// A drive or powertrain mcp.vin's decode checks filled in or changed: never presented as the VIN's own.
export const CHECKED_TEXT = { drive: "the drive mcp.vin's decode checks give from NHTSA's test cars or EPA's configurations, not from this VIN",
  power: "the powertrain mcp.vin's decode checks give from NHTSA's test cars or EPA's configurations, not from this VIN" };
const byText = (q, facts) => (facts.checked?.[q.by] && CHECKED_TEXT[q.by]) || BY_TEXT[q.by] || q.by;

/** Compact names equal ignoring spaces and punctuation. */
const sameName = (a, b) => compact(a) === compact(b);

/**
 * Resolve the decoded vehicle among one source's names for its make and model year.
 * @param {object} facts vinNameFacts(decoded)
 * @param {string[]} labels the source's names for the make and year
 * @param {{source?: string, aliases?: string[]}} opts aliases: reviewed other names of this model for this source
 * @returns {{match: 'exact'|'candidates'|'none', names: string[], general: string[], rule, basis, unknown: string[], note}}
 *   match 'exact' with names [decoded name] is the old behaviour (rule 'decoded_name').
 */
export function resolveNames(facts, labels, { source = 'source', aliases = [], nearby = null } = {}) {
  if (facts.modelAlternatives?.length > 1) return resolveAlternatives(facts, labels, { source, aliases, nearby }, 'model');
  if (facts.trimAlternatives?.length > 1) return resolveAlternatives(facts, labels, { source, aliases, nearby }, 'trim');
  const seen = new Set();
  let read = [];
  // vPIC's model list of the make and year (facts.makeModels); null when it could not be read. Without it a name that
  // adds a word of the VIN's trim to the decoded name (ELANTRA N for trim "N Line") cannot be told from another model of
  // the make, so such names are not used (`unchecked`).
  const listKnown = vpicListKnown(facts);
  const unchecked = new Set();
  const longerModels = longerVpicModels(facts);
  for (const l of labels || []) {
    if (typeof l !== 'string' || seen.has(up(l).trim())) continue;
    seen.add(up(l).trim());
    // A name of another vPIC model of the make that extends this one (ELANTRA N for a VIN vPIC decodes as "Elantra"):
    // vPIC would have decoded the VIN as that model, so the name is another vehicle. Reviewed aliases still count.
    const alias = aliases.some(a => sameName(a, l));
    if (!alias && longerModels.some(t => startsWithTokens(nameTokens(l), t))) continue;
    const r = readLabel(l, facts, { aliases });
    if (!r) continue;
    // (a length word the VIN's text does not say, such as MAX of "4RUNNER I-FORCE MAX HYBRID", is judged as such a word)
    if (!listKnown && !alias && ((r.form === 'decoded_name' && r.quals.some(q => q.dim === 'other' || q.state === 'other')) || r.form === 'parenthetical')) {
      unchecked.add('vpic_models');
      continue;
    }
    read.push(r);
  }
  // A decoded model that names its body ("EQS-Class SUV"), read without that word: when the source names the body
  // ("EQS SUV 450+"), its names of the family without a body word ("EQS 450+") are the other body's.
  const namesBody = r => (labels || []).some(l => {
    const t = typeof l === 'string' ? nameTokens(l) : [], end = matchAt(t, 0, r.formToks);
    return end > 0 && classify(t.slice(end)).some(q => q.dim === 'body' && r.bodyDropped.includes(q.val));
  });
  read = read.filter(r => !r.bodyDropped || r.quals.some(q => q.dim === 'body') || !namesBody(r));
  // ...and when the source names that body apart only in the model years either side (GLC 300 4MATIC COUPE from 2024 on,
  // for a 2023 "GLC-Class Coupe" whose year lists only GLC 300 4MATIC, the new SUV's name), the names without the body
  // word may be the other body's: "one of these", not counted. `nearby` (a function) gives those years' names.
  let bodyApart = null;
  const bodyless = read.filter(r => r.bodyDropped && !r.quals.some(q => q.dim === 'body'));
  if (bodyless.length && typeof nearby === 'function') {
    const near = nearby() || [];
    const namesBodyNear = r => near.some(l => { const t = typeof l === 'string' ? nameTokens(l) : [], end = matchAt(t, 0, r.formToks);
      return end > 0 && classify(t.slice(end)).some(q => q.dim === 'body' && r.bodyDropped.includes(q.val)); });
    for (const r of bodyless.filter(namesBodyNear)) {
      bodyApart ||= { body: r.bodyDropped, example: near.find(l => { const t = nameTokens(l), end = matchAt(t, 0, r.formToks); return end > 0 && classify(t.slice(end)).some(q => q.dim === 'body' && r.bodyDropped.includes(q.val)); }) };
      r.exact = false; r.candidate = true; r.bodyApart = true; r.unknown = [...new Set([...r.unknown, 'body'])];
    }
  }
  // A hybrid, plug-in or electric VIN and the one name of the year that states that powertrain: that name is this
  // version even when it adds its marketing name ("F-150 LIGHTNING BEV" for an electric F-150).
  for (const r of read) {
    const pw = r.quals.find(q => q.dim === 'power' && q.state === 'pinned' && ['ev', 'phev', 'hev'].includes(q.val));
    if (!pw || r.exact || r.contradicted || r.bodyApart || !r.quals.every(q => q.state === 'pinned' || q.dim === 'other' || q.state === 'other')) continue;
    if (read.filter(o => o.quals.some(q => q.dim === 'power' && q.val === pw.val)).length !== 1) continue;
    // ...unless its words make another model of the make in vPIC: "COROLLA CROSS HYBRID" is not a Corolla hybrid. Without
    // vPIC's model list that cannot be checked, and the name is not used.
    if (!listKnown) { unchecked.add('vpic_models'); continue; }
    const first = r.quals.find(q => q.state !== 'pinned');
    const longer = first && compact(facts.model) + compact(first.raw);
    if (longer && facts.makeModels.some(m => compact(m).startsWith(longer))) continue;
    r.exact = true;
    r.versionName = r.quals.filter(q => q.state !== 'pinned').map(q => q.raw).join(' ');
    for (const q of r.quals) if (q.state !== 'pinned') { q.state = 'pinned'; q.by = 'version_name'; }
    r.dims = [...new Set(r.quals.map(q => q.dim))];
  }
  let out = resolveRead(facts, read, source);
  if (bodyApart && out.match === 'candidates') {
    out = { ...out, rule: 'body_apart', note: `${source} names the ${bodyApart.body.join(' ')} apart in the model years either side (${bodyApart.example}); for ${facts.year} it lists this model only without the body word (${out.names.join(', ')}), which may be another body's, so those are not counted.` };
  }
  return unchecked.size ? { ...out, unchecked: [...unchecked] } : out;
}

/** The answer from the read names (resolveNames). */
function resolveRead(facts, read, source) {
  const exact = read.filter(r => r.exact);
  if (exact.length) {
    // The most specific: drop a name whose pinned dimensions are a strict subset of another exact name's, or whose
    // pinned words are ("911 CARRERA" beside "911 CARRERA S" for a Carrera S).
    const words = r => new Set(r.quals.map(q => compact(q.raw)));
    const moreSpecific = (b, a) => {
      if (!a.dims.every(d => b.dims.includes(d))) return false;
      if (b.dims.length > a.dims.length) return true;
      const wa = words(a), wb = words(b);
      return wb.size > wa.size && [...wa].every(w => wb.has(w));
    };
    let keep = exact.filter(a => !exact.some(b => b !== a && moreSpecific(b, a)));
    // A VIN whose decode states a hybrid, plug-in or electric powertrain, and a name that states it ("ACCORD HYBRID"):
    // a name of the year without a powertrain word ("ACCORD SEDAN") is the other powertrain's version, passed over.
    const ownPower = r => r.quals.some(q => q.dim === 'power' && q.state === 'pinned');
    if (facts.powerStated && ['hev', 'phev', 'ev'].includes(facts.power) && keep.some(ownPower)) {
      keep = keep.filter(ownPower);
    }
    // A plain name passed over only for a weight series or duty ("SUBURBAN" beside "SUBURBAN 1500") is still this vehicle
    // when the list names no other weight series or duty of the model for the year: no "SUBURBAN 2500" means every
    // SUBURBAN listed is a 1500. With a "SILVERADO 2500" listed, a plain "SILVERADO" may be either and stays general.
    const otherWeight = read.some(r => r.quals.some(q => ['weight', 'duty'].includes(q.dim) && q.state === 'contradicted'));
    const extraOnlyWeight = (b, a) => {
      const wa = words(a), extra = b.quals.filter(q => !wa.has(compact(q.raw)));
      return extra.length > 0 && extra.every(q => ['weight', 'duty'].includes(q.dim));
    };
    const onlyWeight = otherWeight ? [] : exact.filter(a => !keep.includes(a) && keep.some(b => extraOnlyWeight(b, a)));
    for (const a of onlyWeight) { keep.push(a); a.onlyWeight = true; }
    const general = exact.filter(a => !keep.includes(a)).map(a => a.label);
    const rules = new Set(), basis = [];
    for (const r of keep) {
      if (r.onlyWeight) { rules.add('only_weight_series'); basis.push(`${r.label} (no other weight series listed)`); continue; }
      if (FORM_RULE[r.form]) rules.add(FORM_RULE[r.form]);
      if (r.versionName) basis.push(`${r.versionName} (the name of that version)`);
      for (const q of r.quals) {
        if (q.state !== 'pinned' || q.by === 'version_name') continue;
        rules.add(DIM_RULE[q.dim] || 'model_trim');
        basis.push(`${q.raw} (${byText(q, facts)})`);
      }
    }
    const decodedOnly = keep.every(r => r.form === 'decoded_name' && !r.quals.length && sameName(r.label, facts.model));
    const rule = decodedOnly ? 'decoded_name' : [...rules][0] || 'spelling';
    const names = keep.map(r => r.label);
    return { match: 'exact', names, general, rule, rules: [...rules], basis: [...new Set(basis)], unknown: [],
      note: decodedOnly ? null : `Filed as ${names.join(' and ')} by ${source}${basis.length ? `: ${[...new Set(basis)].join(', ')}` : ''}.` };
  }
  const cands = read.filter(r => r.candidate);
  const shared = cands.find(c => c.shared);
  if (shared) {
    return { match: 'candidates', names: cands.map(c => c.label), general: [], rule: 'shared_name', rules: [], basis: [], unknown: ['name'],
      note: `vPIC gives the model as ${facts.model}; ${source} files it under ${shared.label}, a name vPIC also gives ${shared.shared.join(', ')}, so the VIN decode does not say which vehicle an entry under ${shared.label} is: not counted.` };
  }
  if (cands.length) {
    const unknown = [...new Set(cands.flatMap(c => c.unknown))];
    const what = unknown.map(u => UNKNOWN_TEXT[u] || u).join(' or ');
    return { match: 'candidates', names: cands.map(c => c.label), general: [], rule: 'one_of', rules: [], basis: [], unknown,
      note: cands.length === 1
        ? `The VIN decode does not give ${what}: ${source} lists this model only as ${cands[0].label}, which may or may not be this vehicle.`
        : `The VIN decode does not give ${what}: ${source} files this vehicle as one of ${cands.map(c => c.label).join(', ')}.` };
  }
  return { match: 'none', names: [], general: [], rule: null, rules: [], basis: [], unknown: [], note: null };
}

/**
 * A trim vPIC gives as a list of possible trims, or a model it gives as two names ("Caravan/Grand Caravan"): resolve
 * each. The same names for every one stand; otherwise the names of all of them (for a model, with the general names
 * each would count) are candidates, with the trim or the model as what the VIN does not give.
 */
function resolveAlternatives(facts, labels, opts, kind) {
  const list = kind === 'model' ? facts.modelAlternatives : facts.trimAlternatives;
  const per = list.map(a => ({ what: a[kind], r: resolveNames({ ...a.facts, makeModels: facts.makeModels, modelAlternatives: [] }, labels, opts) }));
  const unchecked = [...new Set(per.flatMap(p => p.r.unchecked || []))];
  const extra = unchecked.length ? { unchecked } : {};
  const sig = r => `${r.match}:${[...r.names].map(compact).sort().join('|')}`;
  if (kind === 'trim' && per.every(p => sig(p.r) === sig(per[0].r))) {
    const r = per[0].r;
    const general = [...new Set(per.flatMap(p => p.r.general))].filter(g => !r.names.includes(g));
    return { ...r, general, ...extra };
  }
  const names = [...new Set(per.flatMap(p => [...p.r.names, ...(kind === 'model' ? p.r.general : [])]))];
  if (!names.length) return { match: 'none', names: [], general: [], rule: null, rules: [], basis: [], unknown: [], note: null, ...extra };
  if (kind === 'model' && per.every(p => sig(p.r) === sig(per[0].r)) && per[0].r.match === 'exact') {
    const r = per[0].r;
    return { ...r, general: [...new Set(per.flatMap(p => p.r.general))].filter(g => !r.names.includes(g)), ...extra };
  }
  const unknown = [kind, ...new Set(per.flatMap(p => p.r.unknown))];
  const without = per.filter(p => !p.r.names.length).map(p => p.what);
  const whats = per.map(p => p.what).join(kind === 'model' ? ' or ' : ', ');
  return { match: 'candidates', names, general: [], rule: 'one_of', rules: [], basis: [], unknown, ...extra,
    note: `The VIN decode gives the ${kind} only as ${kind === 'model' ? 'either' : 'one'} of ${whats}: ${opts.source || 'the source'} files this vehicle as one of ${names.join(', ')}`
      + (without.length ? ` (it lists no name for ${without.join(', ')}).` : '.') };
}

/** Name tokens without a bracketed part: "RAV4 Prime (PHEV)" -> RAV, 4, PRIME. */
const plainTokens = v => nameTokens(String(v || '').replace(/\([^)]*\)/g, ' '));
const startsWithTokens = (a, b) => b.length > 0 && a.length >= b.length && b.every((t, i) => a[i] === t);

/**
 * vPIC's other models of the make and year that extend the decoded model name by a word the vocabulary does not know
 * ("Elantra N" for a 2023 VIN vPIC decodes as "Elantra"; "COROLLA CROSS" for "Corolla"). vPIC gives those VINs that
 * model, so a source name that starts with one of them is another vehicle, not a version of this one: an Elantra with
 * trim "N Line" is not NHTSA's ELANTRA N. A model that adds only vocabulary words ("Bolt EV", "Silverado HD") is left to
 * the qualifier rules, which judge those words against the VIN.
 */
export function longerVpicModels(facts) {
  const own = plainTokens(facts.model), oc = compact(facts.model);
  return (facts.makeModels || []).map(plainTokens)
    .filter(t => t.length > own.length && startsWithTokens(t, own) && t.join('') !== oc && classify(t.slice(own.length)).some(q => q.dim === 'other'));
}

/**
 * The general names that are this vehicle's family, counted with the specific names: each must be the leading words of
 * one of the specific names ("SILVERADO" of "SILVERADO 1500", "RAV4" of "RAV4 HYBRID", "GLC 300" of "GLC 300 4MATIC";
 * not "EQS 450+" of "EQS 450 4MATIC") and not shorter than vPIC's own model name for the vehicle: COROLLA is not the
 * family name of a COROLLA CROSS. Those words with the specific name's next word must not start another model of the
 * make and year in vPIC's list (`facts.makeModels`) by a word the vocabulary does not know. Others are dropped, except
 * MINI's plain model name after series words (seriesFirstFamily).
 */
export function familyGeneral(facts, specific, general) {
  const own = compact(facts.model), ownTokens = plainTokens(facts.model);
  const plus = v => up(v).replace(/[^A-Z0-9+]/g, '');
  const others = (facts.makeModels || []).filter(m => compact(m) !== own).map(plainTokens);
  return (general || []).filter(g => {
    const gt = nameTokens(g);
    if (!gt.length || (ownTokens.length > gt.length && startsWithTokens(ownTokens, gt))) return false;
    if (seriesFirstFamily(facts, gt, specific)) return true;
    return (specific || []).some(s => {
      const st = nameTokens(s);
      if (st.length <= gt.length || !startsWithTokens(st, gt) || !plus(s).startsWith(plus(g))) return false;
      const next = st.slice(0, gt.length + 1);
      return !others.some(t => startsWithTokens(t, next) && classify(t.slice(gt.length)).some(q => q.dim === 'other'));
    });
  });
}

/**
 * MINI files each version with its series words before the model ("COOPER CLUBMAN", "COOPER S CLUBMAN", "JCW COUNTRYMAN
 * ALL4") and also under the model's own name (CLUBMAN, COUNTRYMAN), which owners of every version use: the 2013
 * complaints under CLUBMAN come from Cooper, Cooper S and JCW Clubman VINs alike (docs/model-names.md, "MINI"). That
 * plain name is vPIC's model name itself, so it is the family name of such a specific name although it is not its
 * leading words. MINI only: other makes' words before a model ("GRAND CHEROKEE") make another vehicle.
 */
const SERIES_FIRST_MAKES = new Set(['MINI']);
const isMini = facts => SERIES_FIRST_MAKES.has(up(facts?.make).trim());
function seriesFirstFamily(facts, gt, specific) {
  if (!isMini(facts) || gt.join('') !== compact(facts.model)) return false;
  return (specific || []).some(s => { const st = nameTokens(s); return st.some((_, k) => k > 0 && startsWithTokens(st.slice(k), gt)); });
}

/**
 * MINI's model words: each names a model vPIC decodes apart (Clubman, Countryman, Paceman, Cooper Convertible, Cooper
 * Roadster, Cooper Coupe, Hardtop). For a VIN decoded as one of those, a MINI name with another model's word is that
 * model's, even where the word reads as the same body: COOPER ROADSTER (the two-seat Roadster) is not a Cooper
 * Convertible, COOPER S CONVERTIBLE not a Cooper Roadster, COOPER S CLUBMAN not a Cooper Coupe. The 5-Star ratings
 * names are resolved without such names (lib/source-names.mjs); recalls and complaints keep them (docs/model-names.md,
 * "MINI", open items). vPIC's plain "Cooper" (model years 2002-2010) has no model word: it is the hatch, and for some
 * VINs the convertible (a 2007 Cooper S Convertible, body Convertible), so its names are left to the body rules.
 * Names without a model word (COOPER, COOPER S, JCW) are untouched.
 */
const MINI_MODEL_WORDS = new Set(['CLUBMAN', 'COUNTRYMAN', 'PACEMAN', 'CONVERTIBLE', 'ROADSTER', 'COUPE', 'HARDTOP']);
export function otherModelName(facts, label) {
  if (!isMini(facts)) return false;
  const own = nameTokens(facts.model).filter(t => MINI_MODEL_WORDS.has(t));
  return own.length > 0 && nameTokens(label).some(t => MINI_MODEL_WORDS.has(t) && !own.includes(t));
}

// Qualifiers a decode states in its model name that leave the vehicle the same model: weight series, duty, body, drive,
// powertrain, cab, doors, length ("Promaster 2500", "Silverado HD", "Ariya Hatchback", "CR-V Hybrid", "Navigator L").
const STATED_DIMS = new Set(['weight', 'duty', 'body', 'drive', 'power', 'cab', 'doors', 'length']);

/**
 * Names of the source that are the leading words of the decoded model name, with what they leave out:
 * [{name, left: [{dim, val, raw}], stated}]. `stated`: every left-out word is a qualifier the decode itself states and
 * nothing in the decode contradicts (PROMASTER for vPIC's "Promaster 2500", NAVIGATOR for "Navigator L", CR-V for
 * "CR-V Hybrid"). A left-out word that is not such a qualifier (LIMITED of "Impala Limited", PLAY of "Kicks Play",
 * CLASSIC, CROSS, CITY) means another vehicle may carry the shorter name: the caller never counts those. A model vPIC
 * gives as two names ("Caravan/Grand Caravan") has none.
 */
export function shorterNames(facts, labels) {
  if (facts.modelAlternatives?.length > 1 || String(facts.model || '').includes('/')) return [];
  const mt = plainTokens(facts.model);
  const stated = q => STATED_DIMS.has(q.dim) && (q.dim !== 'weight' || ((q.c.length === 4 || facts.work) && !facts.moto && facts.weight === q.val))
    && judge(q, facts, '')[0] !== 'contradicted';
  const out = new Map();
  for (const l of labels || []) {
    const lt = nameTokens(l), c = lt.join('');
    if (!(lt.length > 0 && lt.length < mt.length && lt.every((t, i) => mt[i] === t) && c.length >= 3 && !/^\d+$/.test(c)) || out.has(c)) continue;
    const left = classify(mt.slice(lt.length));
    out.set(c, { name: l, left: left.map(q => ({ dim: q.dim, val: q.val, raw: q.raw })), stated: left.every(stated) });
  }
  return [...out.values()];
}

/**
 * Whether vPIC's model list of the make was read (facts.makeModels). An empty list counts as not read: vPIC lists at
 * least the model it decoded, so an empty answer means the list was not available.
 */
export const vpicListKnown = facts => Array.isArray(facts?.makeModels) && facts.makeModels.length > 0;

/** Whether `words` (tokens a name adds to a shorter one) are all vocabulary qualifiers (no word of another name). */
export function qualifierWords(words) {
  return classify(words).every(q => q.dim !== 'other');
}

/**
 * Whether `words` (tokens a name adds to a shorter one) state a battery-electric powertrain or a long version. The
 * length must be the first word added (YUKON XL, EXPEDITION MAX): MAX of "4RUNNER I-FORCE MAX HYBRID" is no length.
 */
export function evOrLengthWords(words) {
  const q = classify(words);
  return q.some(x => x.dim === 'power' && x.val === 'ev') || q[0]?.dim === 'length';
}

// ---- reading a 5-Star rating variant description ----
// The words NHTSA writes in its rating variants after the make and model, enumerated from the ratings file
// (data/nhtsa-ratings.db, 17,721 descriptions, model years 1990-2027: 256 distinct words; docs/model-names.md):
// body codes (SUV, C = convertible, HB / 5 HB = hatchback, SW = station wagon, PU = pickup, PV / CV / MV = passenger,
// cargo and minivan, "2 DR" / "4-DR." = doors), drive, powertrain (BEV, HEV, ICE ...), cab, release and equipment
// ("w/SAB": with side air bags). Any other word is a word of another version's name: such a variant is never exact.
const RATING_WORDS = new Map();
const rw = (dim, val, ...words) => words.forEach(w => RATING_WORDS.set(w, [dim, val]));
rw('body', 'suv', 'SUV');
rw('body', 'convertible', 'C', 'CONVERTIBLE', 'CONVERTIBL', 'COVERTIBLE', 'CABRIOLET', 'ROADSTER', 'ROADSTERC', 'SPYDER');
rw('body', 'hatchback', 'HB', 'HATCHBACK', 'LIFTBACK', 'SPORTBACK');
rw('body', 'wagon', 'SW', 'WAGON', 'SPORTWAGEN', 'SPORTSWAGON', 'AGON');
rw('body', 'coupe', 'COUPE');
rw('body', 'sedan', 'SEDAN');
rw('body', 'pickup', 'PU', 'PICKUP');
rw('body', 'van', 'VAN', 'PV', 'CV', 'MV', 'PASSVAN');
rw('body', 'chassis', 'CHASSIS');
// a cab word beside its cab code ("Regular PU/RC", "Quad PU/EC", "Mega PU/EC"), as the cab names above read it
rw('cab', 'regular', 'REGULAR', 'SINGLE');
rw('cab', 'extended', 'EXTENDED', 'QUAD', 'KING', 'DOUBLE');
rw('cab', 'mega', 'MEGA');
rw('drive', 'all', 'ADW', 'ALL4');
rw('power', 'ev', 'BEV', 'ELECTRIC');
rw('power', 'hev', 'HEV', 'HV', 'HYBRID', 'IMA', 'FHEV');
rw('power', 'mhev', 'MHEV', 'EASSIST');
rw('power', 'phev', 'PHEV', 'EREV');
rw('power', 'ice', 'ICE');
rw('power', 'cng', 'CNG');
rw('power', 'fcev', 'FCV', 'FCEV');
rw('release', 'release', 'EARLY', 'LATER', 'LATEST', 'EARLIER', 'RELEASE', '2ND', 'FIELD', 'UPGRADE', 'NO', 'MIDYEAR');
rw('equipment', 'equipment', 'SAB', 'WSAB', 'W', 'O', 'WITH', 'REAR', 'SEAT', 'ESC', 'UPDATED', 'ONLY', 'DRIVER', 'EXCEPT');
const VARIANT_POWER = {
  ev: p => p === 'ev' ? 'pinned' : 'contradicted', hev: p => p === 'hev' ? 'pinned' : 'contradicted', phev: p => p === 'phev' ? 'pinned' : 'contradicted',
  mhev: p => p === 'mhev' ? 'pinned' : 'contradicted', cng: p => p === 'cng' ? 'pinned' : 'contradicted', fcev: () => 'contradicted',
  ice: p => ['gas', 'ffv', 'diesel', 'mhev', 'cng'].includes(p) ? 'pinned' : 'contradicted',
};
const CLOSED_BODY_ONLY = new Set(['convertible', 'hatchback', 'wagon', 'pickup', 'van', 'chassis']);
const CROSSOVER_BODIES = new Set(['suv', 'wagon', 'hatchback']);

/**
 * The tokens of a rating description after its year, make and model name. A code is read only as a word of its own:
 * a piece of a word that mixes letters and digits (the C of "C230", the S of "S-10" is its own word, so it stays) is
 * part of a name, never a body or equipment code; and "C" means a convertible only in the coded descriptions NHTSA
 * writes since model year 2011 ("2017 Ford Mustang C RWD"), not in older ones ("1995 Mercedes-Benz C-Class (C220)").
 */
function variantCodes(description, names, make) {
  const year = Number(String(description || '').match(/^\s*(\d{4})/)?.[1]) || 0;
  let t = up(description).replace(/^\s*\d{4}\s+/, ' ');
  // "PU/CC", "PU/EC", "PU/RC" (and the typo "PC/CC"): NHTSA's pickup cab codes in rating variants.
  t = t.replace(/\bP[UC]\s*\/\s*CC\b/g, ' PU CREW CAB ').replace(/\bPU\s*\/\s*EC\b/g, ' PU EXTENDED CAB ').replace(/\bPU\s*\/\s*RC\b/g, ' PU REGULAR CAB ')
    .replace(/\bN\/A\b/g, ' ').replace(/\(\d{4}\.5\)/g, ' MIDYEAR ').replace(/SAB'S\b/g, 'SAB').replace(/E-ASSIST/g, 'EASSIST');
  let toks = (t.match(/[A-Z0-9]+/g) || []).flatMap(w => {
    const m = w.match(/^(\d)(HB|DR)$/) || w.match(/^(COUPE)(\d)$/);
    if (m) return [m[1], m[2]];
    if (w === 'C' && year && year < 2011) return ['C~'];
    if (VOCAB.has(w) || RATING_WORDS.has(w)) return [w];
    const parts = w.match(/[A-Z]+|[0-9]+/g) || [];
    return parts.length > 1 ? parts.map(p => RATING_WORDS.has(p) ? `${p}~` : p) : parts;
  });
  const plain = toks.map(w => w.replace(/~$/, ''));
  const mkToks = nameTokens(make), mk = new Set(mkToks);
  // The make once (its words in order, or the first word of a misspelt one), then the longest model name that follows.
  let at = matchAt(plain, 0, mkToks);
  if (at <= 0) at = plain.length && mk.has(plain[0]) ? 1 : 0;
  for (const n of [...names].filter(Boolean).sort((a, b) => nameTokens(b).length - nameTokens(a).length)) {
    const end = matchAt(plain, at, nameTokens(n));
    if (end > at) { at = end; break; }
  }
  toks = toks.slice(at);
  // Words of the model's names spelled elsewhere in the description ("Camry Solara", "S-10 Blazer", the C of "C230")
  // are not codes; a marked piece (C~) that is no model word stays a word of another version's name.
  const modelWords = new Set([...names].flatMap(n => nameTokens(n)).concat([...mk]));
  return toks.filter(w => w.endsWith('~') ? !modelWords.has(w.slice(0, -1)) : VOCAB.has(w) || RATING_WORDS.has(w) || /^\d+$/.test(w) || !modelWords.has(w));
}

/**
 * The parts of a 5-Star rating variant description that the VIN pins or rules out: "2020 Chevrolet Silverado 1500
 * PU/CC 4WD" -> body pickup, cab crew, drive all; "2017 Ford Mustang C RWD" -> convertible, rear drive. `names`: the
 * model names to read past (the rating model, the decoded model). Returns {fits, bodyPinned, driveStated,
 * drivePinned, allPinned, checkedUsed, unknown}: the caller calls a variant exact only when body and drive agree
 * (chooseRatingVariant in lib/reports.mjs).
 */
export function readVariant(description, facts, { names = [], make = facts?.make || '' } = {}) {
  const quals = variantWords(description, [...names, facts?.model], make);
  const year = Number(String(description || '').match(/^\s*(\d{4})/)?.[1]) || Number(facts?.year) || 0;
  const bodyWord = quals.some(q => q.dim === 'body' || q.dim === 'hatch' || q.dim === 'cab');
  const judged = quals.map(q => ({ ...q, state: judgeVariant(q, facts, { bodyWord, year }) }));
  const contradicted = judged.some(q => q.state === 'contradicted');
  const bodyParts = judged.filter(q => ['body', 'hatch', 'doors', 'cab'].includes(q.dim));
  const drives = judged.filter(q => q.dim === 'drive');
  return {
    fits: !contradicted,
    bodyPinned: bodyParts.length > 0 && bodyParts.every(q => q.state === 'pinned'),
    driveStated: drives.length > 0, drivePinned: drives.length > 0 && drives.every(q => q.state === 'pinned'),
    allPinned: judged.every(q => q.state === 'pinned'),
    // a drive or powertrain word pinned only by what the decode checks filled in (never the VIN's own)
    checkedUsed: ['drive', 'power'].filter(d => facts?.checked?.[d] && judged.some(q => q.dim === d && q.state === 'pinned')),
    unknown: [...new Set(judged.filter(q => q.state !== 'pinned' && q.state !== 'contradicted').map(q => (q.dim === 'hatch' ? 'doors' : q.dim)))],
  };
}

/**
 * The words of a rating description after its year, make and model name, each with what it states:
 * [{dim, val, raw}] (dim: body, hatch, doors, cab, drive, power, release, equipment, ... or 'other' for a word of
 * another version's name). Exported for the codes scan (docs/model-names.md).
 */
export function variantWords(description, names = [], make = '') {
  const toks = variantCodes(description, names, make);
  const quals = [];
  const parts = classify(toks);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i], next = parts[i + 1];
    if (/^\d+$/.test(p.c) && next && ['DR', 'HB'].includes(next.c)) { quals.push({ dim: next.c === 'DR' ? 'doors' : 'hatch', val: Number(p.c), raw: `${p.c} ${next.c}` }); i++; continue; }
    if (p.c === 'DR') { quals.push({ dim: 'doors', val: null, raw: 'DR' }); continue; }
    if (p.dim !== 'other') { quals.push({ dim: p.dim, val: p.val, raw: p.raw, c: p.c }); continue; }
    const w = RATING_WORDS.get(p.c);
    quals.push(w ? { dim: w[0], val: w[1], raw: p.raw } : { dim: 'other', val: p.c, raw: p.raw, c: p.c });
  }
  return quals;
}

function judgeVariant(q, facts, { bodyWord, year }) {
  const body = facts?.body, doors = facts?.doors;
  switch (q.dim) {
    case 'body': {
      if (!body) return 'unknown';
      if (q.val === body) return 'pinned';
      // SUV, wagon and hatchback name the same five-door crossovers in NHTSA's and vPIC's words (NHTSA's Crosstrek
      // "SW" is vPIC's SUV, its Venue "5 HB" vPIC's wagon): neither pins nor rules out the other.
      return CROSSOVER_BODIES.has(q.val) && CROSSOVER_BODIES.has(body) ? 'unknown' : 'contradicted';
    }
    case 'hatch': {
      if (!body) return 'unknown';
      if (body !== 'hatchback') return CROSSOVER_BODIES.has(body) ? 'unknown' : 'contradicted';
      if (!doors) return 'unknown';
      return (q.val >= 4 ? doors >= 4 : doors <= 3) ? 'pinned' : 'contradicted';
    }
    case 'doors': {
      // "2 DR" / "4 DR" alone: since 2011 NHTSA writes C, HB, SW, SUV, PU or a van code for those bodies, so a bare door
      // count is a closed car (coupe or sedan); older descriptions write "4-DR." for SUVs too.
      // A hatchback or wagon may still be NHTSA's bare "4 DR" (its 2027 Golf R): not ruled out, never pinned.
      if (!bodyWord && year >= 2011 && body && CLOSED_BODY_ONLY.has(body)) return ['hatchback', 'wagon'].includes(body) ? 'unknown' : 'contradicted';
      if (q.val === null) return 'unknown';
      if (doors) return doors === q.val || (body === 'hatchback' && Math.abs(doors - q.val) === 1 && q.val % 2 === 1) ? 'pinned' : 'contradicted';
      // No door count in the decode: a coupe is the "2 DR", a sedan the "4 DR" (a four-door coupe stays unknown).
      return !bodyWord && ((body === 'coupe' && q.val === 2) || (body === 'sedan' && q.val === 4)) ? 'pinned' : 'unknown';
    }
    case 'power': {
      const p = facts?.power;
      if (!p) return 'unknown';
      if (!facts.powerStated && ['hev', 'phev', 'mhev'].includes(q.val) && ['gas', 'ffv'].includes(p)) return 'unknown';
      return VARIANT_POWER[q.val] ? VARIANT_POWER[q.val](p) : 'unknown';
    }
    case 'release': case 'equipment': return 'unknown';
    case 'other': {
      if (facts?.textTokens?.has(q.c) || facts?.textRuns?.has(q.c)) return 'pinned';
      return 'other';
    }
    default: {
      const [state] = judge(q, facts, '');
      return state;
    }
  }
}

// ---- reviewed aliases ----

let aliasCache = null;
/** The reviewed alias entries (data-src/model-name-aliases.json). */
export function modelNameAliases(file = MODEL_NAME_ALIASES_FILE) {
  if (aliasCache && aliasCache.file === file) return aliasCache.entries;
  let entries = [];
  try { entries = JSON.parse(readFileSync(file, 'utf8')).aliases || []; } catch (err) {
    // Never silently off: without the file, renamed models (GR Supra for a Supra, GTI for a Golf GTI) are not matched.
    console.error(`[model-names] reviewed model-name aliases could not be read (${file}): ${err?.message || err}; renamed models are not matched`);
    entries = [];
  }
  aliasCache = { file, entries };
  return entries;
}
/**
 * Other names of a decoded make/model/year for one source ('recalls', 'complaints', 'ratings', 'epa'): each alias entry is
 * a group of names of one vehicle ({make, names, years, sources}); the decoded model's group gives the others.
 */
export function aliasesFor(facts, source, entries = modelNameAliases()) {
  return entries.filter(a => sameName(a.make, facts.make) && (a.names || []).some(n => sameName(n, facts.model)) && (a.sources || []).includes(source)
    && (!a.years || (facts.year >= a.years[0] && facts.year <= a.years[1]))).flatMap(a => a.names.filter(n => !sameName(n, facts.model)));
}
