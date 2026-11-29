/** Shared vehicle reports for REST, MCP and comparisons. */
import { validateVin, normalizeVin } from './validate.mjs';
import { decodeVin as nhtsaDecode, getRecalls, getComplaints, getSafetyRatings, getRelatedModelRecalls, COMPLAINTS_TIMEOUT_MS } from './nhtsa.mjs';
import { getFuelEconomy } from './epa.mjs';
import { vinCache, recallCache, ratingCache, fuelCache, complaintCache } from './cache.mjs';
import { recallStatusFor } from './recall-links.mjs';
import { InputError } from './research.mjs';
import { withBuildDates } from './recall-build-dates.mjs';
import { extraReportBlocks, compactExtraBlocks } from './more-sources.mjs';
import { fuelForOtherBlocks } from './transmission-choice.mjs';
import { lookupTestVehicleData, vinProfile } from './tire-placards.mjs';
import { decodeChecksFor, checkedDecode, fixTestVehicleRow, officialDecode } from './decode-checks.mjs';
import { compactDecodeChecks } from './decode-report.mjs';
import { nhtsaSourceNames, lookupNames, generalNames, siblingNames, nameResolutionBlock, countSplitText } from './source-names.mjs';
import { readVariant, UNKNOWN_TEXT, CHECKED_TEXT } from './model-names.mjs';
import { setAsideByText, namesVersion } from './campaign-text.mjs';

/** One make/model/year recall lookup, cached 6 hours when it answered. */
function cachedRecalls(make, model, year) {
  const key = `${make}|${model}|${year}`;
  if (recallCache.has(key)) return Promise.resolve(recallCache.get(key));
  return getRecalls(make, model, year).then(r => { if (r?.available !== false) recallCache.set(key, r); return r; });
}

/** Campaigns of several NHTSA names as one list: each tagged with the name it is filed under, newest report first. */
function mergeRecallAnswers(answers, labels) {
  if (answers.some(a => !a || a.available === false)) return answers.find(a => !a || a.available === false) || null;
  const seen = new Map();
  answers.forEach((a, i) => {
    for (const r of a.recalls || []) {
      if (!seen.has(r.campaign_number)) seen.set(r.campaign_number, { ...r, nhtsa_model: labels[i] });
    }
  });
  const recalls = [...seen.values()].sort((x, y) => String(y.report_received_date || '').localeCompare(String(x.report_received_date || '')));
  return { ...answers[0], count: recalls.length, recalls };
}

/**
 * Add the campaigns filed under the vehicle's general names (SILVERADO for a SILVERADO 1500; PROMASTER for a Promaster
 * 2500) to the specific ones, one per campaign number: `count` is both, `count_by_name`
 * {specific: {names, count}, general: {names, count}} the split, each campaign tagged `nhtsa_model` and `name_class`.
 * A general lookup that fails leaves the specific count, with general.count null.
 */
export function withGeneralRecalls(spec, labels, general, answers) {
  const specific = { names: labels, count: spec.count };
  const own = (spec.recalls || []).map(r => ({ ...r, nhtsa_model: r.nhtsa_model || labels[0], name_class: 'specific' }));
  // Not checked: the count is the specific names' only, and says so (incomplete); never a plain zero.
  if (answers.some(a => !a || a.available === false)) return { ...spec, recalls: own, incomplete: true, count_by_name: { specific, general: { names: general, count: null } } };
  const known = new Set(own.map(r => r.campaign_number).filter(Boolean)), extra = new Map();
  answers.forEach((a, i) => {
    for (const r of a.recalls || []) {
      if (r.campaign_number && !known.has(r.campaign_number) && !extra.has(r.campaign_number)) extra.set(r.campaign_number, { ...r, nhtsa_model: general[i], name_class: 'general' });
    }
  });
  const recalls = [...own, ...extra.values()].sort((x, y) => String(y.report_received_date || '').localeCompare(String(x.report_received_date || '')));
  return { ...spec, count: recalls.length, recalls, count_by_name: { specific, general: { names: general, count: extra.size } } };
}

/**
 * NHTSA model-year campaigns for the vehicle: under the names NHTSA files it under (lib/model-names.mjs through
 * `names` = nhtsaSourceNames(decode).recalls: "SILVERADO 1500" for vPIC "Silverado" + series 1500), else the exact
 * decoded make/model/year, together with the campaigns under its general name (withGeneralRecalls: `count` and
 * `recalls` are both, `count_by_name` the split), plus campaigns filed under related NHTSA model names (sibling versions
 * such as SILVERADO 2500, hybrid or spelling names) in `related_models`, kept separate and never counted. When the VIN
 * does not pin one name (`names.match` 'candidates'), `count` is null and `candidates` lists each name NHTSA might file
 * it under with its campaigns ("one of these"). When related names carry campaigns, or could not be checked,
 * `count_note` says so. Used by full reports, /api/vin/{vin}/recalls and the MCP lookup_recalls tool.
 */
