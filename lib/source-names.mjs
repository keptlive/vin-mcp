/**
 * The names NHTSA's local datasets file a decoded VIN under (lib/model-names.mjs over the names each dataset lists for
 * the make and model year). Used by lib/reports.mjs before the recall, complaint and rating lookups.
 *
 * Each block is resolveNames()'s answer plus `decoded_model`, or null when the local copy cannot list its names
 * (missing, unreadable, stale, not crawled): the lookup then uses the decoded name, as before, and says nothing more.
 */
import { vinNameFacts, resolveNames, aliasesFor, familyGeneral, shorterNames, compact } from './model-names.mjs';
import { localRecallLabels, localComplaintModels, localRatingModels, localDataFallbackReason } from './nhtsa-local.mjs';
import { vpicMakeModelNames } from './vpic-local.mjs';

export const SOURCE_LABELS = Object.freeze({ recalls: "NHTSA's recall data", complaints: "NHTSA's complaint data", ratings: "NHTSA's 5-Star Safety Ratings" });

/**
 * One source's answer for the decode. `usedEver`: whether the source has filed anything under the decoded name for the
 * make in any model year (true/false; null when unknown). General names (counted with the specific ones by recalls
 * and complaints, never by ratings, which are per version) are kept only when they are the vehicle's family
 * (familyGeneral). A source name that is the decoded name without a qualifier the decode states (PROMASTER for a
 * Promaster 2500) is a general name too; when nothing else matches, such a name, or any shorter name when the source has
 * never used the decoded name (NAVIGATOR for a Navigator L), is the general name alone (`general_only`).
 */
function resolveIn(kind, facts, list, now, nearby, usedEver = null) {
  if (!list?.available || localDataFallbackReason(kind, list, now)) return null;
  const opts = { source: SOURCE_LABELS[kind], aliases: aliasesFor(facts, kind) };
  let res = resolveNames(facts, list.names, opts);
  // Nothing of this model in the year's list (no campaign filed, no complaint yet, not rated): NHTSA's name for it from
  // the years either side, when one is exact, so the answer can say "none under SILVERADO 1500" rather than under vPIC's name.
  if (res.match === 'none') {
    const near = resolveNames(facts, nearby(), opts);
    if (near.match === 'exact' && near.rule !== 'decoded_name') {
      const why = near.basis.length ? ` (${near.basis.join(', ')})` : '';
      res = { ...near, general: [], nearby_years: true,
        note: `${SOURCE_LABELS[kind]} names this vehicle ${near.names.join(' and ')} in the model years either side${why}; nothing is listed under that name for ${facts.year}.` };
    }
  }
  if (kind === 'ratings') return { ...res, general: [], decoded_model: facts.model };
  const family = shorterNames(facts, list.names, { vocabOnly: true });
  if (res.match === 'exact') {
    const general = [...new Set([...familyGeneral(facts, res.names, res.general), ...(res.nearby_years ? [] : family)])].filter(g => !res.names.includes(g));
    // A battery-electric vehicle (the decode's fuel type / electrification, not words of a name) that the source files
    // this year under its own electric name, told apart from the plain name by the VIN's powertrain (EQUINOX EV,
    // F-150 LIGHTNING BEV): the plain name (EQUINOX, F-150) is the combustion model sharing the nameplate, a sibling
    // listed as related, never counted. An electric-only line named apart by drive or model number (EQS 580 4MATIC
    // beside EQS 580) keeps it as general, as do hybrids and plug-ins.
    const electricName = facts.power === 'ev' && !res.nearby_years && res.rules?.includes('model_powertrain');
    res = electricName && general.length ? { ...res, general: [], siblings: general } : { ...res, general };
  }
  if (res.match === 'none') {
    const short = family.length ? family : usedEver === false ? shorterNames(facts, list.names) : [];
    if (short.length) {
      const why = family.length ? `lists nothing under the name ${facts.model} for ${facts.year}` : `has never used the name ${facts.model} for this make`;
      res = { ...res, general: short, general_only: true, rule: 'shorter_name',
        note: `${SOURCE_LABELS[kind]} ${why}: it files the model under ${short.join(' and ')}, with its other versions.` };
    }
  }
  return { ...res, decoded_model: facts.model };
}

/** Compact forms of the decoded name a source may have used: "Prius Prime (PHEV)" -> PRIUSPRIMEPHEV, PRIUSPRIME. */
const nameForms = model => [...new Set([compact(model), compact(String(model || '').replace(/\([^)]*\)/g, ' '))].filter(Boolean))];

/**
 * {facts, recalls, complaints, ratings} for a parsed (checked) decode. Options (tests): {recalls, complaints, ratings}
 * = options for lib/nhtsa-local.mjs ({file}), {now}.
 */
export function nhtsaSourceNames(decoded, opts = {}) {
  const facts = vinNameFacts(decoded);
  facts.makeModels = opts.makeModels ?? vpicMakeModelNames(facts.make, { ...(opts.vpic || {}), year: facts.year });
  const out = { facts, recalls: null, complaints: null, ratings: null };
  if (!facts.make || !facts.model || !facts.year) return out;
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
  }
  return out;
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

/** Plain names of a battery-electric vehicle's nameplate (EQUINOX for an EQUINOX EV): related as siblings, never counted. */
export function siblingNames(names) {
  return names?.match === 'exact' && names.siblings?.length ? names.siblings : [];
}

/**
 * One line for a count with a general part, values first: "20 campaigns: 6 filed under SILVERADO 1500, 14 under
 * SILVERADO (all versions)." Null when the general part adds nothing.
 */
export function countSplitText(total, split, noun) {
  const s = split?.specific, g = split?.general;
  if (!s || !g) return null;
  const n = v => Number(v).toLocaleString('en-US'), pl = v => `${n(v)} ${noun}${v === 1 ? '' : 's'}`;
  if (g.count === null) return `${pl(s.count)} filed under ${s.names.join(' and ')}; those under ${g.names.join(' and ')} (all versions) could not be checked.`;
  if (!g.count) return null;
  if (!s.count) return `${pl(total)}, all filed under ${g.names.join(' and ')} (all versions).`;
  return `${pl(total)}: ${n(s.count)} filed under ${s.names.join(' and ')}, ${n(g.count)} under ${g.names.join(' and ')} (all versions).`;
}

/** The public `name_resolution` block of an answer (null when the decoded name was used as it is). */
export function nameResolutionBlock(names) {
  if (names?.general_only) {
    return { match: 'general_only', decoded_model: names.decoded_model, source_names: [], rule: names.rule, general_names: names.general, note: names.note };
  }
  if (!names || names.match === 'none' || (names.match === 'exact' && names.rule === 'decoded_name')) return null;
  return {
    match: names.match === 'exact' ? 'exact' : 'one_of',
    decoded_model: names.decoded_model,
    source_names: names.names,
    rule: names.rule,
    ...(names.basis?.length ? { basis: names.basis } : {}),
    ...(names.unknown?.length ? { unknown: names.unknown } : {}),
    ...(names.general?.length ? { general_names: names.general } : {}),
    note: names.note,
  };
}
