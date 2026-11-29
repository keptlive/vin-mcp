/**
 * The names NHTSA's local datasets file a decoded VIN under (lib/model-names.mjs over the names each dataset lists for
 * the make and model year). Used by lib/reports.mjs before the recall, complaint and rating lookups.
 *
 * Each block is resolveNames()'s answer plus `decoded_model`, or null when the local copy cannot list its names
 * (missing, unreadable, stale, not crawled): the lookup then uses the decoded name, as before, and says nothing more.
 */
import { vinNameFacts, resolveNames, aliasesFor, modelNameAliases, familyGeneral, shorterNames, evOrLengthWords, qualifierWords, vpicListKnown, classify, nameTokens, compact, otherModelName, MODEL_NAME_ALIASES_FILE } from './model-names.mjs';
import { localRecallLabels, localComplaintModels, localRatingModels, localDataFallbackReason, datasetFile } from './nhtsa-local.mjs';
import { vpicMakeModelNames, vpicDbFile, warmVpicModelLists } from './vpic-local.mjs';
import { LRUCache } from './cache.mjs';

export const SOURCE_LABELS = Object.freeze({ recalls: "NHTSA's recall data", complaints: "NHTSA's complaint data", ratings: "NHTSA's 5-Star Safety Ratings" });

const NOT_CHECKED_NOTE = "vPIC's model list for the make could not be read, so NHTSA names that may belong to another model of the make (one that adds a word of the VIN's trim to the decoded name, or a general name beside it) could not be checked: they are not used or counted.";

const tokensAfter = (longer, shorter) => {
  const a = nameTokens(String(longer || '').replace(/\([^)]*\)/g, ' ')), b = nameTokens(shorter);
  return b.length < a.length && b.every((t, i) => a[i] === t) ? a.slice(b.length) : null;
};

/**
 * One source's answer for the decode. `usedEver`: whether the source has filed anything under the decoded name for the
 * make in any model year (true/false; null when unknown). General names (counted with the specific ones by recalls
 * and complaints, never by ratings, which are per version) are kept only when they are the vehicle's family
 * (familyGeneral), or the decoded name without qualifiers the decode itself states (shorterNames: PROMASTER for a
 * Promaster 2500, NAVIGATOR for a Navigator L). A general name that leaves out a battery-electric or long-version word
 * of the vehicle's own name (EQUINOX beside EQUINOX EV, YUKON beside YUKON XL) is a sibling sharing the nameplate:
 * related, never counted. When nothing else matches, such a stated shorter name is the general name alone
 * (`general_only`); one that leaves out any other word (IMPALA for an "Impala Limited", KICKS for a "Kicks Play") may be
 * another vehicle, so it is only "one of these" (candidates, count unknown), and only when the source has never used
 * the decoded name.
 */
