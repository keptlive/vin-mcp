/**
 * The research lookups' answers from mcp.vin's copy of EPA's fuel economy data (data/fueleconomy.db, built from
 * fueleconomy.gov's vehicles.csv.zip and emissions.csv.zip by scripts/import-fueleconomy.py; checked daily by
 * scripts/nhtsa-build.sh epa, docs/nhtsa-local-data.md). Each answer has the shape of the FuelEconomy.gov web service
 * answer it replaces (https://www.fueleconomy.gov/ws/rest/vehicle/...), so lib/research.mjs handles local and live
 * answers alike. The rules were measured against saved live answers on 2026-11-28 (docs/nhtsa-local-data.md, EPA):
 *
 *  - menus: years newest first; makes and models in case-insensitive order; a configuration's option text is the
 *    transmission (Automatic -> Auto, Manual -> Man), "N cyl", "D.D L", then ", Diesel", ", Turbo", ", Sup Charg"
 *    as the record says; options are ordered by transmission text, then EPA id. No matching rows: null.
 *  - vehicle record: every column of the CSV row, as text, exactly as published; createdOn and modifiedOn in the web
 *    service's ISO form; emissionsList from the emissions rows (an object for one row, a list for several, null for
 *    none, as the service does). The service also sends 19 fields that no EPA bulk file has (EPA_LIVE_ONLY_FIELDS):
 *    they are absent here. fuelCost08 and youSaveSpend are EPA's figures at the fuel prices of the file's date; the
 *    service recomputes them with today's. The answer's data_source.note says both (lib/research.mjs).
 *  - emissions: the same rows as the service; the service's order follows no rule visible in the file (file order here).
 *
 * The file is opened per lookup (read-only), so a refreshed file is read at once without a restart.
 * FUELECONOMY_DB replaces the path; FUELECONOMY_DB=off turns the local answers off (tests).
 */
import Database from 'better-sqlite3';
import {existsSync} from 'node:fs';
import {FUELECONOMY_FILE} from './fueleconomy-index.mjs';
import {dataStatus} from './data-status.mjs';

export const EPA_SOURCE_LOCAL = 'mcp_vin_epa_local';
export const EPA_SOURCE_LIVE = 'fueleconomy_gov_api';
/** Days after the copy was last confirmed against EPA's files (confirmed_at: the daily build server check, else the
 * file's build time) when the research lookups ask the live service first: the daily refresh has then failed for
 * months (the freshness check mails after 2 days). A quiet EPA does not count: an unchanged file is still confirmed. */
export const EPA_STALE_DAYS = 90;
/** Fields the live vehicle record has and no EPA bulk file does (compared with the live service on 2026-11-28). */
export const EPA_LIVE_ONLY_FIELDS = Object.freeze(['battery', 'city08_H', 'cityMpk', 'cityUmpk', 'comb08_H', 'combMpk', 'combUmpk',
  'cylDeact', 'cylDeactYesNo', 'highway08_H', 'highwayMpk', 'highwayUmpk', 'mpgRevised', 'UCity5ce_H', 'UCity_H', 'UCmb5ce_H',
  'UCombined_H', 'UHighway_H', 'UHwy5ce_H']);