export async function modelYearRecalls(make, model, year, names = null) {
  const labels = lookupNames(model, names);
  const general = generalNames(names);
  const resolved = labels.length > 1 || labels[0] !== model;
  const specific = resolved ? Promise.all(labels.map(l => cachedRecalls(make, l, year))).then(a => mergeRecallAnswers(a, labels)) : cachedRecalls(make, model, year);
  const generalTask = general.length ? Promise.all(general.map(l => cachedRecalls(make, l, year))) : null;
  // Every campaign says which class of name it is filed under (`name_class`: specific, or general when general names add it).
  const tagged = r => ({ ...r, recalls: (r.recalls || []).map(x => ({ ...x, nhtsa_model: x.nhtsa_model || labels[0], name_class: 'specific' })) });
  const exact = specific.then(async r => (!r || r.available === false ? r : !generalTask ? tagged(r) : withGeneralRecalls(r, labels, general, await generalTask)));
  if (!make || !model || !year) return exact;
  const candidates = names?.match === 'candidates' ? names.names : [];
  const covered = [...labels, ...general, ...candidates];
  const siblings = siblingNames(names);
  const relatedKey = `${make}|${model}|${year}|related|${covered.join('+')}|${siblings.join('+')}`;
  // The related-name search starts beside the exact lookup: it needs the exact campaigns only before its per-name
  // lookups (to skip them when the exact lookup failed) and to drop duplicates. It never rejects.
  const cachedRelated = recallCache.get(relatedKey);
  const relatedTask = cachedRelated ? null
    : getRelatedModelRecalls(make, model, year, exact.then(r => (!r || r.available === false ? null : r.recalls)),
      { exactNames: resolved || candidates.length || general.length ? covered : null, exactLabels: [...labels, ...general], siblings });
  const candidateTask = candidates.length ? Promise.all(candidates.map(l => cachedRecalls(make, l, year))) : null;
  const recalls = await exact;
  if (!recalls || recalls.available === false) return recalls;
  let related = cachedRelated;
  if (!related) {
    related = await relatedTask;
    if (related.available) recallCache.set(relatedKey, related);
  }
  const read = withCampaignText(recalls, related, names);
  let block = withRelatedRecalls(read.recalls, read.related, names);
  if (candidateTask) block = withCandidateRecalls(block, candidates, await candidateTask, names);
  return withBuildDates(block, make, model, year);
}

const byReport = (x, y) => String(y.report_received_date || '').localeCompare(String(x.report_received_date || ''));

/**
 * NHTSA's own campaign text, read for two narrow questions (lib/campaign-text.mjs): a counted campaign whose text names
 * the name it is filed under only with other bodies or weight series (the C250 Coupe for a C250 sedan; the Promaster
 * 2500 and 3500 for a Promaster 1500) is set aside: not counted, listed in `set_aside` with `text_check.reason`. A
 * campaign filed under a long version's plain name (ESCALADE for an Escalade ESV, a related name) whose text names the
 * long version is counted (`name_class` 'text', `text_check.reason`), and `count_by_name.text` gives that part.
 * Returns {recalls, related}, both new objects (the inputs may be cached).
 */
export function withCampaignText(recalls, related, names) {
  const tf = names?.text_facts;
  if (!tf || !recalls || recalls.available === false || !Array.isArray(recalls.recalls)) return { recalls, related };
  const kept = [], aside = [];
  for (const r of recalls.recalls) {
    const v = setAsideByText(r.summary, r.nhtsa_model, tf);
    if (v) aside.push({ ...r, text_check: { result: 'set_aside', basis: v.basis, reason: v.reason } }); else kept.push(r);
  }
  const moved = [];
  let rel = related;
  if (tf.long_siblings?.length && related?.available && Array.isArray(related.models)) {
    const have = new Set(kept.map(r => r.campaign_number));
    const models = related.models.map(m => {
      if (!tf.long_siblings.includes(m.nhtsa_model)) return m;
      const stay = [];
      for (const r of m.recalls || []) {
        const hit = !have.has(r.campaign_number) && namesVersion(r.summary, tf.long_names, tf.year);
        if (hit) { have.add(r.campaign_number); moved.push({ ...r, nhtsa_model: m.nhtsa_model, name_class: 'text', text_check: { result: 'counted', reason: hit.reason } }); } else stay.push(r);
      }
      return stay.length === (m.recalls || []).length ? m : { ...m, count: stay.length, recalls: stay };
    });
    if (moved.length) rel = { ...related, count: Math.max(0, (related.count || 0) - moved.length), models: models.filter(m => m.count > 0) };
  }
  if (!aside.length && !moved.length) return { recalls, related };
  const list = [...kept, ...moved].sort(byReport);
  const out = { ...recalls, count: list.length, recalls: list };
  const split = recalls.count_by_name;
  if (split || moved.length) {
    const n = c => kept.filter(r => (r.name_class || 'specific') === c).length;
    const specific = { names: split?.specific?.names || lookupNames(names?.decoded_model, names), count: n('specific') };
    const general = split?.general ? { ...split.general, count: split.general.count === null ? null : n('general') } : { names: [], count: 0 };
    out.count_by_name = { specific, general, ...(moved.length ? { text: { names: [...new Set(moved.map(r => r.nhtsa_model))], count: moved.length } } : {}) };
  }
  if (aside.length) out.set_aside = { count: aside.length, recalls: aside,
    note: 'Filed under a name NHTSA uses for several versions, but NHTSA\'s own campaign text names only other versions (another body or weight series), so these are not counted. They may or may not apply to this vehicle.' };
  return { recalls: out, related: rel };
}

/** "One of these": the campaigns of each name NHTSA might file this vehicle under; the count is unknown, not zero. */
export function withCandidateRecalls(block, labels, answers, names) {
  // A possible name not checked: the count is unknown, not zero (never the decoded name's own count alone).
  if (answers.some(a => !a || a.available === false)) {
    return { ...block, count: null, exact_count: block.count, incomplete: true,
      count_note: [names.note, `The campaigns under ${labels.join(', ')} could not be checked, so the count is unknown.`].filter(Boolean).join(' ') };
  }
  const candidates = labels.map((l, i) => ({ nhtsa_model: l, count: answers[i].count, recalls: answers[i].recalls }));
  if (block.count > 0) return { ...block, candidates };
  return { ...block, count: null, exact_count: block.count, candidates,
    count_note: `${names.note} Campaigns: ${candidates.map(c => `${c.nhtsa_model} ${c.count}`).join(', ')}. Not VIN repair status.` };
}

/**
 * NHTSA's owner complaints for a make, model and year: one request per model at a time, shared by every caller
 * (reports, /api/vin/{vin}/complaints), and successful answers cached 6 hours. NHTSA can take 5-17 s to send a
 * common model's list (1-2 MB of JSON; a 2020 Ford Escape took 17 s from the web server on 2026-11-18), so the
 * request may run COMPLAINTS_TIMEOUT_MS (30 s); reports wait for it only up to their budget (fullReport). Never rejects.
 */