function resolveIn(kind, facts, list, now, nearby, usedEver = null) {
  if (!list?.available || localDataFallbackReason(kind, list, now)) return null;
  const opts = { source: SOURCE_LABELS[kind], aliases: aliasesFor(facts, kind) };
  // MINI ratings: a name with another model's word (COOPER ROADSTER for a Cooper Convertible) rates that model, never
  // this one. Ratings only: recalls and complaints keep such names (docs/model-names.md, "MINI").
  const ownNames = names => (kind === 'ratings' ? (names || []).filter(l => !otherModelName(facts, l)) : names);
  const names = ownNames(list.names);
  let near = null;
  const nearNames = () => (near ??= ownNames(nearby()));
  let res = resolveNames(facts, names, { ...opts, nearby: nearNames });
  // Nothing of this model in the year's list (no campaign filed, no complaint yet, not rated): NHTSA's name for it from
  // the years either side, when one is exact, so the answer can say "none under SILVERADO 1500" rather than under vPIC's name.
  if (res.match === 'none') {
    const other = resolveNames(facts, nearNames(), opts);
    if (other.match === 'exact' && other.rule !== 'decoded_name') {
      const why = other.basis.length ? ` (${other.basis.join(', ')})` : '';
      res = { ...other, general: [], nearby_years: true,
        note: `${SOURCE_LABELS[kind]} names this vehicle ${other.names.join(' and ')} in the model years either side${why}; nothing is listed under that name for ${facts.year}.` };
    }
  }
  const listKnown = vpicListKnown(facts);
  const unchecked = new Set(res.unchecked || []);
  const finish = r => {
    const out = { ...r, decoded_model: facts.model, ...(kind === 'recalls' ? { text_facts: textFacts(facts, r, list.names) } : {}) };
    if (unchecked.size) { out.unchecked = [...unchecked]; out.note = [r.note, NOT_CHECKED_NOTE].filter(Boolean).join(' '); }
    return out;
  };
  if (kind === 'ratings') return finish({ ...res, general: [] });
  const short = shorterNames(facts, list.names);
  if (res.match === 'exact') {
    const passedOver = familyGeneral(facts, res.names, res.general);
    const family = res.nearby_years ? [] : short.filter(s => s.stated).map(s => s.name);
    let general = [...new Set([...passedOver, ...family])].filter(g => !res.names.includes(g));
    // A general name that leaves out a battery-electric or long-version word of the vehicle's own name (EQUINOX beside
    // EQUINOX EV or a decoded "Equinox EV"; F-150 beside F-150 LIGHTNING BEV; YUKON beside YUKON XL): the source files
    // that version under its own name, so the shorter one is the other vehicle sharing the nameplate, a sibling.
    // Battery-electric is read from the decode (the name the VIN pins says it, from the decode's powertrain or its
    // model name), never from the general name. An electric-only line named apart by drive or model number (EQS 580
    // 4MATIC beside EQS 580) keeps it as general, as do hybrids and plug-ins.
    const ownWords = g => [...res.names, facts.model].map(s => tokensAfter(s, g)).filter(Boolean);
    const sibling = g => ownWords(g).some(evOrLengthWords)
      || (facts.power === 'ev' && !res.nearby_years && res.rules?.includes('model_powertrain'));
    // A shorter name that leaves out a body or duty word of the decoded name (GENESIS for a "Genesis Coupe", COOPER for a
    // "Cooper Convertible", NPR for an "NPR-HD") while the source also names the model with that word: the shorter name
    // is the other body's, or the lighter model's: related, not counted. Without such a name it stays general.
    const keptWord = g => { const s = short.find(x => x.name === g); return s && s.left.some(q => ['body', 'duty'].includes(q.dim) && list.names.some(l => {
      const w = tokensAfter(l, g); return w && classify(w).some(x => x.dim === q.dim && x.val === q.val); })); };
    const siblings = general.filter(g => sibling(g) || (family.includes(g) && !passedOver.includes(g) && keptWord(g)));
    general = general.filter(g => !siblings.includes(g));
    // Without vPIC's model list a passed-over name whose specific name adds a word of another kind than a qualifier
    // (COROLLA beside a COROLLA ... name) cannot be checked against the make's other models: related, not counted.
    const needsList = g => passedOver.includes(g) && !res.names.some(s => { const w = tokensAfter(s, g); return w && qualifierWords(w); });
    if (!listKnown && general.some(needsList)) {
      unchecked.add('vpic_models');
      siblings.push(...general.filter(needsList));
      general = general.filter(g => !needsList(g));
    }
    res = { ...res, general, ...(siblings.length ? { siblings: [...new Set(siblings)] } : {}) };
  }
  if (res.match === 'none') {
    const counted = [], maybe = [];
    for (const s of short.filter(x => x.stated)) {
      // The plain nameplate of a battery-electric model ("Equinox EV" -> EQUINOX) when the source lists nothing under the
      // electric name: counted only when vPIC has no model of that plain name for the make and year (the nameplate is
      // electric only); otherwise it is shared with other powertrains, so "one of these".
      const ev = s.left.some(q => q.dim === 'power' && q.val === 'ev');
      if (ev && !(listKnown && !facts.makeModels.some(m => compact(m) === compact(s.name)))) {
        maybe.push(s.name);
        if (!listKnown) unchecked.add('vpic_models');
      } else counted.push(s.name);
    }
    if (counted.length) {
      const why = usedEver === false ? `has never used the name ${facts.model} for this make` : `lists nothing under the name ${facts.model} for ${facts.year}`;
      res = { ...res, general: counted, general_only: true, rule: 'shorter_name',
        note: `${SOURCE_LABELS[kind]} ${why}: it files the model under ${counted.join(' and ')}, with its other versions.` };
    } else if (maybe.length) {
      res = { ...res, match: 'candidates', names: maybe, general: [], rule: 'shorter_name', unknown: ['name'],
        note: `${SOURCE_LABELS[kind]} lists nothing under the name ${facts.model} for ${facts.year}. It may file this vehicle under ${maybe.join(' or ')}, the nameplate it shares with the model's other powertrains, so those are not counted.` };
    } else if (usedEver === false) {
      const other = short.filter(x => !x.stated);
      if (other.length) {
        const words = [...new Set(other.flatMap(x => x.left.map(q => q.raw)))].join(' ');
        res = { ...res, match: 'candidates', names: other.map(x => x.name), general: [], rule: 'shorter_name', unknown: ['name'],
          note: `${SOURCE_LABELS[kind]} has never used the name ${facts.model} for this make. It may file this vehicle under ${other.map(x => x.name).join(' or ')}, a name other vehicles share (${words} is not a version the VIN decode states), so those are not counted.` };
      }
    }
  }
  return finish(res);
}

