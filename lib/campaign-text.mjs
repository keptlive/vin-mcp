/**
 * NHTSA's own campaign text (a recall's summary), read for two narrow questions (docs/model-names.md, "Campaign text").
 *
 * - setAsideByText: a campaign counted under a name NHTSA files several versions under (C250 for the C250 sedan and
 *   coupe, PROMASTER for every weight series, a general name such as SILVERADO) whose text names that name only with
 *   other bodies or other weight series ("2012-2015 C250 Coupe", "Ram Promaster 2500 and 3500"), never with the VIN's
 *   own and never on its own. Such a campaign is not counted; it is listed apart with the reason.
 * - namesVersion: a campaign filed under the plain name of a long version (ESCALADE for an Escalade ESV) whose text names
 *   the long version ("2015 model year Cadillac Escalade and Escalade ESV"). Such a campaign is counted.
 *
 * Plain textual evidence only. A mention of the name followed by a door count, by "chassis" alone ("conversion vans
 * built on Ford E-350 chassis": the platform, not a body), or by a list item the reader does not know ("Elantra sedan,
 * coupe and GT vehicles"), or a body that may be the same car in other words (SUV, wagon and hatchback; pickup and
 * chassis cab; "vans" for a cutaway or chassis cab; Mercedes-Benz's four-door "Coupe" CLA and CLS, which vPIC decodes
 * as sedans) leaves the campaign as it is. The VIN's body and weight series must be the decode's own
 * (lib/model-names.mjs vinNameFacts: never a value the decode checks filled in).
 */
import { tokens, classify, compact } from './model-names.mjs';

// Body words of NHTSA's campaign texts, as lib/model-names.mjs's body values.
const BODY_WORDS = new Map(Object.entries({
  SEDAN: 'sedan', SEDANS: 'sedan', SALOON: 'sedan',
  COUPE: 'coupe', COUPES: 'coupe',
  CONVERTIBLE: 'convertible', CONVERTIBLES: 'convertible', CABRIOLET: 'convertible', CABRIOLETS: 'convertible',
  CABRIO: 'convertible', CABRIOS: 'convertible', ROADSTER: 'convertible', ROADSTERS: 'convertible', SPYDER: 'convertible', SPIDER: 'convertible',
  WAGON: 'wagon', WAGONS: 'wagon', ESTATE: 'wagon', SPORTWAGEN: 'wagon', SPORTWAGON: 'wagon',
  HATCHBACK: 'hatchback', HATCHBACKS: 'hatchback',
  SUV: 'suv', SUVS: 'suv',
  PICKUP: 'pickup', PICKUPS: 'pickup',
  CUTAWAY: 'chassis', CUTAWAYS: 'chassis', INCOMPLETE: 'chassis',
  VAN: 'van', VANS: 'van',
}));
// Bodies that may name the same car in NHTSA's, the maker's and vPIC's words: never evidence of another body.
const SAME_CAR = [new Set(['suv', 'wagon', 'hatchback']), new Set(['pickup', 'chassis'])];
// A text word that may include the VIN's body: "vans" may be cutaway and chassis-cab vans too (never the reverse:
// "Express Cutaway" is no cargo van).
const COVERS = { van: ['chassis'] };
// Mercedes-Benz calls its four-door CLA and CLS (and the AMG GT 4-door) a "Coupe"; vPIC decodes them as sedans.
const FOUR_DOOR_COUPE = (make, family) => /MERCEDES/.test(make || '') && /^(AMG)?(CLA|CLS)|^AMGGT(43|53|63)/.test(compact(family));
// Words read past without changing what a mention says (AMG, 4MATIC, a cab, a powertrain, "Extended Cargo Vans").
const PASS_WORDS = new Set(['AMG', 'BLUETEC', 'BLUEEFFICIENCY', 'EXTENDED', 'CARGO', 'PASSENGER', 'WINDOW', 'REGULAR', 'DOUBLE',
  'CREW', 'QUAD', 'MEGA', 'HIGH', 'LOW', 'MEDIUM', 'ROOF', 'LONG', 'SHORT', 'WHEELBASE', 'WB', 'BOX', 'BED']);