const complaintLookups = new Map();
const UNAVAILABLE_COMPLAINTS = { available: false, count: null, complaints: [], summary: null, error: 'Complaint lookup unavailable' };
function complaintLookup(make, model, year) {
  const key = `${make}|${model}|${year}`;
  if (complaintCache.has(key)) return Promise.resolve(complaintCache.get(key));
  if (complaintLookups.has(key)) return complaintLookups.get(key);
  const lookup = Promise.resolve()
    .then(() => getComplaints(make, model, year, { timeoutMs: COMPLAINTS_TIMEOUT_MS }))
    .catch(err => { console.error('[reports] complaint lookup failed:', err?.message || err); return null; })
    .then(c => c || UNAVAILABLE_COMPLAINTS)
    // Each complaint is the vehicle's own ('specific') unless withGeneralComplaints adds it under a general name.
    .then(c => c.available === false ? c : { ...c, complaints: (c.complaints || []).map(x => ({ ...x, name_class: 'specific' })) })
    .then(c => { if (c.available !== false) complaintCache.set(key, c); return c; })
    .finally(() => complaintLookups.delete(key));
  complaintLookups.set(key, lookup);
  return lookup;
}

// A complaint row as NHTSA gives it, every field: two names' answers share a row only when it is literally the same row
// (a complaint filed under both names). NHTSA gives an older owner report one row per problem it lists, each with its
// own component and text; those rows are all kept and counted, as NHTSA's own API and the file count them.
const complaintRowKey = c => JSON.stringify([c.odi_number, c.date_of_incident, c.date_complaint_filed, c.component, c.summary, c.crash, c.fire, c.injuries, c.deaths]);
// The rows of `answers` (one per name) that are not already among `known` rows or an earlier name's rows.
function newComplaintRows(answers, known = []) {
  const seen = new Set(known.map(complaintRowKey));
  return answers.map(a => {
    const rows = (a.complaints || []).filter(c => !seen.has(complaintRowKey(c)));
    for (const c of rows) seen.add(complaintRowKey(c));
    return rows;
  });
}
const complaintSummary = complaints => {
  const summary = { crashes: 0, fires: 0, injuries: 0, deaths: 0 };
  for (const c of complaints) { summary.crashes += c.crash ? 1 : 0; summary.fires += c.fire ? 1 : 0; summary.injuries += c.injuries || 0; summary.deaths += c.deaths || 0; }
  return summary;
};

/** Complaints of several NHTSA names as one list (every row; a row two names share once), newest filed first. */
export function mergeComplaintAnswers(answers, labels) {
  if (answers.some(a => !a || a.available === false)) return answers.find(a => !a || a.available === false) || UNAVAILABLE_COMPLAINTS;
  if (answers.length === 1) return answers[0];
  const complaints = newComplaintRows(answers).flatMap((rows, i) => rows.map(c => ({ ...c, nhtsa_model: labels[i] })))
    .sort((x, y) => filedDate(y).localeCompare(filedDate(x)));
  return { ...answers[0], count: complaints.length, complaints, summary: complaintSummary(complaints) };
}

/** Complaints under the general names added to the specific ones, every row not already counted (as withGeneralRecalls). */
export function withGeneralComplaints(spec, labels, general, answers) {
  const specific = { names: labels, count: spec.count };
  const own = (spec.complaints || []).map(c => ({ ...c, nhtsa_model: c.nhtsa_model || labels[0], name_class: 'specific' }));
  if (answers.some(a => !a || a.available === false)) {
    // Not checked: the count is the specific names' only, and says so (incomplete); never a plain zero.
    const count_by_name = { specific, general: { names: general, count: null } };
    return { ...spec, complaints: own, incomplete: true, count_by_name, count_note: countSplitText(spec.count, count_by_name, 'complaint') };
  }
  const extra = newComplaintRows(answers, own).flatMap((rows, i) => rows.map(c => ({ ...c, nhtsa_model: general[i], name_class: 'general' })));
  const complaints = [...own, ...extra].sort((x, y) => filedDate(y).localeCompare(filedDate(x)));
  const count_by_name = { specific, general: { names: general, count: extra.length } };
  const note = countSplitText(complaints.length, count_by_name, 'complaint');
  return { ...spec, count: complaints.length, complaints, summary: complaintSummary(complaints), count_by_name, ...(note ? { count_note: note } : {}) };
}

/**
 * Complaints under the plain name of a battery-electric vehicle's nameplate (EQUINOX for an EQUINOX EV): not counted,
 * given per name in `related_models` {available, count, models: [{nhtsa_model, match: 'plain_name', count}]} with one
 * sentence in `count_note`. Every row not already counted (a row two names share once).
 */
export function withSiblingComplaints(block, siblings, answers) {
  if (answers.some(a => !a || a.available === false)) {
    const note = `Complaints under ${siblings.join(' and ')}, the plain model name shared with other versions, could not be checked.`;
    return { ...block, incomplete: true, related_models: { available: false, count: null, models: [] }, count_note: [block.count_note, note].filter(Boolean).join(' ') };
  }
  const rows = newComplaintRows(answers, block.complaints || []);
  const models = siblings.map((label, i) => ({ nhtsa_model: label, match: 'plain_name', count: rows[i].length })).filter(m => m.count > 0);
  const n = rows.reduce((a, r) => a + r.length, 0);
  const note = n ? `NHTSA files ${n.toLocaleString('en-US')} more complaint${n === 1 ? '' : 's'} for this make and year under ${models.map(m => m.nhtsa_model).join(' and ')}, the plain model name shared with other versions (related_models). They may or may not apply to this vehicle.` : null;
  return { ...block, related_models: { available: true, count: n, models }, ...(note ? { count_note: [block.count_note, note].filter(Boolean).join(' ') } : {}) };
}