/**
 * What the campaign-text check (lib/campaign-text.mjs) needs of the VIN: the bodies its decode states (vPIC's body
 * class, and a body word of its model, series or trim, such as the Coupe of "GLC-Class Coupe"; none the decode checks
 * filled in), its weight series (from its model, series or trim; never a motorcycle's engine size), and for a long
 * version its own long names ("ESCALADE ESV", "YUKON XL") and the plain names it is related under (ESCALADE, YUKON);
 * `labels`: the names NHTSA files the make's campaigns under that year (a list item that starts with one of them is
 * another vehicle: "Silverado HD, Traverse").
 */
function textFacts(facts, res, labels = []) {
  const bodies = new Set();
  if (facts.body && !facts.checked?.body) bodies.add(facts.body);
  for (const s of [facts.model, ...(facts.text || []).map(f => f.text)]) for (const q of classify(nameTokens(s))) if (q.dim === 'body') bodies.add(q.val);
  const longNames = [...new Set((res.names || []).map(n => {
    const t = nameTokens(n), i = t.findIndex((w, k) => k > 0 && classify([w])[0]?.dim === 'length');
    return i > 0 ? t.slice(0, i + 1).join(' ') : null;
  }).filter(Boolean))];
  const longSiblings = (res.siblings || []).filter(g => longNames.some(n => tokensAfter(n, g)?.length));
  return { make: facts.make, year: facts.year ?? null, bodies: [...bodies], weight: facts.weight && !facts.moto ? facts.weight : null, labels: labels || [],
    ...(longSiblings.length ? { long_names: longNames, long_siblings: longSiblings } : {}) };
}

/** Compact forms of the decoded name a source may have used: "Prius Prime (PHEV)" -> PRIUSPRIMEPHEV, PRIUSPRIME. */
const nameForms = model => [...new Set([compact(model), compact(String(model || '').replace(/\([^)]*\)/g, ' '))].filter(Boolean))];

// One resolution per decode, shared by a report's lookups and by /recalls, /complaints and /safety: keyed by the decode
// fields the resolution reads, and dropped when a file it reads is replaced (lib/cache.mjs: an answer from a replaced
// file is not kept).
const namesFiles = () => [vpicDbFile(), datasetFile('recalls'), datasetFile('complaints'), datasetFile('ratings'), MODEL_NAME_ALIASES_FILE];
const namesCache = new LRUCache(2000, 30 * 60 * 1000, { files: namesFiles });
/** Forget cached resolutions (tests). */
export function clearSourceNamesCache() { namesCache.clear(); }
const decodeKey = (d, official) => {
  const v = d?.vehicle || {}, e = d?.engine || {}, r = d?.raw || {};
  const pick = o => o && [o.transmission?.drive_type ?? null, o.engine?.fuel_type ?? null, o.engine?.ev_type ?? null, o.raw?.FuelTypeSecondary ?? null, o.vehicle?.body_class ?? null];
  return JSON.stringify([v.year, v.make, v.model, v.trim, v.body_class, v.doors, v.vehicle_type, e.fuel_type, e.ev_type, d?.transmission?.drive_type, d?.dimensions?.gvwr,
    r.Series, r.Series2, r.Trim, r.Trim2, r.BodyCabType, r.PlantCity, r.SteeringLocation, r.GVWR, r.FuelTypeSecondary, pick(official)]);
};

