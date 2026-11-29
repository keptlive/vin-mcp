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
 * Plain textual evidence only, and doubt always leaves a campaign as it was before the text was read: a set-aside
 * campaign then counts, and a long version's plain-name campaign then does not. Doubt: a door count after the name,
 * "chassis" alone ("conversion vans built on Ford E-350 chassis": the platform, not a body), a list item that does not
 * plainly go on with the list ("325i sedans, coupes, convertibles, and Sport Wagons"; "2500, 3500 and 4500 series" is
 * read, "2500/3500 pickup trucks heavy duty cab chassis" is not) unless it plainly starts another vehicle (a model
 * year, a make, another of the make's NHTSA names), the VIN's own body or weight series anywhere in the text that does
 * not belong to the name's own mentions or to another of the make's names ("also cab chassis models"), or a body
 * that may be the same car in other words (SUV, wagon and hatchback; SUV and coupe, as vPIC decodes a GLE Coupe;
 * pickup and chassis cab; "vans" for a cutaway or chassis cab; Mercedes-Benz's four-door "Coupe" CLA and CLS, which
 * vPIC decodes as sedans). The VIN's body and weight series must be the decode's own (lib/model-names.mjs
 * vinNameFacts: never a value the decode checks filled in).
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
// vPIC decodes a coupe-shaped SUV (GLE Coupe, X6) as an SUV: SUV against coupe is never evidence either.
const SAME_CAR = [new Set(['suv', 'wagon', 'hatchback']), new Set(['suv', 'coupe']), new Set(['pickup', 'chassis'])];
// A text word that may include the VIN's body: "vans" may be cutaway and chassis-cab vans too (never the reverse:
// "Express Cutaway" is no cargo van).
const COVERS = { van: ['chassis'] };
// Mercedes-Benz calls its four-door CLA and CLS (and the AMG GT 4-door) a "Coupe"; vPIC decodes them as sedans.
const FOUR_DOOR_COUPE = (make, family) => /MERCEDES/.test(make || '') && /^(AMG)?(CLA|CLS)|^AMGGT(43|53|63)/.test(compact(family));
// Words read past without changing what a mention says (AMG, 4MATIC, a cab, a powertrain, "Extended Cargo Vans").
const PASS_WORDS = new Set(['AMG', 'BLUETEC', 'BLUEEFFICIENCY', 'EXTENDED', 'CARGO', 'PASSENGER', 'WINDOW', 'REGULAR', 'DOUBLE',
  'CREW', 'QUAD', 'MEGA', 'CAB', 'CABS', 'HIGH', 'LOW', 'MEDIUM', 'ROOF', 'LONG', 'SHORT', 'WHEELBASE', 'WB', 'BOX', 'BED', 'SERIES']);
const SEPARATORS = new Set([',', 'AND', 'OR', '&', '/']);
// Words that end a list item ("... and GT vehicles"; "Corvette Coupe vehicles."), and punctuation that ends a mention.
const END_WORDS = new Set(['VEHICLES', 'VEHICLE', 'MODELS', 'MODEL', 'TRUCKS', 'TRUCK', 'UNITS', 'CARS', '.', ';', '(', ')']);
const LENGTH_WORDS = new Set(['L', 'EL', 'XL', 'MAX', 'ESV', 'EXT', 'LWB']);
const PUNCT = new Set(['.', ';', '(', ')']);
// Make words that start another vehicle in a list ("Chevrolet Silverado 1500 and GMC Sierra 1500").
const MAKE_WORDS = new Set(['ACURA', 'ALFA', 'ASTON', 'AUDI', 'BENTLEY', 'BMW', 'BUICK', 'CADILLAC', 'CHEVROLET', 'CHEVY', 'CHRYSLER',
  'DAEWOO', 'DODGE', 'EAGLE', 'FERRARI', 'FIAT', 'FISKER', 'FORD', 'FREIGHTLINER', 'GENESIS', 'GEO', 'GMC', 'HINO', 'HONDA', 'HUMMER',
  'HYUNDAI', 'INFINITI', 'INTERNATIONAL', 'ISUZU', 'JAGUAR', 'JEEP', 'KENWORTH', 'KIA', 'LAMBORGHINI', 'LAND', 'LEXUS', 'LINCOLN',
  'LOTUS', 'LUCID', 'MACK', 'MASERATI', 'MAZDA', 'MCLAREN', 'MERCEDES', 'BENZ', 'MERCURY', 'MINI', 'MITSUBISHI', 'NAVISTAR', 'NISSAN',
  'OLDSMOBILE', 'PETERBILT', 'PLYMOUTH', 'POLESTAR', 'PONTIAC', 'PORSCHE', 'RIVIAN', 'ROLLS', 'SAAB', 'SATURN', 'SCION', 'SMART',
  'STERLING', 'SUBARU', 'SUZUKI', 'TESLA', 'TOYOTA', 'VOLKSWAGEN', 'VW', 'VOLVO', 'WORKHORSE']);
const YEAR_WORD = /^(19|20)\d{2}$/;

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
  // "4-Matic", "4 MATIC": Mercedes-Benz's all-wheel drive, as 4MATIC
  if (t === '4' && next === 'MATIC') return { type: 'pass', raw: '4MATIC', skip: 1 };
  if (t === 'MATIC' && toks[i - 1] === '4') return { type: 'pass', raw: t };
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

const READER_TYPES = new Set(['body', 'weight', 'duty', 'length', 'doors', 'doubt']);
const isReader = e => READER_TYPES.has(e?.type);

// Words that may lead another vehicle in a list: "certain", "MY", a count ("one GLC300", "1 MY 2006 Ford E-150").
const LEAD_WORDS = new Set(['CERTAIN', 'SOME', 'SELECT', 'MY', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN']);
// Words that start the rest of a sentence, not another list item ("..., equipped with", "Roadsters fitted with").
const CLAUSE_WORDS = new Set(['EQUIPPED', 'MANUFACTURED', 'BUILT', 'PRODUCED', 'ASSEMBLED', 'SOLD', 'FITTED', 'MODIFIED',
  'CONVERTED', 'ORIGINALLY', 'REGISTERED', 'USED', 'OFFERED', 'WITH', 'WITHOUT', 'THAT', 'WHICH', 'WHERE', 'WHEN', 'IN', 'ON',
  'FOR', 'FROM', 'THE', 'A', 'AN', 'AS', 'WERE', 'WAS', 'ARE', 'IS', 'MAY', 'DURING', 'BETWEEN', 'BUT', 'INCLUDING']);
const sortedKey = raws => [...raws].sort().join(' ');
/**
 * Whether a list item plainly starts another vehicle: the name itself again (read as its own mention), another of the
 * make's NHTSA names (`labels`: "Tahoe", "CLS 550", "C43 AMG" for "AMG C43", "F-350 Super Duty" for "F-350 SD"), or a
 * make, a model year, "certain" or a count followed by a word the reader does not know ("GMC Sierra 1500", "2012-2014
 * E350 Cabrio", "MY 2007 Eclipse Spyder"; not "2019 3500"). Its first word must be no body or weight word of its own.
 */
function startsOther(run, family, labels) {
  if (!run[0] || (run[0].type !== 'unknown' && run[0].raw !== 'AMG')) return false;
  const raws = run.map(e => e.raw), fam = compact(family);
  for (let n = 1; n <= Math.min(3, raws.length); n++) {
    const c = compact(raws.slice(0, n).join(''));
    if (c === fam || labels?.compact.has(c) || labels?.sorted.has(sortedKey(raws.slice(0, n)))) return true;
  }
  let k = 0;
  while (k < run.length && (YEAR_WORD.test(raws[k]) || LEAD_WORDS.has(raws[k]) || /^\d{1,3}$/.test(raws[k]) || MAKE_WORDS.has(raws[k]))) k++;
  return k > 0 && (k === run.length || run[k].type === 'unknown');
}

/**
 * Every mention of `name` in `text`, each with the body, weight, duty and length words that follow it
 * ("E400 4MATIC Wagon", "Promaster 2500 and 3500", "E-350 Wagons, Extended Wagons, Cargo Vans"). After a comma, "and"
 * or "/", a list goes on only with an item of the kinds the mention already named (and words that say no version, such
 * as 4MATIC or Extended); an item that plainly starts another vehicle (startsOther) ends it; any other item is doubt
 * ("Sport Wagons", "3500 pickup", "5500 cab chassis", "GT vehicles", "SLS AMG Cabrio" when SLS is none of the make's
 * names). A word that starts the rest of the sentence ends the list ("Coupes and Roadsters fitted with ...", ", equipped
 * with ..."), unless a body or weight word follows it in the same item. A body or weight word after a word the reader
 * does not know in the same item is doubt, and so is one right after an end word ("pickup trucks heavy duty cab
 * chassis"). `labels`: labelSet() of the make's NHTSA names. `doubt`: the mention says nothing the reader can rely on
 * (`why`: the words that made it doubt).
 */
export function textMentions(text, name, labels = null) {
  const re = namePattern(name);
  if (!re || !text) return [];
  const out = [];
  for (const m of String(text).matchAll(re)) {
    const tail = String(text).slice(m.index + m[0].length, m.index + m[0].length + 200).toUpperCase();
    const els = readTail(tail.match(/[A-Z0-9]+\+?|[,;.&/()]/g) || []);
    const got = { shown: m[0], bodies: new Map(), weights: new Set(), duty: null, lengths: new Set(), doubt: false, words: [], items: 1 };
    const take = w => {
      if (w.type === 'body' && !got.bodies.has(w.val)) got.bodies.set(w.val, w.raw);
      if (w.type === 'weight') { got.weights.add(w.val); if (w.heavy) got.duty = 'heavy'; }
      if (w.type === 'duty') got.duty = w.val;
      if (w.type === 'length') got.lengths.add(w.val);
      if ((w.type === 'doors' || w.type === 'doubt') && !got.doubt) { got.doubt = true; got.why = `word: ${w.raw}`; }
      if (!['pass', 'doubt'].includes(w.type)) got.words.push(w.raw);
    };
    // The words right after the name, up to a comma, "and", the end of the item or a word the reader does not know.
    const kinds = new Set();
    let i = 0;
    for (; i < els.length && !els[i].sep && !els[i].end && els[i].type !== 'unknown'; i++) {
      take(els[i]);
      if (['body', 'weight', 'length'].includes(kindOf(els[i]))) kinds.add(kindOf(els[i]));
    }
    // The rest of that item, past a word the reader does not know: a body or weight word there is doubt.
    if (i < els.length && els[i].type === 'unknown') {
      for (; i < els.length && !els[i].sep && !els[i].end; i++) if (isReader(els[i]) && !got.doubt) { got.doubt = true; got.why = `after an unknown word: ${els[i].raw}`; }
    }
    // A list: each item after a comma, "and" or "/" (", and" is one) up to the next one or the end of the item.
    while (!got.doubt && kinds.size && i < els.length) {
      if (els[i].end) {
        if (PUNCT.has(els[i].raw)) break;
        i++;   // "vehicles", "trucks": the item ends; a separator may still go on with the list
        if (i < els.length && !els[i].sep) { if (isReader(els[i])) { got.doubt = true; got.why = `after ${els[i - 1].raw}: ${els[i].raw}`; } break; }
        continue;
      }
      if (!els[i].sep) break;
      let j = i;
      while (j < els.length && els[j].sep) j++;
      let k = j;
      while (k < els.length && !els[k].sep && !els[k].end) k++;
      const run = els.slice(j, k);
      if (!run.length) break;
      const why = `item: ${run.map(e => e.raw).join(' ')}`;
      // The item's words up to a word that starts the rest of the sentence ("Roadsters fitted with ..."); a body or
      // weight word past that word is doubt.
      const c = run.findIndex(e => e.type === 'unknown' && CLAUSE_WORDS.has(e.raw));
      const item = c < 0 ? run : run.slice(0, c);
      if (c >= 0 && run.slice(c).some(isReader)) { got.doubt = true; got.why = why; break; }
      if (item.some(e => e.type === 'doors' || e.type === 'doubt')) { got.doubt = true; got.why = why; break; }
      // Words of the kinds the mention named, or only words that say no version ("Double Cab"): the list goes on.
      const clean = item.length && item.every(e => kinds.has(kindOf(e)) || e.type === 'pass');
      if (clean) { item.forEach(take); got.items++; }
      if (clean && c < 0) { i = k; continue; }
      if (!clean && item.length && !startsOther(item, name, labels)) { got.doubt = true; got.why = why; }
      break;
    }
    out.push(got);
  }
  return out;
}

const TEXT_WORDS = /[A-Z0-9]+\+?|[,;.&/()]/g;
const stepsBack = (toks, h) => {   // a body, weight, duty, length or pass word, or a list separator, before a word
  if (SEPARATORS.has(toks[h])) return true;
  if (toks[h] === 'DUTY' && ['LIGHT', 'HEAVY', 'SUPER'].includes(toks[h - 1])) return true;
  const w = wordAt(toks, h);
  return Boolean(w) && ['body', 'weight', 'duty', 'length', 'pass'].includes(w.type);
};
/**
 * Whether the word at `i` belongs to the name itself (its mentions were read word by word) or to another of the make's
 * NHTSA names ("C300 Cabrio" in a C250 campaign; "Sierra 2500 HD" in a Silverado 1500 one): past body, weight and pass
 * words and list separators, the word before them is the name or one of `labels`. Anything else ("vehicles", "the",
 * an unknown name) is not known to belong to another vehicle.
 */
function belongsToAName(toks, i, family, labels) {
  let h = i - 1;
  while (h >= 0 && stepsBack(toks, h)) h--;
  // the pass words right after the name may be part of it ("C63 AMG Sedan": NHTSA's AMG C63)
  const after = [];
  for (let j = h + 1; j < i && wordAt(toks, j)?.type === 'pass'; j++) after.push(toks[j]);
  for (let n = 1; n <= 3 && h - n + 1 >= 0; n++) {
    const base = toks.slice(h - n + 1, h + 1);
    if (base.some(t => /^[,;.&/()]$/.test(t))) break;
    for (let k = 0; k <= after.length; k++) {
      const part = [...base, ...after.slice(0, k)], c = compact(part.join(''));
      if (c === compact(family) || labels?.compact.has(c) || labels?.sorted.has(sortedKey(part))) return true;
    }
  }
  return false;
}

/**
 * Whether the text uses one of the VIN's own bodies, or a body that may be the same car, anywhere that is not known to
 * belong to the name's own mentions or to another of the make's names: "the recall also includes cab chassis models".
 */
function textNamesBody(text, bodies, make, family, labels) {
  const toks = String(text).toUpperCase().match(TEXT_WORDS) || [];
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i] === 'CHASSIS' ? { type: 'body', val: 'chassis' } : wordAt(toks, i);
    if (w?.type === 'body' && bodies.some(o => sameBody(w.val, o, make, family)) && !belongsToAName(toks, i, family, labels)) return true;
  }
  return false;
}

/** The same for the VIN's own weight series (1500 ... 5500) or its duty ("light duty"; "HD"). */
function textNamesWeight(text, w, family, labels) {
  const toks = String(text).toUpperCase().match(TEXT_WORDS) || [];
  for (let i = 0; i < toks.length; i++) {
    const x = wordAt(toks, i);
    const own = (x?.type === 'weight' && (x.val === w || (x.heavy && w >= 2))) || (x?.type === 'duty' && (x.val === 'light' ? w === 1 : w >= 2));
    if (own && !belongsToAName(toks, i, family, labels)) return true;
  }
  return false;
}

const titleWord = w => (/^[A-Z]{3,}$/.test(w) && !['SUV', 'ESV', 'EXT', 'LWB'].includes(w) ? w[0] + w.slice(1).toLowerCase() : w);
// `a`: a body the text names; `b`: the VIN's.
const sameBody = (a, b, make, family) => a === b || SAME_CAR.some(s => s.has(a) && s.has(b)) || (COVERS[a] || []).includes(b)
  || (FOUR_DOOR_COUPE(make, family) && ['coupe', 'sedan'].includes(a) && ['coupe', 'sedan'].includes(b));
const listText = words => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

// The make's NHTSA names in compact form, once per list (a resolution's text facts are shared by its campaigns).
const labelSets = new WeakMap();
export function labelSet(list) {
  if (!Array.isArray(list) || !list.length) return null;
  let set = labelSets.get(list);
  if (!set) {
    const names = [...new Set(list.flatMap(l => [l, labelFamily(l)]))].filter(l => compact(l).length >= 3 || /\d/.test(l));
    labelSets.set(list, set = { compact: new Set(names.map(compact)), sorted: new Set(names.map(l => sortedKey(l.toUpperCase().match(/[A-Z0-9]+/g) || []))) });
  }
  return set;
}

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
  const labels = labelSet(own.labels);
  const mentions = textMentions(summary, family, labels);
  if (!mentions.length || mentions.some(m => m.doubt)) return null;
  const shown = mentions[0].shown;
  // Body: every mention names a body, none the VIN's own (or the same car in other words), and the text uses none of
  // those words anywhere; the label names no body.
  const bodies = (own.bodies || []).filter(Boolean);
  if (bodies.length && !labelQuals.some(q => q.dim === 'body') && mentions.every(m => m.bodies.size)
    && !mentions.some(m => [...m.bodies.keys()].some(b => bodies.some(o => sameBody(b, o, own.make, family))))
    && !textNamesBody(summary, bodies, own.make, family, labels)) {
    const byBody = new Map();   // one word per body: "Passat sedans and wagon, ... Passat sedan" -> Sedans and Wagon
    for (const m of mentions) for (const [b, x] of m.bodies) if (!byBody.has(b)) byBody.set(b, x.split(' ').map(titleWord).join(' '));
    const named = [...byBody.values()];
    return { basis: 'body', named, reason: `NHTSA's campaign text names the ${shown} ${listText(named)} only` };
  }
  // Weight series: every mention names a series or a duty, none the VIN's own, and the text names its series or duty
  // nowhere; the label names no series.
  const w = own.weight;
  if (w && !labelQuals.some(q => q.dim === 'weight' && q.c.length === 4) && mentions.every(m => m.weights.size || m.duty)) {
    const ownNamed = m => m.weights.has(w) || (!m.weights.size && ((m.duty === 'light' && w === 1) || (m.duty === 'heavy' && w >= 2)));
    if (!mentions.some(ownNamed) && !textNamesWeight(summary, w, family, labels)) {
      const said = m => { const nums = m.words.filter(x => /^\d500/.test(x));
        return [listText(nums), ...m.words.filter(x => !nums.includes(x)).map(x => x.split(' ').map(titleWord).join(' '))].filter(Boolean).join(' '); };
      const named = [...new Set(mentions.map(said))];
      return { basis: 'weight', named, reason: `NHTSA's campaign text names the ${shown} ${listText(named)} only` };
    }
  }
  return null;
}

