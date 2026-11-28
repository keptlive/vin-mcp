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
/** Letters-and-digits runs: "F-150 (SUPER CREW) GAS" -> F, 150, SUPER, CREW, GAS. */
export const tokens = v => up(v).match(/[A-Z0-9]+/g) || [];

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
for (const n of [2, 3, 4, 5]) add('doors', n, `${n}DOOR`, `${n}DOORS`, `${n}DR`);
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
  trim: 'the trim',
};

/**
 * Tokens split where letters meet digits, except vocabulary words ("4MATIC", "4X4", "2DR", "1500"): "GLE350" -> GLE, 350;
 * "C40BEV" -> C, 40, BEV; "500h" -> 500, H. Source names and VIN text then line up however they are spaced.
 */
export const nameTokens = v => tokens(v).flatMap(t => VOCAB.has(t) ? [t] : t.match(/[A-Z]+|[0-9]+/g));

/** Classify the tokens of a name part into vocabulary phrases (longest first) and other words. */
function classify(toks, offset = 0) {
  const out = [];
  for (let i = 0; i < toks.length;) {
    let hit = null;
    for (let n = Math.min(3, toks.length - i); n >= 1 && !hit; n--) {
      const c = toks.slice(i, i + n).join('');
      if (VOCAB.has(c)) hit = { n, c, raw: toks.slice(i, i + n).join(' '), dim: VOCAB.get(c)[0], val: VOCAB.get(c)[1], i: offset + i };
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

/** Facts for name resolution from a parsed decode ({vehicle, engine, transmission, dimensions, raw}). */
export function vinNameFacts(decoded) {
  const v = decoded?.vehicle || {}, raw = decoded?.raw || {}, e = decoded?.engine || {};
  const fields = { series: raw.Series, series2: raw.Series2, trim: v.trim ?? raw.Trim, trim2: raw.Trim2 };
  const text = Object.entries(fields).filter(([, x]) => x && String(x).trim()).map(([k, x]) => ({ field: k, text: String(x).trim() }));
  const textTokens = new Map(), wholeTokens = new Set(), wordPieces = new Map();
  // Whole words and their parts split at digits ("GLE350" gives GLE and 350; "500h" gives 500 and H; "4MATIC" stays whole).
  // A one-character or number part pins a source name's word only with the word's other parts (piecesInLabel).
  for (const f of text) {
    for (const t of [...tokens(f.text), ...nameTokens(f.text)]) if (!textTokens.has(t)) textTokens.set(t, f.field);
    for (const w of tokens(f.text)) {
      wholeTokens.add(w);
      const pieces = nameTokens(w);
      if (pieces.length > 1) for (const p of pieces) wordPieces.set(p, [...(wordPieces.get(p) || []), pieces]);
    }
  }
  // 150/250/350 are Ford-style weight series only on trucks and vans; on a car they are model numbers (GLE 350, ES 350).
  const work = /TRUCK|INCOMPLETE|BUS/i.test(v.vehicle_type || '') || /pickup|van|chassis|cutaway|incomplete/i.test(v.body_class || '');
  // Cab: vPIC's BodyCabType, else a cab named in Series2/Series/Trim; two that disagree leave it unknown.
  const cabs = [cabOf(raw.BodyCabType), ...text.map(f => cabOf(f.text))].filter(Boolean);
  const cab = new Set(cabs).size === 1 ? cabs[0] : null;
  // Weight series: a number or ton rating in the model, series or trim; GVWR says light or heavy duty.
  const weights = new Set();
  for (const s of [v.model, ...text.map(f => f.text)]) {
    for (const p of classify(tokens(s))) if (p.dim === 'weight' && (work || p.c.length === 4)) weights.add(p.val);
    for (const [re, w] of WEIGHT_TEXT) if (re.test(up(s))) weights.add(w);
  }
  const weight = weights.size === 1 ? [...weights][0] : null;
  const modelToks = tokens(v.model);
  const allText = up([v.model, ...text.map(f => f.text)].join(' '));
  let duty = gvwrDuty(decoded?.dimensions?.gvwr ?? raw.GVWR);
  if (modelToks.includes('HD') || /\bSUPER\s*DUTY\b|\bHEAVY\s*DUTY\b|\bHD\b/.test(allText) || (weight && weight >= 2 && duty !== 'light')) duty = 'heavy';
  const power = vinPowertrain(decoded);
  const powerStated = Boolean(String(e.ev_type || '').trim()) || (power && !['gas', 'ffv'].includes(power));
  const steering = /right/i.test(raw.SteeringLocation || '') ? 'right' : /left/i.test(raw.SteeringLocation || '') ? 'left' : null;
  // Drive: vPIC's DriveType, else one drive word in the series or trim ("GLE450 4MATIC", "xDrive40i").
  const textDrives = new Set(text.flatMap(f => classify(nameTokens(f.text)).filter(p => p.dim === 'drive').map(p => p.val)));
  const drive = driveOf(decoded?.transmission?.drive_type) ?? (textDrives.size === 1 ? [...textDrives][0] : null);
  // A trim given as a list of possible trims: the facts of each, resolved one by one (resolveNames).
  const alternatives = trimAlternatives(fields.trim).map(a => ({
    trim: a, facts: vinNameFacts({ ...decoded, vehicle: { ...v, trim: a }, raw: { ...raw, Trim: a } }),
  }));
  return {
    make: v.make || '', model: v.model || '', year: v.year ?? null, trimAlternatives: alternatives,
    text, textTokens, wholeTokens, wordPieces, textCompacts: text.flatMap(f => [f.text, ...f.text.split(/[,/]/)]).map(compact).filter(Boolean),
    cab, drive, power, powerStated, body: bodyOf(v.body_class), doors: Number(v.doors) || null,
    weight, duty, work, superDuty: /\bSUPER\s*DUTY\b/.test(allText), plant: raw.PlantCity || null, steering,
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
  if (noParen !== model) push(noParen, 'parenthetical');
  const base = nameTokens(noParen);
  if (base.length > 1 && NAME_SUFFIX_WORDS.has(base[base.length - 1])) push(base.slice(0, -1).join(' '), 'spelling');
  const mk = nameTokens(facts.make);
  if (mk.length && base.length > mk.length && mk.every((t, i) => base[i] === t)) push(base.slice(mk.length).join(' '), 'make_name');
  // "Silverado HD" with series 2500: NHTSA's "SILVERADO 2500"; the HD is then implied by the weight series.
  if (base.length > 1 && base.includes('HD')) push(base.filter(t => t !== 'HD').join(' '), 'duty_dropped', { needs: 'weight' });
  // "C-Class" / "3 Series" / "EQS-Class Sedan": the family letters, followed in the source by a model number the trim pins.
  if (base.some(t => FAMILY_WORDS.has(t))) push(base.filter(t => !FAMILY_WORDS.has(t) && !VOCAB.has(t)).join(' '), 'family_name', { needs: 'other' });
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
const BODY_FITS = { sedan: ['sedan'], coupe: ['coupe'], convertible: ['convertible'], hatchback: ['hatchback'], wagon: ['wagon'], suv: ['suv'] };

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
      if (q.c.length < 4 && !facts.work) return judge({ ...q, dim: 'other' }, facts, coreCompact);
      if (facts.weight) return facts.weight === q.val ? ['pinned', 'series'] : ['contradicted', 'series'];
      if (q.val === 1 && facts.duty === 'heavy') return ['contradicted', 'weight'];
      if (q.val >= 2 && facts.duty === 'light') return ['contradicted', 'weight'];
      if (q.val === 1 && facts.duty === 'light') return ['pinned', 'gvwr'];
      return ['unknown'];
    }
    case 'duty': {
      if (q.val === 'sd') return facts.superDuty ? ['pinned', 'series'] : facts.duty === 'light' ? ['contradicted', 'gvwr'] : ['unknown'];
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
    default: {
      // Any other word counts only when the VIN's series or trim says it ("TX 500H" for trim "500h", "C 300" for trim "C300").
      const field = facts.textTokens.get(q.c);
      if (field && (!labelToks || facts.wholeTokens?.has(q.c) || piecesInLabel(q, facts, labelToks))) return ['pinned', field];
      if (facts.textCompacts.some(t => t.includes(coreCompact + q.c) || t === q.c)) return ['pinned', 'trim'];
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
          return { dim: q.dim === 'weight' && q.c.length < 4 && !facts.work ? 'other' : q.dim, val: q.val, raw: q.raw, state, by: by || null };
        });
        if (prefix.some(q => q.dim !== 'other' || quals.find(x => x.raw === q.raw)?.state !== 'pinned')) continue;
        if (form.needs && !quals.some(q => q.state === 'pinned' && (form.needs === 'other' ? q.dim === 'other' : ['weight', 'duty'].includes(q.dim)))) continue;
        const cand = { label, form: form.kind, quals };
        if (!best || rank(cand) > rank(best)) best = cand;
      }
    }
  }
  if (!best) return null;
  const q = best.quals;
  best.contradicted = q.some(x => x.state === 'contradicted');
  best.exact = !best.contradicted && q.every(x => x.state === 'pinned');
  best.candidate = !best.contradicted && !best.exact && q.every(x => x.state === 'pinned' || (x.state === 'unknown' && VARIANT_DIMS.has(x.dim)));
  best.dims = [...new Set(q.filter(x => x.state === 'pinned').map(x => x.dim))];
  best.unknown = [...new Set(q.filter(x => x.state === 'unknown').map(x => x.dim))];
  return best;
}
const rank = c => (c.form === 'decoded_name' ? 3 : c.form === 'alias' ? 2 : 1) * 100 - c.quals.filter(q => q.state !== 'pinned').length;