/**
 * {facts, recalls, complaints, ratings} for a parsed (checked) decode. `opts.official`: the decode before mcp.vin's
 * decode checks, so a value they filled in is never presented as the VIN's own. Options (tests): {recalls, complaints,
 * ratings} = options for lib/nhtsa-local.mjs ({file}), {now}, {makeModels} (vPIC's model list; null = unavailable).
 * Answers for the default files are cached (namesCache).
 */
export function nhtsaSourceNames(decoded, opts = {}) {
  const custom = Object.keys(opts).some(k => k !== 'official');
  const key = custom ? null : decodeKey(decoded, opts.official);
  if (key) { const hit = namesCache.get(key); if (hit) return hit; }
  const { out, failed } = resolveAll(decoded, opts);
  if (key && !failed) namesCache.set(key, out);
  return out;
}

/** {out, failed}: `failed` when a dataset could not be read part-way (the answer is not cached). */
function resolveAll(decoded, opts) {
  const facts = vinNameFacts(decoded, opts.official || null);
  facts.makeModels = 'makeModels' in opts ? opts.makeModels : vpicMakeModelNames(facts.make, { ...(opts.vpic || {}), year: facts.year });
  const out = { facts, recalls: null, complaints: null, ratings: null };
  if (!facts.make || !facts.model || !facts.year) return { out, failed: false };
  const y = facts.year, around = [y - 1, y + 1];
  const names = (fn, pick) => () => around.flatMap(yy => { try { const r = fn(yy); return r.available ? pick(r) : []; } catch { return []; } });
  try {
    const forms = nameForms(facts.model);
    const recallLabels = yy => localRecallLabels({ makes: [facts.make], year: yy }, opts.recalls || {});
    const rl = localRecallLabels({ makes: [facts.make], year: y, names: forms }, opts.recalls || {});
    out.recalls = resolveIn('recalls', facts, rl.available ? { ...rl, names: rl.labels.map(l => l.model) } : rl, opts.now,
      names(recallLabels, r => r.labels.map(l => l.model)), rl.available && rl.used_names ? forms.some(f => rl.used_names.has(f)) : null);
    const complaintModels = yy => localComplaintModels(facts.make, yy, opts.complaints || {});
    const cm = complaintModels(y);
    out.complaints = resolveIn('complaints', facts, cm.available ? { ...cm, names: cm.models } : cm, opts.now, names(complaintModels, r => r.models),
      cm.available && Array.isArray(cm.all_models) ? cm.all_models.some(m => forms.includes(compact(m))) : null);
    const ratingModels = yy => localRatingModels(facts.make, yy, opts.ratings || {});
    const rt = ratingModels(y);
    out.ratings = resolveIn('ratings', facts, rt.available ? { ...rt, names: rt.models } : rt, opts.now, names(ratingModels, r => r.models));
  } catch (err) {
    console.error('[source-names] resolution failed:', err?.message || err);
    return { out: { ...out, recalls: out.recalls ?? null }, failed: true };
  }
  return { out, failed: facts.makeModels === null };   // vPIC's list unreadable (mid-swap): try again next time
}

/**
 * Open the datasets and read vPIC's make/model lists ahead of the first report: at server start, and again when a
 * monthly refresh replaced vpic.db (checked every minute by the server), so no visitor's request pays for it.
 */