/**
 * NHTSA's owner complaints for the vehicle: under the names NHTSA files it under (`names` = nhtsaSourceNames(decode)
 * .complaints), else the decoded make, model and year, together with the complaints under its general name
 * (withGeneralComplaints: `count` is both, `count_by_name` the split). One request per name at a time, shared by every
 * caller (reports, /api/vin/{vin}/complaints), and successful answers cached 6 hours. NHTSA can take 5-17 s to send a
 * common model's list (1-2 MB of JSON; a 2020 Ford Escape took 17 s from the web server on 2026-11-18), so the
 * request may run COMPLAINTS_TIMEOUT_MS (30 s); reports wait for it only up to their budget (fullReport). When the VIN
 * does not pin one name, `count` is null and `candidates` gives each possible name's count. Never rejects.
 */
export function modelYearComplaints(make, model, year, names = null) {
  const labels = lookupNames(model, names);
  const resolution = nameResolutionBlock(names);
  const candidates = names?.match === 'candidates' ? names.names : [];
  const general = generalNames(names);
  const siblings = siblingNames(names);
  return Promise.all([...labels, ...general, ...candidates, ...siblings].map(l => complaintLookup(make, l, year))).then(all => {
    let merged = mergeComplaintAnswers(all.slice(0, labels.length), labels);
    if (merged.available === false) return merged;
    if (general.length) merged = withGeneralComplaints(merged, labels, general, all.slice(labels.length, labels.length + general.length));
    const n0 = labels.length + general.length + candidates.length;
    if (siblings.length) merged = withSiblingComplaints(merged, siblings, all.slice(n0));
    if (!resolution) return merged;
    const out = { ...merged, name_resolution: resolution, ...(resolution.unchecked?.length ? { incomplete: true } : {}) };
    const cand = all.slice(labels.length + general.length, n0);
    if (candidates.length && cand.every(a => a.available !== false)) {
      out.candidates = candidates.map((l, i) => ({ nhtsa_model: l, count: cand[i].count, summary: cand[i].summary }));
      if (!merged.count) { out.count = null; out.exact_count = merged.count; }
    } else if (candidates.length) {
      // A possible name not checked: unknown, never the decoded name's count alone.
      Object.assign(out, { count: null, exact_count: merged.count, incomplete: true,
        count_note: [resolution.note, `The complaints under ${candidates.join(', ')} could not be checked, so the count is unknown.`].filter(Boolean).join(' ') });
    }
    return out;
  });
}

/** One make/model/year rating lookup, cached 24 hours. */
function cachedRatings(make, model, year) {
  const key = `${make}|${model}|${year}`;
  if (ratingCache.has(key)) return Promise.resolve(ratingCache.get(key));
  return getSafetyRatings(make, model, year).then(r => { if (r) ratingCache.set(key, r); return r; });
}

const RATING_FIELDS = ['overall', 'frontal_driver', 'frontal_passenger', 'side_driver', 'side_passenger', 'rollover', 'side_pole'];
/**
 * Order rated versions by how well their description fits the VIN (lib/model-names.mjs readVariant: NHTSA's body codes
 * such as C, HB, SW, "2 DR", cab, drive and powertrain words such as "PU/CC 4WD"); the first fitting one is the
 * headline. `variant_match`: exact (body and drive agree with the VIN, and every other word of the description: a
 * description without a drive is exact only when no fitting version states one), one_of (fits, but the VIN does not
 * give some of it, or several fit), none_fit (no rated version fits the VIN: NHTSA's first is shown and the note says
 * so), only_version (NHTSA rates one version and the VIN does not rule it out). `names`/`make`: the rating model names
 * and make, read past in the descriptions.
 */
export function chooseRatingVariant(ratings, facts, { names = [], make = '' } = {}) {
  const variants = ratings?.variants || [];
  if (!ratings?.rated || !variants.length || !facts) return ratings;
  const read = variants.map(v => ({ v, r: readVariant(v.description || '', facts, { names: [...names, v.nhtsa_model, ratings.model].filter(Boolean), make: make || ratings.make || facts.make }) }));
  const fitting = read.filter(x => x.r.fits);
  const anyDrive = fitting.some(x => x.r.driveStated);
  const isExact = x => x.r.fits && x.r.bodyPinned && (x.r.driveStated ? x.r.drivePinned : !anyDrive) && x.r.allPinned;
  let exact = read.filter(isExact);
  // Versions that differ only by NHTSA's production-release words ("PV FWD" beside "PV Later Release FWD"): the VIN
  // does not say which release it is, so an exact version with such a twin is one of them, never exact.
  const releaseFree = d => String(d || '').toUpperCase().replace(/\b(EARLY|LATER|LATE)\s+RELEASE\b/g, ' ').replace(/\s+/g, ' ').trim();
  const twins = fitting.filter(y => !exact.includes(y) && exact.some(x => releaseFree(x.v.description) === releaseFree(y.v.description)));
  let pool = fitting, unknown = [...new Set(fitting.flatMap(x => x.r.unknown))];
  if (twins.length) {
    pool = fitting.filter(x => exact.includes(x) || twins.includes(x));
    exact = [];
    unknown = ['release'];
  }
  const order = [...exact, ...pool.filter(x => !exact.includes(x)), ...fitting.filter(x => !exact.includes(x) && !pool.includes(x)), ...read.filter(x => !x.r.fits)];
  const head = order[0];
  if (fitting.length && !exact.length && !unknown.length) unknown.push(fitting.some(x => !x.r.bodyPinned) ? 'body' : 'drive');
  const same = pool.length > 1 && pool.every(x => x.v.overall === pool[0].v.overall);
  const match = variants.length === 1 && head.r.fits ? 'only_version' : !fitting.length ? 'none_fit'
    : exact.length === 1 || (exact.length > 1 && exact.every(x => x.v.overall === exact[0].v.overall && x.v.description === exact[0].v.description)) ? 'exact' : 'one_of';
  const what = unknown.map(u => UNKNOWN_TEXT[u] || u).join(' or ');
  let note = match === 'none_fit' ? `None of NHTSA's ${variants.length} rated version${variants.length === 1 ? '' : 's'} matches the cab, drive, body or powertrain the VIN gives; the first listed (${head.v.description}) is shown.`
    : match === 'one_of' && pool.length === 1 ? `The VIN decode does not give ${what}: NHTSA's only rated version that fits is ${head.v.description}, which may or may not be this vehicle's.`
    : match === 'one_of' ? `The VIN decode does not give ${what}: this is one of ${pool.length} rated versions${same ? ', all rated the same overall' : ''}${twins.length ? ` (${pool.map(x => x.v.description).join('; ')})` : ''}.` : null;
  // A drive or powertrain the decode checks filled in is never presented as the VIN's own.
  const filled = head.r.fits ? head.r.checkedUsed.map(d => `Its ${d === 'drive' ? 'drive' : 'powertrain'} is ${CHECKED_TEXT[d]}.`) : [];
  if (filled.length) note = [note, ...filled].filter(Boolean).join(' ');
  const out = { ...ratings, variants: order.map(x => x.v) };
  for (const f of RATING_FIELDS) out[f] = head.v[f];
  out.variant_match = { match, description: head.v.description, ...(match === 'one_of' ? { fitting: pool.map(x => x.v.vehicle_id), unknown } : {}), ...(note ? { note } : {}) };
  return out;
}

