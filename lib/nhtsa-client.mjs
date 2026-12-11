/**
 * Local-first VIN decoder and lightweight NHTSA safety lookup client.
 *
 * 1. VIN decode runs locally against data/vpic.db (NHTSA's monthly vPIC database with
 *    reviewed rule fixes applied, transparent official values preserved).
 * 2. If data/vpic.db is not installed (or VPIC_LOCAL_DB=off), falls back to NHTSA's
 *    public vPIC API automatically.
 * 3. Optional model-year recalls, complaints summary, and 5-star crash ratings query
 *    NHTSA's public APIs directly with an in-memory LRU cache.
 */
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { normalizeVin, validateVin } from './validate.mjs';
import { decodeLocal, VPIC_DB_FILE } from './vpic-local.mjs';
import { parseDecodedResult } from './vpic-parse.mjs';
import { downloadState } from './download-vpic.mjs';

const VPIC_API = 'https://vpic.nhtsa.dot.gov/api/vehicles';
const NHTSA_API = 'https://api.nhtsa.gov';
const TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX = 250;

const cache = new Map();

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expires) { cache.delete(key); return undefined; }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function cacheSet(key, value) {
  cache.delete(key);
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

export function clearCache() { cache.clear(); }

function stripNulls(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined && v !== '') out[k] = v;
  }
  return out;
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'vin-mcp/local' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function resolveDbFile(dbFile) {
  if (dbFile) return dbFile;
  if (process.env.VPIC_LOCAL_DB === 'off') return null;
  return process.env.VPIC_LOCAL_DB || VPIC_DB_FILE;
}

/** Status of the local improved NHTSA vPIC database (data/vpic.db). */
export function vpicStatus({ dbFile } = {}) {
  const file = resolveDbFile(dbFile);
  const dl = downloadState();
  if (!file || !existsSync(file)) {
    return {
      installed: false,
      path: file || VPIC_DB_FILE,
      auto_download: dl,
      note: dl.downloading
        ? 'Downloading the latest improved NHTSA vPIC database in the background; decode_vin uses NHTSA\'s live API until ready.'
        : 'Local vPIC database not installed yet. Run "npm run download-db" (fast) or "npm run build-db" to install it; decode_vin falls back to NHTSA\'s live vPIC API meanwhile.',
    };
  }
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(r => [r.key, r.value]));
    const hasFixes = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'rule_fix_entry'").get());
    const fixes = hasFixes
      ? db.prepare("SELECT fix_id, status, summary FROM rule_fix_entry ORDER BY fix_id").all()
      : [];
    return {
      installed: true,
      release: meta.release || null,
      built_at: meta.built_at || null,
      rule_fixes_applied: fixes.filter(f => f.status === 'applied').length,
      rule_fixes_total: fixes.length,
      rule_fixes: fixes.map(f => ({ id: f.fix_id, status: f.status, summary: f.summary })),
    };
  } catch (err) {
    return { installed: false, error: err.message };
  } finally {
    try { db?.close(); } catch {}
  }
}

/** Decode a single VIN locally via data/vpic.db (with reviewed rule fixes), falling back to NHTSA's live API. */
export async function decodeVin(input, { dbFile, allowLive = true, includeRaw = false } = {}) {
  const vin = normalizeVin(input);
  const validation = validateVin(vin);
  if (!validation.valid) return { valid: false, vin, validation, vehicle: null };

  const file = resolveDbFile(dbFile);
  let fallbackReason = null;
  if (file && existsSync(file)) {
    const local = decodeLocal(vin, { file });
    if (local.available) {
      const parsed = parseDecodedResult(local.values);
      return {
        valid: true,
        vin,
        validation,
        vehicle: parsed.vehicle,
        engine: stripNulls(parsed.engine),
        transmission: stripNulls(parsed.transmission),
        dimensions: stripNulls(parsed.dimensions),
        plant: stripNulls(parsed.plant),
        safety_equipment: stripNulls(parsed.safety),
        decode_source: {
          source: 'local_vpic_sqlite',
          vpic_release: local.release || null,
          rule_fixes_in_dataset: local.rule_fixes_in_dataset || 0,
          rule_fixes_changed_this_vin: Boolean(local.rule_fixes?.length),
        },
        ...(local.rule_fixes?.length ? { vpic_rule_fixes: local.rule_fixes } : {}),
        ...(includeRaw ? { raw_nhtsa: local.values } : {}),
      };
    }
    fallbackReason = local.reason || 'local_decode_failed';
  } else {
    fallbackReason = file ? 'dataset_not_installed' : 'local_db_disabled';
  }

  if (!allowLive) {
    return { valid: true, vin, validation, vehicle: null, error: 'Local vPIC database unavailable and live fallback disabled', fallback_reason: fallbackReason };
  }

  const key = `live-decode:${vin}`;
  let raw = cacheGet(key);
  if (!raw) {
    const data = await fetchJson(`${VPIC_API}/DecodeVinValues/${vin}?format=json`);
    raw = data?.Results?.[0];
    if (!raw || !raw.Make) return { valid: true, vin, validation, vehicle: null, error: 'NHTSA vPIC returned no vehicle for this VIN' };
    cacheSet(key, raw);
  }
  const parsed = parseDecodedResult(raw);
  return {
    valid: true,
    vin,
    validation,
    vehicle: parsed.vehicle,
    engine: stripNulls(parsed.engine),
    transmission: stripNulls(parsed.transmission),
    dimensions: stripNulls(parsed.dimensions),
    plant: stripNulls(parsed.plant),
    safety_equipment: stripNulls(parsed.safety),
    decode_source: { source: 'nhtsa_vpic_api', fallback_reason: fallbackReason },
    ...(includeRaw ? { raw_nhtsa: raw } : {}),
  };
}