const FORM_RULE = { decoded_name: null, parenthetical: 'spelling', spelling: 'spelling', make_name: 'spelling', duty_dropped: null, family_name: 'family_trim', alias: 'alias' };
const DIM_RULE = { weight: 'model_series', duty: 'model_series', other: 'model_trim', cab: 'model_cab', drive: 'model_drive', power: 'model_powertrain', body: 'model_body', doors: 'model_doors', generation: 'model_plant', steering: 'model_steering' };
const BY_TEXT = { series: "the VIN's series", series2: "the VIN's series", trim: "the VIN's trim", trim2: "the VIN's trim", cab: "the VIN's cab", drive: "the VIN's drive", power: "the VIN's powertrain",
  body: "the VIN's body style", doors: "the VIN's doors", gvwr: "the VIN's weight rating", plant: "the VIN's assembly plant", steering: "the VIN's steering side" };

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
export function resolveNames(facts, labels, { source = 'source', aliases = [] } = {}) {
  if (facts.trimAlternatives?.length > 1) return resolveTrimAlternatives(facts, labels, { source, aliases });
  const seen = new Set(), read = [];
  const longerModels = longerVpicModels(facts);
  for (const l of labels || []) {
    if (typeof l !== 'string' || seen.has(up(l).trim())) continue;
    seen.add(up(l).trim());
    // A name of another vPIC model of the make that extends this one (ELANTRA N for a VIN vPIC decodes as "Elantra"):
    // vPIC would have decoded the VIN as that model, so the name is another vehicle. Reviewed aliases still count.
    if (!aliases.some(a => sameName(a, l)) && longerModels.some(t => startsWithTokens(nameTokens(l), t))) continue;
    const r = readLabel(l, facts, { aliases });
    if (r) read.push(r);
  }
  // A hybrid, plug-in or electric VIN and the one name of the year that states that powertrain: that name is this
  // version even when it adds its marketing name ("F-150 LIGHTNING BEV" for an electric F-150).
  for (const r of read) {
    const pw = r.quals.find(q => q.dim === 'power' && q.state === 'pinned' && ['ev', 'phev', 'hev'].includes(q.val));
    if (!pw || r.exact || r.contradicted || !r.quals.every(q => q.state === 'pinned' || q.dim === 'other')) continue;
    if (read.filter(o => o.quals.some(q => q.dim === 'power' && q.val === pw.val)).length !== 1) continue;
    // ...unless its words make another model of the make in vPIC: "COROLLA CROSS HYBRID" is not a Corolla hybrid.
    const first = r.quals.find(q => q.state !== 'pinned');
    const longer = first && compact(facts.model) + compact(first.raw);
    if (longer && (facts.makeModels || []).some(m => compact(m).startsWith(longer))) continue;
    r.exact = true;
    r.versionName = r.quals.filter(q => q.state !== 'pinned').map(q => q.raw).join(' ');
    for (const q of r.quals) if (q.state !== 'pinned') { q.state = 'pinned'; q.by = 'version_name'; }
    r.dims = [...new Set(r.quals.map(q => q.dim))];
  }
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
    const keep = exact.filter(a => !exact.some(b => b !== a && moreSpecific(b, a)));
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
        basis.push(`${q.raw} (${BY_TEXT[q.by] || q.by})`);
      }
    }
    const decodedOnly = keep.every(r => r.form === 'decoded_name' && !r.quals.length && sameName(r.label, facts.model));
    const rule = decodedOnly ? 'decoded_name' : [...rules][0] || 'spelling';
    const names = keep.map(r => r.label);
    return { match: 'exact', names, general, rule, rules: [...rules], basis: [...new Set(basis)], unknown: [],
      note: decodedOnly ? null : `Filed as ${names.join(' and ')} by ${source}${basis.length ? `: ${[...new Set(basis)].join(', ')}` : ''}.` };
  }
  const cands = read.filter(r => r.candidate);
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
 * A trim vPIC gives as a list of possible trims: resolve each. The same names for every trim stand; otherwise the
 * names of all of them are candidates, with the trim as what the VIN does not give.
 */