/**
 * NHTSA 5-Star Safety Ratings for the vehicle: under the names NHTSA rates it under (`names` =
 * nhtsaSourceNames(decode).ratings: "F-150 SUPERCAB" for a 2015 F-150 whose VIN gives the cab), else the decoded
 * make/model/year; the rated version that fits the VIN first (chooseRatingVariant). When the VIN does not pin one name,
 * `rated` stays false and `candidates` lists each possible name's rating ("one of these").
 */
export async function modelYearRatings(make, model, year, names = null, facts = null) {
  const labels = lookupNames(model, names);
  const answers = await Promise.all(labels.map(l => cachedRatings(make, l, year)));
  let ratings = answers[0];
  if (answers.length > 1) {
    const rated = answers.map((a, i) => ({ a, l: labels[i] })).filter(x => x.a?.rated);
    const variants = rated.flatMap(x => x.a.variants.map(v => ({ ...v, nhtsa_model: x.l })));
    ratings = rated.length ? { ...rated[0].a, variants } : answers.find(a => a) || { rated: false };
  }
  ratings = chooseRatingVariant(ratings || { rated: false }, facts, { names: labels, make });
  const resolution = nameResolutionBlock(names);
  if (!resolution) return ratings;
  const out = { ...ratings, name_resolution: resolution };
  if (names.match === 'candidates') {
    const cands = await Promise.all(names.names.map(l => cachedRatings(make, l, year)));
    out.candidates = names.names.map((l, i) => ({ nhtsa_model: l, rated: !!cands[i]?.rated, overall: cands[i]?.overall ?? null,
      variants: (cands[i]?.variants || []).map(v => ({ vehicle_id: v.vehicle_id, description: v.description, overall: v.overall })) })).filter(c => c.rated);
    if (!out.candidates.length) delete out.candidates;
  }
  return out;
}

/**
 * complaints while NHTSA's list is still arriving: unknown, never zero (count null, available false), with where
 * to get it.
 */
export function pendingComplaints(vin) {
  return { available: false, pending: true, reason: 'lookup_in_progress', scope: 'make_model_year', count: null, complaints: [], summary: null,
    status_url: `/api/vin/${vin}/complaints`,
    note: 'NHTSA had not sent its owner-complaint list for this make, model and year when this report was sent (a common model\'s list is 1-2 MB and can take 15 s or more), so the count is unknown here; it is not zero. The request keeps running: GET status_url waits for it, and the next report includes it.' };
}

/**
 * Attach related-label campaigns without changing the count; `names` (resolved names) adds name_resolution. The count
 * note leads with the split when general names add campaigns (countSplitText).
 */
export function withRelatedRecalls(recalls, related, names = null) {
  const flatOnly = related?.flat_file_only?.count || 0;
  const found = related?.available === true && typeof related.count === 'number' ? related.count > 0 || flatOnly > 0 : null;
  const n = related?.count, c = recalls.count;
  const exact = c === 0 ? 'No campaigns are' : `${c} campaign${c === 1 ? ' is' : 's are'}`;
  const resolution = nameResolutionBlock(names);
  const under = resolution?.match === 'exact' ? `under ${resolution.source_names.join(' and ')}, NHTSA's name for this vehicle` : 'under the exact decoded model name';
  const split = countSplitText(c, recalls.count_by_name, 'campaign');
  const parts = [];
  if (resolution?.note && (resolution.match === 'exact' || resolution.match === 'general_only' || resolution.unchecked?.length)) parts.push(resolution.note);
  if (split) parts.push(split);
  const aside = recalls.set_aside?.count;
  if (aside) parts.push(`Not counted: ${aside} campaign${aside === 1 ? '' : 's'} whose NHTSA text names only other versions (${[...new Set(recalls.set_aside.recalls.map(r => r.text_check.reason.replace(/^NHTSA's campaign text names /, '')))].join('; ')}; set_aside).`);
  if (found === true) {
    if (!split) parts.push(`${exact} filed ${under}.`);
    if (n) parts.push(`NHTSA files ${n} more campaign${n === 1 ? '' : 's'} for this make and year under related model names (related_models).`);
    if (flatOnly) parts.push(`NHTSA's recall flat file lists ${flatOnly} more under this or related model names that its live lookup did not return (related_models.flat_file_only).`);
    parts.push('They may or may not apply to this vehicle.');
  } else if (found === null) {
    parts.push('Related NHTSA model names could not be checked, so campaigns filed under another model name may be missing from this count.');
  } else if (related?.decoded_name_in_recall_data === false && !['exact', 'general_only'].includes(resolution?.match)) {
    parts.push('NHTSA\'s recall data has no campaign filed under this exact model name for this make in any model year, so campaigns for this vehicle may be filed under another model name that was not matched.');
  }
  // A part that could not be checked (the general names, the related names, vPIC's model list): never a plain zero.
  const incomplete = recalls.incomplete || found === null || Boolean(resolution?.unchecked?.length);
  return { ...recalls, ...(resolution ? { name_resolution: resolution } : {}), related_models: related, related_campaigns_found: found,
    ...(incomplete ? { incomplete: true } : {}), count_note: parts.length ? parts.join(' ') : null };
}