/** Batch decode 1–50 VINs (instant locally; live NHTSA fallback if DB absent). */
export async function batchDecode(vins, opts = {}) {
  const normalized = vins.map(normalizeVin);
  return Promise.all(normalized.map(v => decodeVin(v, opts)));
}

/** Live NHTSA model-year recalls (not VIN repair status). */
export async function getRecalls(make, model, year, { trimText = false } = {}) {
  const key = `recalls:${make.toUpperCase()}|${model.toUpperCase()}|${year}`;
  let rows = cacheGet(key);
  if (!rows) {
    try {
      const qs = new URLSearchParams({ make, model, modelYear: String(year) });
      const data = await fetchJson(`${NHTSA_API}/recalls/recallsByVehicle?${qs}`);
      rows = Array.isArray(data?.results) ? data.results : [];
      cacheSet(key, rows);
    } catch {
      return { available: false, reason: 'nhtsa_unavailable', scope: 'make_model_year', vin_specific: false, count: null, recalls: [] };
    }
  }
  const clip = (s, n = 260) => (trimText && typeof s === 'string' && s.length > n ? s.slice(0, n) + '...' : s || '');
  const recalls = rows.map(r => ({
    campaign_number: r.NHTSACampaignNumber || '',
    component: r.Component || '',
    summary: clip(r.Summary),
    consequence: clip(r.Consequence),
    remedy: clip(r.Remedy),
    report_received_date: r.ReportReceivedDate || '',
    ...(r.parkIt ? { park_it: true } : {}),
    ...(r.parkOutSide ? { park_outside: true } : {}),
  }));
  return {
    available: true,
    scope: 'make_model_year',
    vin_specific: false,
    count: recalls.length,
    recalls,
    note: 'NHTSA model-year recall campaigns, not this VIN\'s repair status.',
  };
}

/** Live NHTSA complaints summary (counts, top components, 10 most recent). */
export async function getComplaintsSummary(make, model, year) {
  const key = `complaints:${make.toUpperCase()}|${model.toUpperCase()}|${year}`;
  let rows = cacheGet(key);
  if (!rows) {
    try {
      const qs = new URLSearchParams({ make, model, modelYear: String(year) });
      const data = await fetchJson(`${NHTSA_API}/complaints/complaintsByVehicle?${qs}`);
      rows = Array.isArray(data?.results) ? data.results : [];
      cacheSet(key, rows);
    } catch {
      return { available: false, reason: 'nhtsa_unavailable', scope: 'make_model_year', vin_specific: false, count: null };
    }
  }
  let crashes = 0, fires = 0, injuries = 0, deaths = 0;
  const byComp = new Map();
  for (const r of rows) {
    if (r.crash === true || String(r.crash).toUpperCase() === 'YES') crashes++;
    if (r.fire === true || String(r.fire).toUpperCase() === 'YES') fires++;
    injuries += Number(r.numberOfInjuries || 0);
    deaths += Number(r.numberOfDeaths || 0);
    for (const part of String(r.components || 'UNKNOWN').split(',')) {
      const name = part.trim() || 'UNKNOWN';
      byComp.set(name, (byComp.get(name) || 0) + 1);
    }
  }
  const top_components = [...byComp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([component, count]) => ({ component, count }));
  const recent = rows.slice(0, 5).map(r => ({
    odi_number: r.odiNumber,
    date: r.dateComplaintFiled || '',
    components: r.components || '',
    summary: typeof r.summary === 'string' && r.summary.length > 300 ? r.summary.slice(0, 300) + '...' : (r.summary || ''),
  }));
  return {
    available: true,
    scope: 'make_model_year',
    vin_specific: false,
    count: rows.length,
    summary: { crashes, fires, injuries, deaths },
    top_components,
    recent,
  };
}

/** Live NHTSA 5-star crash-test safety ratings for a make/model/year. */
export async function getSafetyRatings(make, model, year) {
  const key = `ratings:${make.toUpperCase()}|${model.toUpperCase()}|${year}`;
  let cached = cacheGet(key);
  if (cached) return cached;
  try {
    const list = await fetchJson(`${NHTSA_API}/SafetyRatings/modelyear/${year}/make/${encodeURIComponent(make)}/model/${encodeURIComponent(model)}`);
    const variants = Array.isArray(list?.Results) ? list.Results : [];
    if (!variants.length) {
      const out = { available: true, rated: false, scope: 'make_model_year', variants: [] };
      cacheSet(key, out);
      return out;
    }
    const detailed = await Promise.all(variants.slice(0, 4).map(async v => {
      try {
        const d = await fetchJson(`${NHTSA_API}/SafetyRatings/VehicleId/${v.VehicleId}`);
        const r = d?.Results?.[0] || {};
        return {
          vehicle_id: v.VehicleId,
          description: r.VehicleDescription || v.VehicleDescription || '',
          overall: r.OverallRating || 'Not Rated',
          front_crash: r.OverallFrontCrashRating || 'Not Rated',
          side_crash: r.OverallSideCrashRating || 'Not Rated',
          rollover: r.RolloverRating || 'Not Rated',
        };
      } catch {
        return { vehicle_id: v.VehicleId, description: v.VehicleDescription || '', overall: 'Not Rated' };
      }
    }));
    const out = { available: true, rated: true, scope: 'make_model_year', variants: detailed };
    cacheSet(key, out);
    return out;
  } catch {
    return { available: false, reason: 'nhtsa_unavailable', scope: 'make_model_year' };
  }
}