const SEPARATORS = new Set([',', 'AND', 'OR', '&', '/']);
// Words that end a list item ("... and GT vehicles"; "Corvette Coupe vehicles."), and punctuation that ends a mention.
const END_WORDS = new Set(['VEHICLES', 'VEHICLE', 'MODELS', 'MODEL', 'TRUCKS', 'TRUCK', 'UNITS', 'CARS', '.', ';', '(', ')']);
const LENGTH_WORDS = new Set(['L', 'EL', 'XL', 'MAX', 'ESV', 'EXT', 'LWB']);

/** What one word after a mention says: {type, val, raw, skip} or null (an unknown word ends the mention). */
function wordAt(toks, i) {
  const t = toks[i], next = toks[i + 1];
  if (BODY_WORDS.has(t)) return { type: 'body', val: BODY_WORDS.get(t), raw: t };
  // "Chassis Cab" and "cab chassis" are a body; "chassis" alone is the platform ("vans built on Ford E-350 chassis")
  if (t === 'CHASSIS') {
    if (next === 'CAB' || next === 'CABS') return { type: 'body', val: 'chassis', raw: 'CHASSIS CAB', skip: 1 };
    if (toks[i - 1] === 'CAB' || toks[i - 1] === 'CABS') return { type: 'body', val: 'chassis', raw: 'CAB CHASSIS' };
    return { type: 'doubt', raw: t };
  }
  const w = t.match(/^([1-6])500(HD)?$/);
  if (w) return { type: 'weight', val: Number(w[1]), raw: t, heavy: Boolean(w[2]) };
  if (t === 'HD') return { type: 'duty', val: 'heavy', raw: t };
  if (t === 'LD') return { type: 'duty', val: 'light', raw: t };
  if ((t === 'LIGHT' || t === 'HEAVY' || t === 'SUPER') && next === 'DUTY') return { type: 'duty', val: t === 'LIGHT' ? 'light' : 'heavy', raw: `${t} DUTY`, skip: 1 };
  if (LENGTH_WORDS.has(t)) return { type: 'length', val: t, raw: t };
  if (/^(DOOR|DOORS|DR|\dDR|\dDOOR)$/.test(t) || (/^\d$/.test(t) && /^(DOOR|DOORS|DR)$/.test(next || ''))) return { type: 'doors', raw: t };
  if (PASS_WORDS.has(t)) return { type: 'pass', raw: t };
  const q = classify([t])[0];
  if (q && ['drive', 'power', 'cab'].includes(q.dim)) return { type: 'pass', raw: t };
  return null;
}

/** A name's words as a pattern for campaign text: letters and digits apart or together, words by spaces or hyphens. */
function namePattern(name) {
  const parts = tokens(name).map(t => t.replace(/\+$/, '').match(/[A-Z]+|[0-9]+/g).join('[\\s-]?'));
  return parts.length ? new RegExp(`(?<![A-Za-z0-9])${parts.join('[\\s-]*')}(?![A-Za-z0-9])`, 'gi') : null;
}

/** The family a campaign label names: the label without trailing drive, powertrain, body, cab, duty or length words. */
export function labelFamily(label) {
  const t = tokens(label);
  while (t.length > 1) {
    const q = classify([t[t.length - 1]])[0];
    if (!q || !['drive', 'power', 'body', 'cab', 'duty', 'length'].includes(q.dim)) break;
    t.pop();
  }
  return t.join(' ');
}