/**
 * How long a report waits for NHTSA's owner-complaint list (modelYearComplaints), counted from the request's start.
 *   report: the website and REST /api/vin/{vin}; mcp: MCP decode_vin (agents rarely come back for a second call).
 * Past it, `complaints` is pending (pendingComplaints) and the request keeps running; the next report includes it.
 */
export const COMPLAINTS_WAIT_MS = Object.freeze({ report: 2000, mcp: 6000 });

/**
 * The VIN recall block for a VIN (REST /api/vin/{vin}/recall-status, MCP vin_recall_status): links to the maker's and
 * NHTSA's recall pages (lib/recall-links.mjs). mcp.vin never asks a manufacturer about a VIN. The make comes from the
 * cached report, else the decode (local vPIC, or NHTSA's vPIC API as fallback); with no make, the WMI alone or NHTSA's
 * page only. Throws InputError for an invalid VIN.
 */
export async function vinRecallStatusFor(input) {
  const vin = normalizeVin(input);
  if (!validateVin(vin).valid) return recallStatusFor(vin); // its own InputError
  let make = vinCache.get(vin)?.vehicle?.make || '';
  if (!make) { try { make = (await nhtsaDecode(vin))?.vehicle?.make || ''; } catch { make = ''; } }
  return recallStatusFor(vin, make);
}

const WAITED = Symbol('waited');
/** The promise's value if it settles within `ms`, else WAITED. Infinity waits for it. */
function within(promise, ms) {
  if (ms === Infinity) return promise;
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, ms), WAITED); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The full report: the base report (decode, NHTSA, EPA, local indexes, the VIN recall links) with NHTSA's complaints
 * if they arrive within `complaintsWaitMs` of their request's start (COMPLAINTS_WAIT_MS); else complaints pending.
 */
export async function fullReport(vin, {complaintsWaitMs = COMPLAINTS_WAIT_MS.report} = {}) {
  const base = await reportEntry(vin).report;
  if (!base.vehicle) return base;
  return withComplaints(base, complaintsWaitMs);
}

// A report assembled before NHTSA's complaints arrived (complaints pending) → {at, promise}: the request's start
// and the complete report it becomes (the same object for every caller; null if it could not be built).
const completions = new WeakMap();
/** `report` with NHTSA's complaints if they arrive within `ms` of their request's start; else as given (pending). */
async function withComplaints(report, ms) {
  const completion = completions.get(report);
  if (!completion) return report;
  const complete = await within(completion.promise, completion.at + ms - Date.now());
  return complete === WAITED || !complete ? report : complete;
}

const pendingReports = new Map();
/**
 * The report without waiting for NHTSA's complaints; shares the cache with fullReport: when they had not arrived with
 * the rest, `complaints` is pending (pendingComplaints).
 */
export function baseReport(vin) { return reportEntry(vin).report; }
/** One assembly per VIN at a time, shared by concurrent callers. */
function reportEntry(vin) {
  const key = normalizeVin(vin);
  if (pendingReports.has(key)) return pendingReports.get(key);
  const report = assembleReport(key).finally(() => { pendingReports.delete(key); });
  const entry = { vin: key, report };
  pendingReports.set(key, entry);
  return entry;
}

/**
 * The report's model-year lookups for a decode (`decoded`: as decoded; `used`: with the decode checks applied), as
 * promises: recalls, complaints, ratings, fuel (EPA), and `names`, the NHTSA names the VIN resolves to
 * (lib/source-names.mjs). The same calls the report makes; the offline evaluation calls this too.
 */
export function reportLookups(decoded, used = decoded, fuelKey = null) {
  const { year, make, model } = decoded.vehicle;
  const names = nhtsaSourceNames(used, { official: decoded });
  return {
    names,
    complaints: modelYearComplaints(make, model, year, names.complaints),
    recalls: modelYearRecalls(make, model, year, names.recalls),
    ratings: modelYearRatings(make, model, year, names.ratings, names.facts),
    fuel: fuelKey && fuelCache.has(fuelKey) ? Promise.resolve(fuelCache.get(fuelKey))
      : getFuelEconomy(year, make, model, used).then(r => { if (fuelKey && (r?.available || (r?.match === 'multiple_configurations' && !r.incomplete))) fuelCache.set(fuelKey, r); return r; }),
  };
}

/** The NHTSA names a decoded VIN resolves to (lib/source-names.mjs), on the decode with its checks applied, as reports use. */
export function sourceNamesFor(vin, decoded) {
  const checks = decodeChecksFor(normalizeVin(vin), decoded);
  return nhtsaSourceNames(checks ? checkedDecode(decoded, checks) : decoded, { official: decoded });
}

