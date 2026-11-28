/**
 * The names NHTSA's local datasets file a decoded VIN under (lib/model-names.mjs over the names each dataset lists for
 * the make and model year). Used by lib/reports.mjs before the recall, complaint and rating lookups.
 *
 * Each block is resolveNames()'s answer plus `decoded_model`, or null when the local copy cannot list its names
 * (missing, unreadable, stale, not crawled): the lookup then uses the decoded name, as before, and says nothing more.
 */
import { vinNameFacts, resolveNames, aliasesFor } from './model-names.mjs';
import { localRecallLabels, localComplaintModels, localRatingModels, localDataFallbackReason } from './nhtsa-local.mjs';
import { vpicMakeModelNames } from './vpic-local.mjs';

export const SOURCE_LABELS = Object.freeze({ recalls: "NHTSA's recall data", complaints: "NHTSA's complaint data", ratings: "NHTSA's 5-Star Safety Ratings" });

function resolveIn(kind, facts, list, now, nearby) {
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
  return { ...res, decoded_model: facts.model };
}

/**
 * {facts, recalls, complaints, ratings} for a parsed (checked) decode. Options (tests): {recalls, complaints, ratings}
 * = options for lib/nhtsa-local.mjs ({file}), {now}.
 */
export function nhtsaSourceNames(decoded, opts = {}) {
  const facts = vinNameFacts(decoded);
  facts.makeModels = opts.makeModels ?? vpicMakeModelNames(facts.make, opts.vpic || {});
  const out = { facts, recalls: null, complaints: null, ratings: null };
  if (!facts.make || !facts.model || !facts.year) return out;
  const y = facts.year, around = [y - 1, y + 1];
  const names = (fn, pick) => () => around.flatMap(yy => { try { const r = fn(yy); return r.available ? pick(r) : []; } catch { return []; } });
  try {
    const recallLabels = yy => localRecallLabels({ makes: [facts.make], year: yy }, opts.recalls || {});
    const rl = recallLabels(y);
    out.recalls = resolveIn('recalls', facts, rl.available ? { ...rl, names: rl.labels.map(l => l.model) } : rl, opts.now,
      names(recallLabels, r => r.labels.map(l => l.model)));
    const complaintModels = yy => localComplaintModels(facts.make, yy, opts.complaints || {});
    const cm = complaintModels(y);
    out.complaints = resolveIn('complaints', facts, cm.available ? { ...cm, names: cm.models } : cm, opts.now, names(complaintModels, r => r.models));
    const ratingModels = yy => localRatingModels(facts.make, yy, opts.ratings || {});
    const rt = ratingModels(y);
    out.ratings = resolveIn('ratings', facts, rt.available ? { ...rt, names: rt.models } : rt, opts.now, names(ratingModels, r => r.models));
  } catch (err) {
    console.error('[source-names] resolution failed:', err?.message || err);
  }
  return out;
}

/** The labels a lookup uses: the resolved exact names, else the decoded name. */
export function lookupNames(model, names) {
  return names?.match === 'exact' && names.rule !== 'decoded_name' && names.names?.length ? names.names : [model];
}

/** The public `name_resolution` block of an answer (null when the decoded name was used as it is). */
export function nameResolutionBlock(names) {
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