export function warmSourceNames({ year = new Date().getFullYear() } = {}) {
  try {
    modelNameAliases();   // logs an error at start when the reviewed aliases file is missing
    warmVpicModelLists(['FORD']);
    vpicMakeModelNames('FORD', { year });
    localRecallLabels({ makes: ['FORD'], year });
    localComplaintModels('FORD', year);
    localRatingModels('FORD', year);
  } catch (err) { console.error('[source-names] warm-up failed:', err?.message || err); }
}

/** The labels a lookup uses: the resolved exact names, else the decoded name (the "specific" names of a count). */
export function lookupNames(model, names) {
  return names?.match === 'exact' && names.rule !== 'decoded_name' && names.names?.length ? names.names : [model];
}

/**
 * The general names a recall or complaint count adds to the specific ones: the vehicle's family name passed over for a
 * more specific one (SILVERADO beside SILVERADO 1500), or the only name the source uses (PROMASTER for a Promaster
 * 2500). Never with "one of these" candidates.
 */
export function generalNames(names) {
  return (names?.match === 'exact' || names?.general_only) && names.general?.length ? names.general : [];
}

/** Plain names of the vehicle's nameplate (EQUINOX for an EQUINOX EV, YUKON for a YUKON XL): related as siblings, never counted. */
export function siblingNames(names) {
  return names?.match === 'exact' && names.siblings?.length ? names.siblings : [];
}

/**
 * One line for a count with a general part, values first: "20 campaigns: 6 filed under SILVERADO 1500, 14 under
 * SILVERADO (all versions)." Null when the general part adds nothing.
 */
export function countSplitText(total, split, noun) {
  const s = split?.specific, g = split?.general, t = split?.text;
  if (!s || !g) return null;
  const n = v => Number(v).toLocaleString('en-US'), pl = v => `${n(v)} ${noun}${v === 1 ? '' : 's'}`;
  // Campaigns under a long version's plain name whose text names the long version (lib/reports.mjs withCampaignText).
  if (t?.count) {
    const parts = [s.count ? `${n(s.count)} filed under ${s.names.join(' and ')}` : null, g.count ? `${n(g.count)} under ${g.names.join(' and ')} (all versions)` : null,
      `${n(t.count)} under ${t.names.join(' and ')} whose text names this version`].filter(Boolean);
    return `${pl(total)}: ${parts.join(', ')}.`;
  }
  if (g.count === null) return `${pl(s.count)} filed under ${s.names.join(' and ')}; those under ${g.names.join(' and ')} (all versions) could not be checked, so the count may be incomplete.`;
  if (!g.count) return null;
  if (!s.count) return `${pl(total)}, all filed under ${g.names.join(' and ')} (all versions).`;
  return `${pl(total)}: ${n(s.count)} filed under ${s.names.join(' and ')}, ${n(g.count)} under ${g.names.join(' and ')} (all versions).`;
}

/** The public `name_resolution` block of an answer (null when the decoded name was used as it is). */
export function nameResolutionBlock(names) {
  const unchecked = names?.unchecked?.length ? { unchecked: names.unchecked } : {};
  if (names?.general_only) {
    return { match: 'general_only', decoded_model: names.decoded_model, source_names: [], rule: names.rule, general_names: names.general, ...unchecked, note: names.note };
  }
  if (!names || names.match === 'none' || (names.match === 'exact' && names.rule === 'decoded_name' && !names.unchecked?.length)) {
    return names?.unchecked?.length ? { match: 'none', decoded_model: names.decoded_model, source_names: [], rule: null, ...unchecked, note: names.note } : null;
  }
  return {
    match: names.match === 'exact' ? 'exact' : 'one_of',
    decoded_model: names.decoded_model,
    source_names: names.names,
    rule: names.rule,
    ...(names.basis?.length ? { basis: names.basis } : {}),
    ...(names.unknown?.length ? { unknown: names.unknown } : {}),
    ...(names.general?.length ? { general_names: names.general } : {}),
    ...unchecked,
    note: names.note,
  };
}

/** One source's answer from a name list already read (tests: the rules of resolveIn without the data files). */
export { resolveIn as resolveSourceList };