// Model years: "2015", "2021-2023", "2015 through 2017" (ranges); "2020 and 2023", "2021, 2022, and 2023" (lists).
const YEAR_RUN = /\b(?:19|20)\d{2}\b(?:\s*(?:-|–|through|thru|to|and|&|,|, and)\s*(?:19|20)\d{2}\b)*/gi;
const RANGE_JOIN = /^\s*(?:-|–|through|thru|to)\s*$/i;
/** The model years one year expression gives, as a set. */
function yearSet(expr) {
  const parts = expr.split(/((?:19|20)\d{2})/).filter(x => x !== '');
  const years = new Set();
  let prev = null, join = null;
  for (const p of parts) {
    if (/^(19|20)\d{2}$/.test(p)) {
      const y = Number(p);
      if (prev !== null && join !== null && RANGE_JOIN.test(join)) for (let k = Math.min(prev, y); k <= Math.max(prev, y); k++) years.add(k);
      years.add(y);
      prev = y; join = null;
    } else join = p;
  }
  return years;
}
// A sentence ends at ". " after a word of two or more lower-case letters, three or more capitals, a digit, a closing
// bracket or quote ("U.S. is" does not end one; "(feature code MYC).  The" does).
const SENTENCE_END = /(?:[a-z]{2}|[A-Z]{3,}|\d|[)"'”’])\.(?:\s+|$)/g;
const sentenceStart = (text, at) => {
  let s = 0;
  for (const m of text.slice(0, at).matchAll(SENTENCE_END)) s = m.index + m[0].length;
  return s;
};
const sentenceEnd = (text, at) => {
  const m = new RegExp(SENTENCE_END.source, 'g');
  m.lastIndex = at;
  const r = m.exec(text);
  return r ? r.index + r[0].length : text.length;
};
// A mention the text negates: a negation in the few words before it ("excluding the Grand Cherokee L", "other than
// the Escalade ESV", "but not the Grand Cherokee L"), or "is not" / "not affected" in the few words after it ("Grand
// Cherokee L vehicles are not affected"). A "not" that only narrows the vehicles ("vehicles not equipped with automatic
// high beams") or that is in another sentence does not negate it.
const NEG_BEFORE = /(?:\b(?:except|excluding|excludes|exclude|excluded|other than|without)\b[^.;:]{0,40}|\b(?:not|nor|non)\b[\s-]+(?:\S+\s+){0,3})$/i;
const NEG_AFTER = /^\W*(?:\S+\s+){0,4}?(?:(?:is|are|was|were)\s+not\b|not\s+(?:affected|included|involved|part|subject|recalled|covered)\b)/i;
// Years the text takes out after the name ("2021-2023 Grand Cherokee L vehicles, except 2022 models").
const YEARS_OUT = /\b(?:except|excluding|other than|but not)\s+(?:the\s+|model\s+years?\s+|MY\s+)?((?:19|20)\d{2}\b(?:\s*(?:-|–|through|thru|to|and|&|,|, and)\s*(?:19|20)\d{2}\b)*)/i;
// Words that may stand right before a long version's name: a make, a model year, "and", "the" ... Any other word may
// make it another vehicle's name ("Grand Wagoneer L" is no Wagoneer L).
const BEFORE_NAME = new Set(['AND', 'OR', 'THE', 'CERTAIN', 'SOME', 'ALL', 'OF', 'AS', 'INCLUDING', 'YEAR', 'MY', 'MODEL', 'RECALLING', 'AFFECTED']);

/**
 * Whether a campaign's text names one of the vehicle's long-version names (`names`: "ESCALADE ESV", "YUKON XL") for
 * its model year (`year`): {reason, named} or null. Doubt leaves the campaign uncounted, as before the text was read:
 * the model years the text gives last before the name in its sentence (else after it there) must include the
 * vehicle's ("2024 Jeep Grand Cherokee L" is not a 2023's; "2020 and 2023" is no 2021; "except 2022" takes 2022 out);
 * a negated mention is never read as naming it (NEG_BEFORE, NEG_AFTER); the word before the name must be a make, a
 * year or a plain word ("Grand Wagoneer L" is not the Wagoneer L).
 */
export function namesVersion(summary, names = [], year = null) {
  if (!summary) return null;
  const text = String(summary);
  for (const n of names) {
    const re = namePattern(n);
    for (const m of re ? text.matchAll(re) : []) {
      const start = sentenceStart(text, m.index), end = sentenceEnd(text, m.index + m[0].length);
      if (NEG_BEFORE.test(text.slice(start, m.index)) || NEG_AFTER.test(text.slice(m.index + m[0].length, end))) continue;
      const before = text.slice(0, m.index).match(/([A-Za-z]+)[\s-]*$/);
      if (before && !MAKE_WORDS.has(before[1].toUpperCase()) && !BEFORE_NAME.has(before[1].toUpperCase())) continue;
      let ys = null;
      if (year) {
        let last = null;
        for (const y of text.slice(start, m.index).matchAll(YEAR_RUN)) last = y[0];
        if (last === null) for (const y of text.slice(m.index + m[0].length, end).matchAll(YEAR_RUN)) { last = y[0]; break; }
        ys = last === null ? null : yearSet(last);
        const out = text.slice(m.index + m[0].length, end).match(YEARS_OUT);
        if (ys && out) for (const y of yearSet(out[1])) ys.delete(y);
        if (ys && !ys.has(year)) continue;
      }
      const shown = ys ? [...ys].sort((a, b) => a - b) : null;
      const span = shown ? (shown.length === 1 ? `${shown[0]}` : shown.every((y, k) => k === 0 || y === shown[k - 1] + 1) ? `${shown[0]}-${shown.at(-1)}` : shown.join(', ')) : null;
      return { named: m[0], reason: `NHTSA's campaign text names the ${m[0].replace(/\s+/g, ' ')}${span ? ` (${span})` : ''}` };
    }
  }
  return null;
}