/** The words after a mention as elements: {sep}, {end}, or a word ({type, ...}; type 'unknown' for any other word). */
function readTail(toks) {
  const out = [];
  for (let i = 0; i < toks.length && out.length < 24; i++) {
    const t = toks[i];
    if (SEPARATORS.has(t)) { out.push({ sep: true, raw: t }); continue; }
    if (END_WORDS.has(t)) { out.push({ end: true, raw: t }); continue; }
    const w = wordAt(toks, i);
    out.push(w || { type: 'unknown', raw: t });
    i += w?.skip || 0;
  }
  return out;
}
const kindOf = e => (e.type === 'duty' ? 'weight' : e.type);

/**
 * Every mention of `name` in `text`, each with the body, weight, duty and length words that follow it
 * ("E400 4MATIC Wagon", "Promaster 2500 and 3500", "E-350 Wagons, Extended Wagons, Cargo Vans"). After a comma or
 * "and", a list continues only with more words of the kinds the mention already named, so "Promaster vans and 1500
 * pickups" names Promaster vans (the 1500 is the pickup's) and "F-150, Super Duty F-250" names the F-150 alone.
 * `doubt`: a door count, "chassis" alone, or a list item the reader does not know ("coupe and GT vehicles") follows.
 */
export function textMentions(text, name) {
  const re = namePattern(name);
  if (!re || !text) return [];
  const out = [];
  for (const m of String(text).matchAll(re)) {
    const tail = String(text).slice(m.index + m[0].length, m.index + m[0].length + 160).toUpperCase();
    const els = readTail(tail.match(/[A-Z0-9]+\+?|[,;.&/()]/g) || []);
    const got = { shown: m[0], bodies: new Map(), weights: new Set(), duty: null, lengths: new Set(), doubt: false, words: [] };
    const take = w => {
      if (w.type === 'body' && !got.bodies.has(w.val)) got.bodies.set(w.val, w.raw);
      if (w.type === 'weight') { got.weights.add(w.val); if (w.heavy) got.duty = 'heavy'; }
      if (w.type === 'duty') got.duty = w.val;
      if (w.type === 'length') got.lengths.add(w.val);
      if (w.type === 'doors' || w.type === 'doubt') got.doubt = true;
      if (!['pass', 'doubt'].includes(w.type)) got.words.push(w.raw);
    };
    // The words right after the name, up to a comma, "and", the end of the item or a word the reader does not know.
    const kinds = new Set();
    let i = 0;
    for (; i < els.length && !els[i].sep && !els[i].end && els[i].type !== 'unknown'; i++) {
      take(els[i]);
      if (['body', 'weight', 'length'].includes(kindOf(els[i]))) kinds.add(kindOf(els[i]));
    }
    // A list: each item after a comma or "and" (", and" is one) up to the next one or the end of the item.
    while (kinds.size && i < els.length && els[i].sep) {
      let j = i;
      while (j < els.length && els[j].sep) j++;
      const run = [];
      let k = j;
      for (; k < els.length && !els[k].sep && !els[k].end; k++) run.push(els[k]);
      const ended = k < els.length && els[k].end;
      if (run.some(e => e.type === 'doors' || e.type === 'doubt')) { got.doubt = true; break; }
      if (run.some(e => kinds.has(kindOf(e))) && run.every(e => kinds.has(kindOf(e)) || e.type === 'pass')) { run.forEach(take); i = k; continue; }
      if (ended && run.length && run.length <= 2 && run.every(e => e.type === 'unknown')) got.doubt = true;
      break;
    }
    out.push(got);
  }
  return out;
}

const titleWord = w => (/^[A-Z]{3,}$/.test(w) && !['SUV', 'ESV', 'EXT', 'LWB'].includes(w) ? w[0] + w.slice(1).toLowerCase() : w);
// `a`: a body the text names; `b`: the VIN's.
const sameBody = (a, b, make, family) => a === b || SAME_CAR.some(s => s.has(a) && s.has(b)) || (COVERS[a] || []).includes(b)
  || (FOUR_DOOR_COUPE(make, family) && ['coupe', 'sedan'].includes(a) && ['coupe', 'sedan'].includes(b));