const MONTHS = {Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12'};
const ZONES = {EST: '-05:00', EDT: '-04:00', CST: '-06:00', CDT: '-05:00', MST: '-07:00', MDT: '-06:00', PST: '-08:00', PDT: '-07:00', UTC: '+00:00', GMT: '+00:00'};

/** The file the research lookups read, or null when switched off. `opts.file` (tests) wins. */
export function epaLocalFile(opts = {}) {
  if (opts && 'file' in opts) return opts.file;
  const env = process.env.FUELECONOMY_DB;
  if (env === 'off') return null;
  return env || FUELECONOMY_FILE;
}

/** "Fri Nov 03 00:00:00 EDT 2017" (vehicles.csv) -> "2017-11-03T00:00:00-04:00" (the web service). Other text as is. */
export function serviceDate(text) {
  const m = /^\w{3} (\w{3}) (\d{2}) (\d{2}:\d{2}:\d{2}) ([A-Z]{3}) (\d{4})$/.exec(String(text ?? ''));
  if (!m || !MONTHS[m[1]] || !ZONES[m[4]]) return text;
  return `${m[5]}-${MONTHS[m[1]]}-${m[2]}T${m[3]}${ZONES[m[4]]}`;
}

/**
 * When this copy was last confirmed against EPA's files: the web server's status line for fueleconomy (written hourly
 * from the build server's daily check, lib/data-status.mjs) when it describes this very build (same built_at), else
 * the build time itself (the file was made from EPA's files of that moment). `opts.state`: the status directory (tests).
 */
function confirmedAt(builtAt, opts) {
  const line = dataStatus(opts?.state)?.fueleconomy;
  if (builtAt && line?.confirmed_at && line.built_at === builtAt && Number.isFinite(Date.parse(line.confirmed_at))) return line.confirmed_at;
  return builtAt;
}

/** Dataset facts for data_source, from the file's metadata. */
function infoOf(meta, opts) {
  const lm = meta.source_last_modified ?? (meta.sources || []).find(s => s.file === 'vehicles.csv.zip')?.last_modified ?? null;
  const date = lm ? new Date(Date.parse(lm)) : null;
  const built = meta.built_at ?? meta.indexed_at ?? null;
  return {file_date: date && Number.isFinite(date.getTime()) ? date.toISOString().replace('.000Z', 'Z') : null,
    built_at: built, confirmed_at: confirmedAt(built, opts), model_years: meta.model_years ?? null};
}

/** Runs fn(db, meta) on the file; {available:false, reason} when it is off, missing, unreadable or too old a format. */
function withFile(opts, fn) {
  const file = epaLocalFile(opts);
  if (!file) return {available: false, reason: 'local_data_off'};
  if (!existsSync(file)) return {available: false, reason: 'dataset_not_installed'};
  let db;
  try {
    db = new Database(file, {readonly: true, fileMustExist: true});
    const meta = JSON.parse(db.prepare("SELECT value FROM metadata WHERE key='source'").get().value);
    // A file built before the full records were kept (schema 1, the importer before 2026-11-28) answers the fuel
    // matcher but not these lookups.
    if (!(meta.schema >= 2) || !Array.isArray(meta.columns)) return {available: false, reason: 'dataset_outdated', info: infoOf(meta, opts)};
    return {available: true, ...fn(db, meta), info: infoOf(meta, opts)};
  } catch (err) {
    console.error('[epa-local] lookup error:', err.message);
    return {available: false, reason: 'dataset_unreadable'};
  } finally {
    db?.close();
  }
}

/** Facts about the installed file (null when it is off or unreadable). */
export function epaLocalInfo(opts = {}) {
  const r = withFile(opts, () => ({}));
  return r.info ?? null;
}

const fixed1 = v => (v === null || v === undefined || v === '' ? null : Number(v).toFixed(1));
const transmissionText = t => String(t ?? '').replace(/^Automatic\b/, 'Auto').replace(/^Manual\b/, 'Man');
const isDiesel = r => r.atvType === 'Diesel' || r.fuelType === 'Diesel' || r.fuelType1 === 'Diesel';

/** The web service's option text for one configuration, e.g. "Auto (S8), 4 cyl, 2.0 L, Turbo, Sup Charg". */
export function optionText(r) {
  const parts = [transmissionText(r.trany)];
  if (Number(r.cylinders) > 0) parts.push(`${Number(r.cylinders)} cyl`);
  if (Number(r.displ) > 0) parts.push(`${fixed1(r.displ)} L`);
  if (isDiesel(r)) parts.push('Diesel');
  if (r.tCharger === 'T') parts.push('Turbo');
  if (r.sCharger === 'S') parts.push('Sup Charg');
  return parts.filter(Boolean).join(', ');
}

const byText = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0; };