async function assembleReport(vin) {
  vin = normalizeVin(vin);
  const cached = vinCache.get(vin);
  if (cached) return cached;

  const validation = validateVin(vin);
  if (!validation.valid) {
    return { valid: false, vin, validation, vehicle: null, engine: null, recalls: null, complaints: null, safety_ratings: null, fuel_economy: null, photos: null };
  }

  const decoded = await nhtsaDecode(vin);
  if (!decoded) {
    return { valid: true, vin, validation, vehicle: null, engine: null, error: 'NHTSA decode failed', recalls: null, complaints: null, safety_ratings: null, fuel_economy: null, photos: null };
  }
  const { year, make, model } = decoded.vehicle;
  const cacheKey = `${make}|${model}|${year}`;
  // Checks on the decode (lib/decode-checks.mjs): the matchers below use the checked values; the report keeps vPIC's.
  const decodeChecks = decodeChecksFor(vin, decoded);
  const used = decodeChecks ? checkedDecode(decoded, decodeChecks) : decoded;
  const raw = used.raw || {};
  const fuelKey = `${cacheKey}|${JSON.stringify([used.engine, used.transmission, used.vehicle, used.dimensions?.gvwr, raw.Series, raw.Series2, raw.Trim2, raw.Doors, raw.BatteryKWh, raw.BatteryKWh_to, raw.FuelTypeSecondary])}`;

  // NHTSA's complaints can take much longer than the rest (modelYearComplaints): the report is assembled without
  // waiting for them, and completes when they arrive (completions).
  const complaintsAt = Date.now();
  const lookups = reportLookups(decoded, used, fuelKey), complaintsTask = lookups.complaints;
  const [recalls, ratings, fuel, testVehicle] = await Promise.all([
    lookups.recalls, lookups.ratings, lookups.fuel,
    // Local index of NHTSA's crash-test vehicles: closest match, never this VIN's own values (lib/tire-placards.mjs).
    // Async only for the Transport Canada generation check when a nearest-model-year match is in play.
    lookupTestVehicleData(vinProfile(used), {fixRow: fixTestVehicleRow}),
  ]);
  const recallBlock = recalls;

  const report = {
    valid: true, vin, validation,
    vehicle: decoded.vehicle, engine: decoded.engine, transmission: decoded.transmission,
    dimensions: decoded.dimensions, plant: decoded.plant, safety_equipment: decoded.safety,
    recalls: recallBlock || { count: 0, recalls: [] },
    complaints: null, // set below (complete) or pending
    safety_ratings: ratings || { rated: false },
    fuel_economy: fuel || { available: false },
    tire_placard: testVehicle.tire_placard,
    test_vehicle_specs: testVehicle.test_vehicle_specs,
    // raw_nhtsa: NHTSA's official decode (what NHTSA's own rules give); the blocks above carry any mcp.vin rule fix,
    // listed in vpic_rule_fixes with the official value and marked field by field in decode_checks.
    // NHTSA's photos of its own test car (lib/test-photos.mjs): null when no tested vehicle matches.
    photos: testVehicle.photos ?? null, raw_nhtsa: officialDecode(decoded).raw,
    decode_source: decoded.decode_source ?? null,
    ...(decoded.vpic_rule_fixes ? { vpic_rule_fixes: decoded.vpic_rule_fixes } : {}),
    ...extraReportBlocks(used, fuelForOtherBlocks(fuel)), // the transmission assumption stays in fuel_economy
    decode_checks: decodeChecks || { available: false, reason: 'check_failed', note: 'The decode checks could not run; the official decode is shown unchecked.' },
    // Links only (lib/recall-links.mjs): mcp.vin never asks a manufacturer about a VIN.
    recall_status: recallStatusFor(vin, decoded.vehicle.make),
    provenance: { assembled_at: new Date().toISOString(), specifications: specificationsProvenance(decoded), recalls: 'NHTSA make/model/year campaigns, not VIN repair status', recall_status: 'Links to the manufacturer\'s and NHTSA\'s VIN recall pages; mcp.vin does not check a VIN\'s recall repairs with anyone', complaints: 'NHTSA owner reports; not confirmed defects or incidence rates', fuel: 'FuelEconomy.gov configuration: exact, closest (with what differs) or the range across the configurations the VIN fits', decode_checks: 'Field-by-field checks on the official decode: mcp.vin\'s reviewed fixes of NHTSA\'s vPIC rules, NHTSA lab records of test vehicles with the same VIN pattern, and EPA\'s configurations for the model year; vPIC\'s value is kept beside any correction', tire_placard: 'Door-placard values of a vehicle NHTSA tested in a crash or compliance test (closest match by model year and version, stated per vehicle), not this VIN', test_vehicle_specs: 'Capacities and weights (and an FMVSS 135 stopping distance when indexed) of a vehicle NHTSA tested in a crash or compliance test (closest match, stated per vehicle; a fuel tank from another year or version is a best guess), not this VIN', photos: 'Photos of a vehicle NHTSA tested, taken by its test lab (NHTSA vehicle crash-test database), served by mcp.vin; closest match like test_vehicle_specs, never another body style, cab or generation; not this vehicle' },
  };

  const transientFuelFailure = ['upstream_error', 'invalid_response'].includes(fuel?.reason) || fuel?.incomplete === true;
  const complete = complaints => {
    const done = { ...report, complaints: complaints || { count: 0, complaints: [], summary: { crashes: 0, fires: 0, injuries: 0, deaths: 0 } } };
    if (recalls?.available !== false && complaints?.available !== false && !transientFuelFailure) vinCache.set(vin, done);
    return done;
  };
  const arrived = await within(complaintsTask, 0);
  if (arrived !== WAITED) return complete(arrived);
  // Still arriving: a report with complaints pending now; the complete one is built (and cached) when they arrive.
  const partial = { ...report, complaints: pendingComplaints(vin) };
  completions.set(partial, { at: complaintsAt, promise: complaintsTask.then(complete).catch(err => {
    console.error('[reports] completing report with complaints failed:', err?.message || err); return null; }) });
  return partial;
}

/**
 * The photos block for a VIN (GET /api/vin/{vin}/photo): the cached report's, else the decode and the local test-vehicle
 * index only (no recall, complaint or rating lookups). null when no tested vehicle matches; throws InputError for an
 * invalid VIN.
 */