const listText = words => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/**
 * Whether a counted campaign is set aside by its text. `label`: the NHTSA name it is filed under; `own`:
 * {make, bodies: [the VIN's bodies], weight: its weight series 1-6, or null}. Returns null (counted as it is) or
 * {reason, basis: 'body' | 'weight', named: [words]}.
 */
export function setAsideByText(summary, label, own) {
  if (!summary || !label || !own) return null;
  const family = labelFamily(label);
  if (compact(family).length < 3) return null;
  const labelQuals = classify(tokens(label));
  const mentions = textMentions(summary, family);
  if (!mentions.length || mentions.some(m => m.doubt)) return null;
  const shown = mentions[0].shown;
  // Body: every mention names a body, none the VIN's own (or the same car in other words); the label names no body.
  const bodies = (own.bodies || []).filter(Boolean);
  if (bodies.length && !labelQuals.some(q => q.dim === 'body') && mentions.every(m => m.bodies.size)
    && !mentions.some(m => [...m.bodies.keys()].some(b => bodies.some(o => sameBody(b, o, own.make, family))))) {
    const named = [...new Set(mentions.flatMap(m => [...m.bodies.values()].map(x => x.split(' ').map(titleWord).join(' '))))];
    return { basis: 'body', named, reason: `NHTSA's campaign text names the ${shown} ${listText(named)} only` };
  }
  // Weight series: every mention names a series or a duty, none the VIN's own; the label names no series.
  const w = own.weight;
  if (w && !labelQuals.some(q => q.dim === 'weight' && q.c.length === 4) && mentions.every(m => m.weights.size || m.duty)) {
    const ownNamed = m => m.weights.has(w) || (!m.weights.size && ((m.duty === 'light' && w === 1) || (m.duty === 'heavy' && w >= 2)));
    if (!mentions.some(ownNamed)) {
      const said = m => { const nums = m.words.filter(x => /^\d500/.test(x));
        return [listText(nums), ...m.words.filter(x => !nums.includes(x)).map(x => x.split(' ').map(titleWord).join(' '))].filter(Boolean).join(' '); };
      const named = [...new Set(mentions.map(said))];
      return { basis: 'weight', named, reason: `NHTSA's campaign text names the ${shown} ${listText(named)} only` };
    }
  }
  return null;
}

// A model year or range ("2015", "2021-2023", "2014 and 2015", "model year 2015 through 2017").
const YEARS = /\b((?:19|20)\d{2})(?:\s*(?:-|–|through|to|and)\s*((?:19|20)\d{2}))?\b/gi;
/** The model years the text gives just before `at` in its sentence: [from, to], or null when it gives none there. */
function yearsBefore(text, at) {
  const start = text.lastIndexOf('. ', at) + 1;
  let last = null;
  for (const m of text.slice(start, at).matchAll(YEARS)) last = [Number(m[1]), Number(m[2] || m[1])];
  return last;
}

/**
 * Whether a campaign's text names one of the vehicle's long-version names (`names`: "ESCALADE ESV", "YUKON XL") for
 * its model year (`year`): {reason, named} or null. The model years the text gives before the name, in the same
 * sentence, must include the vehicle's ("2024 Jeep Grand Cherokee L" is not a 2023's); a name without model years
 * before it counts.
 */
export function namesVersion(summary, names = [], year = null) {
  if (!summary) return null;
  const text = String(summary);
  for (const n of names) {
    const re = namePattern(n);
    for (const m of re ? text.matchAll(re) : []) {
      const ys = year ? yearsBefore(text, m.index) : null;
      if (ys && (year < Math.min(...ys) || year > Math.max(...ys))) continue;
      return { named: m[0], reason: `NHTSA's campaign text names the ${m[0].replace(/\s+/g, ' ')}${ys ? ` (${ys[0] === ys[1] ? ys[0] : `${ys[0]}-${ys[1]}`})` : ''}` };
    }
  }
  return null;
}