/**
 * A catalog menu as the web service's menuItem list ([{text, value}], strings), or null when nothing matches.
 * level: year | make (query.year) | model (year, make) | options (year, make, model).
 */
export function localMenu(level, query = {}, opts = {}) {
  return withFile(opts, (db, meta) => {
    const year = Number(query.year);
    if (level !== 'year' && Array.isArray(meta.model_years) && year > meta.model_years[1]) return {available: false, reason: 'not_in_dataset'};
    let items;
    if (level === 'year') {
      items = db.prepare('SELECT DISTINCT year FROM vehicles ORDER BY year DESC').all().map(r => ({text: String(r.year), value: String(r.year)}));
    } else if (level === 'make') {
      items = db.prepare('SELECT DISTINCT make FROM vehicles WHERE year=?').all(year).map(r => r.make).sort(byText).map(m => ({text: m, value: m}));
    } else if (level === 'model') {
      items = db.prepare('SELECT DISTINCT model FROM vehicles WHERE year=? AND make=? COLLATE NOCASE').all(year, String(query.make))
        .map(r => r.model).sort(byText).map(m => ({text: m, value: m}));
    } else {
      items = db.prepare('SELECT id, trany, cylinders, displ, tCharger, sCharger, atvType, fuelType, fuelType1 FROM vehicles WHERE year=? AND make=? COLLATE NOCASE AND model=? COLLATE NOCASE')
        .all(year, String(query.make), String(query.model))
        .sort((a, b) => byText(String(a.trany ?? ''), String(b.trany ?? '')) || a.id - b.id)
        .map(r => ({text: optionText(r), value: String(r.id)}));
    }
    return {menuItem: items.length ? items : null};
  });
}

function emissionRows(db, id) {
  return db.prepare('SELECT efid, id, salesArea, score, scoreAlt, smartwayScore, standard, stdText FROM emission_rows WHERE id=? ORDER BY seq').all(Number(id))
    .map(r => ({...r, id: String(r.id)}));
}
const listOrOne = rows => (rows.length === 1 ? rows[0] : rows);

/** The web service's vehicle record for an EPA id; {available:false, reason:'not_in_dataset'} when the file lacks it. */
export function localRecord(id, opts = {}) {
  return withFile(opts, (db, meta) => {
    const row = db.prepare('SELECT row FROM records WHERE id=?').get(Number(id));
    if (!row) return {available: false, reason: 'not_in_dataset'};
    const values = JSON.parse(row.row);
    const record = Object.fromEntries(meta.columns.map((c, i) => [c, values[i] ?? '']));
    record.createdOn = serviceDate(record.createdOn);
    record.modifiedOn = serviceDate(record.modifiedOn);
    const em = emissionRows(db, id);
    record.emissionsList = em.length ? {emissionsInfo: listOrOne(em)} : null;
    return {record};
  });
}

/** The web service's emissions answer for an EPA id ({emissionsInfo} or null for none). */
export function localEmissions(id, opts = {}) {
  return withFile(opts, db => {
    if (!db.prepare('SELECT 1 FROM records WHERE id=?').get(Number(id))) return {available: false, reason: 'not_in_dataset'};
    const em = emissionRows(db, id);
    return {emissions: em.length ? {emissionsInfo: listOrOne(em)} : null};
  });
}

/** Why the live service answers instead of the local copy, or null when the local copy answers. Staleness counts from
 * the last confirmation against EPA's files (info.confirmed_at), not from EPA's file date. */
export function epaFallbackReason(local, now = new Date()) {
  if (!local) return 'dataset_not_installed';
  if (local.available === false) return local.reason || 'dataset_unreadable';
  const date = Date.parse(local.info?.confirmed_at || '');
  if (!Number.isFinite(date)) return 'dataset_date_unknown';
  if (now.getTime() - date > EPA_STALE_DAYS * 86_400_000) return 'dataset_stale';
  return null;
}