function resolveTrimAlternatives(facts, labels, opts) {
  const per = facts.trimAlternatives.map(a => ({ trim: a.trim, r: resolveNames({ ...a.facts, makeModels: facts.makeModels }, labels, opts) }));
  const sig = r => `${r.match}:${[...r.names].map(compact).sort().join('|')}`;
  if (per.every(p => sig(p.r) === sig(per[0].r))) {
    const r = per[0].r;
    const general = [...new Set(per.flatMap(p => p.r.general))].filter(g => !r.names.includes(g));
    return { ...r, general };
  }
  const names = [...new Set(per.flatMap(p => p.r.names))];
  if (!names.length) return { match: 'none', names: [], general: [], rule: null, rules: [], basis: [], unknown: [], note: null };
  const unknown = ['trim', ...new Set(per.flatMap(p => p.r.unknown))];
  const without = per.filter(p => !p.r.names.length).map(p => p.trim);
  const trims = per.map(p => p.trim).join(', ');
  return { match: 'candidates', names, general: [], rule: 'one_of', rules: [], basis: [], unknown,
    note: `The VIN decode gives the trim only as one of ${trims}: ${opts.source || 'the source'} files this vehicle as one of ${names.join(', ')}`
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
 * make and year in vPIC's list (`facts.makeModels`) by a word the vocabulary does not know. Others are dropped.
 */
export function familyGeneral(facts, specific, general) {
  const own = compact(facts.model), ownTokens = plainTokens(facts.model);
  const plus = v => up(v).replace(/[^A-Z0-9+]/g, '');
  const others = (facts.makeModels || []).filter(m => compact(m) !== own).map(plainTokens);
  return (general || []).filter(g => {
    const gt = nameTokens(g);
    if (!gt.length || (ownTokens.length > gt.length && startsWithTokens(ownTokens, gt))) return false;
    return (specific || []).some(s => {
      const st = nameTokens(s);
      if (st.length <= gt.length || !startsWithTokens(st, gt) || !plus(s).startsWith(plus(g))) return false;
      const next = st.slice(0, gt.length + 1);
      return !others.some(t => startsWithTokens(t, next) && classify(t.slice(gt.length)).some(q => q.dim === 'other'));
    });
  });
}

/**
 * Names of the source that are the leading words of the decoded model name: NHTSA's PROMASTER for vPIC's "Promaster
 * 2500", NAVIGATOR for "Navigator L". With `vocabOnly`, only those whose left-out words are all vocabulary qualifiers
 * the decode states (PROMASTER for a Promaster 2500: 2500 is its weight series), which makes the shorter name the same
 * model with all its versions; a left-out word the vocabulary does not know (CROSS of COROLLA CROSS, CITY of PROMASTER
 * CITY, L of NAVIGATOR L) may make another vehicle, so the caller uses those only when the source has never filed
 * anything under the decoded name for the make (vPIC lists both the shorter and the longer model in such cases, so its
 * model list cannot tell them apart; the source's own use of the name does).
 */
export function shorterNames(facts, labels, { vocabOnly = false } = {}) {
  const mt = plainTokens(facts.model);
  const vocabRest = n => classify(mt.slice(n)).every(q => q.dim !== 'other' && q.dim !== 'steering'
    && (q.dim !== 'weight' || ((q.c.length === 4 || facts.work) && facts.weight === q.val)));
  return [...new Set((labels || []).filter(l => {
    const lt = nameTokens(l), c = lt.join('');
    return lt.length > 0 && lt.length < mt.length && lt.every((t, i) => mt[i] === t) && c.length >= 3 && !/^\d+$/.test(c)
      && (!vocabOnly || vocabRest(lt.length));
  }))];
}

/**
 * The parts of a 5-Star rating variant description that the VIN pins or rules out, read like a source name:
 * "2020 Chevrolet Silverado 1500 PU/CC 4WD" -> cab crew, drive all. Returns {fits, exact, unknown}.
 */
export function readVariant(description, facts) {
  let t = up(description).replace(/^\s*\d{4}\s+/, ' ');
  // "PU/CC", "PU/EC", "PU/RC": NHTSA's pickup cab codes in rating variants.
  t = t.replace(/\bPU\s*\/\s*CC\b/g, ' CREW CAB ').replace(/\bPU\s*\/\s*EC\b/g, ' EXTENDED CAB ').replace(/\bPU\s*\/\s*RC\b/g, ' REGULAR CAB ');
  const quals = classify(tokens(t)).filter(q => q.dim !== 'other').map(q => { const [state, by] = judge(q, facts, ''); return { ...q, state, by }; })
    .filter(q => q.state !== 'other');
  const contradicted = quals.some(q => q.state === 'contradicted');
  return { fits: !contradicted, exact: !contradicted && quals.every(q => q.state === 'pinned'), unknown: [...new Set(quals.filter(q => q.state === 'unknown').map(q => q.dim))] };
}

// ---- reviewed aliases ----

let aliasCache = null;
/** The reviewed alias entries (data-src/model-name-aliases.json). */
export function modelNameAliases(file = MODEL_NAME_ALIASES_FILE) {
  if (aliasCache && aliasCache.file === file) return aliasCache.entries;
  let entries = [];
  try { entries = JSON.parse(readFileSync(file, 'utf8')).aliases || []; } catch { entries = []; }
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