export async function vinPhotos(input) {
  const vin = normalizeVin(input);
  if (!validateVin(vin).valid) throw new InputError('Invalid VIN');
  const cached = vinCache.get(vin);
  if (cached) return cached.photos ?? null;
  const decoded = await nhtsaDecode(vin);
  if (!decoded?.vehicle) return null;
  const checks = decodeChecksFor(vin, decoded);
  const used = checks ? checkedDecode(decoded, checks) : decoded;
  return (await lookupTestVehicleData(vinProfile(used), {fixRow: fixTestVehicleRow})).photos ?? null;
}

/** Where the specifications came from: the local decoder (vPIC release, rule fixes) or NHTSA's live API. */
export function specificationsProvenance(decoded) {
  const src = decoded?.decode_source;
  if (src?.source === 'mcp_vin_vpic_local') {
    const fixes = src.rule_fixes_in_dataset ? `, with ${src.rule_fixes_in_dataset} reviewed mcp.vin fixes of NHTSA's rules (a value a fix changed is marked in decode_checks and listed in vpic_rule_fixes with NHTSA's official value)` : '';
    return `NHTSA vPIC manufacturer-submitted VIN data, decoded by mcp.vin's copy of NHTSA's vPIC decoder on NHTSA's vPIC database release ${src.vpic_release}${fixes}`;
  }
  if (src?.source === 'nhtsa_vpic_api') return 'NHTSA vPIC manufacturer-submitted VIN data, decoded by NHTSA\'s live vPIC API';
  return 'NHTSA vPIC manufacturer-submitted VIN data';
}

// ---- MCP output ----
// MCP clients put tool results straight into a model's context. A common car
// can have thousands of NHTSA complaints (2,013 for a 2003 Accord, about 1.8 MB
// of JSON), far past what clients accept, so the tools return complaint counts
// and the most recent complaints, and leave out the raw NHTSA fields. The REST
// API returns the 25 most recent by default (see restReport below).

const MCP_RECENT_COMPLAINTS = 10;
const MCP_SUMMARY_CHARS = 500;

function filedDate(c) {
  const [m, d, y] = String(c.date_complaint_filed || '').split('/');
  return y ? `${y}-${m}-${d}` : '';
}

function compactComplaints(complaints) {
  const list = complaints?.complaints || [];
  const byComponent = new Map();
  for (const c of list) {
    for (const part of String(c.component || 'UNKNOWN').split(',')) {
      const name = part.trim() || 'UNKNOWN';
      byComponent.set(name, (byComponent.get(name) || 0) + 1);
    }
  }
  const recent = [...list]
    .sort((a, b) => filedDate(b).localeCompare(filedDate(a)))
    .slice(0, MCP_RECENT_COMPLAINTS)
    .map(c => ({
      ...c,
      summary: c.summary && c.summary.length > MCP_SUMMARY_CHARS ? c.summary.slice(0, MCP_SUMMARY_CHARS) + '...' : c.summary,
    }));
  if (complaints?.pending) return { ...complaints, complaints: undefined, recent: [], top_components: [],
    note: 'NHTSA had not sent its owner-complaint list for this make, model and year in time (a common model\'s list can take 15 s or more), so the count is unknown here, not zero. The request keeps running; call decode_vin again in a minute for the list (cached once it arrives).' };
  return {
    ...complaints,
    complaints: undefined,
    count: complaints?.available === false || complaints?.count === null ? null : list.length,
    summary: complaints?.summary,
    top_components: [...byComponent].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([component, count]) => ({ component, count })),
    recent,
    ...(list.length > recent.length && {
      note: `Showing the ${recent.length} most recent of ${list.length} complaints. The REST endpoint /api/vin/{vin}/complaints returns all of them.`,
    }),
  };
}

// ---- REST output ----
// The REST report keeps its shape, but a common car has thousands of complaints
// (about 1.5 MB of JSON), which scripts and AI agents rarely want. By default it
// carries the most recent ones and says so; ?complaints=all returns every one.
const REST_RECENT_COMPLAINTS = 25;

export function restReport(report, { allComplaints = false } = {}) {
  const list = report?.complaints?.complaints;
  if (allComplaints || !Array.isArray(list) || list.length <= REST_RECENT_COMPLAINTS) return report;
  const { top_components } = compactComplaints(report.complaints);
  const recent = [...list].sort((a, b) => filedDate(b).localeCompare(filedDate(a))).slice(0, REST_RECENT_COMPLAINTS);
  return { ...report, complaints: {
    ...report.complaints,
    complaints: recent,
    returned: recent.length,
    truncated: true,
    top_components,
    note: `Showing the ${recent.length} most recent of ${list.length} complaints. Add ?complaints=all for every complaint, or use /api/vin/${report.vin}/complaints.`,
  } };
}

export function mcpReport(report) {
  if (!report?.vehicle) return report;
  const { raw_nhtsa, ...rest } = report;
  return { ...rest, ...compactExtraBlocks(rest), complaints: compactComplaints(report.complaints), ...(rest.decode_checks ? { decode_checks: compactDecodeChecks(rest.decode_checks) } : {}) };
}

export async function compareVehicles(vins) {
  if (!Array.isArray(vins) || vins.length < 2 || vins.length > 4 || vins.some(v => typeof v !== 'string' || !validateVin(v).valid)) throw new InputError('Provide 2–4 valid VINs');
  const normalized=vins.map(normalizeVin);
  if (new Set(normalized).size !== normalized.length) throw new InputError('Choose distinct VINs');
  const results=await Promise.all(normalized.map(async vin=>{
    // A comparison waits for NHTSA's complaints (no pending status): it is printed and exported as one table.
    try {return {vin,report:mcpReport(await fullReport(vin,{complaintsWaitMs:Infinity}))};}
    catch {return {vin,error:'Report unavailable; retry later'};}
  }));
  return {results,note:'Recall and complaint counts are model-year data, not a ranking of individual vehicle safety. mcp.vin does not check any VIN\'s recall repairs; each report links to the manufacturer\'s and NHTSA\'s VIN recall pages. Missing data is not zero.'};
}

