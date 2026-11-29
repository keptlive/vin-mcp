/**
 * Local asking prices and cars for sale, from mcp.vin's own index of dealer websites.
 *
 * The index lives on a second server of ours; this module asks its private price service (lib has no copy of the
 * data). The report must never wait on it: one short timeout, and any failure is an explicit "unavailable".
 * Prices are dealer ASKING prices. Trade-in and private-party figures are rules of thumb applied to them
 * (82% and 91%), not measurements; the page says so.
 */
import { InputError } from './research.mjs';

const BASE = process.env.MARKET_API_URL ?? 'http://10.77.0.1:8791';
const TIMEOUT_MS = 3500;
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Validate what the browser sent. ZIP and mileage are optional; a bad optional value is an error, not ignored. */
export function marketQuery(body = {}) {
  const year = Number(body.year);
  const make = text(body.make, 60), model = text(body.model, 80);
  if (!Number.isInteger(year) || year < 1981 || year > 2100) throw new InputError('year must be a model year');
  if (!make || !model) throw new InputError('make and model are required');
  const query = { year, make, model };
  const trim = text(body.trim, 60);
  if (trim) query.trim = trim;
  if (body.vin != null && body.vin !== '') {
    const vin = String(body.vin).toUpperCase();
    if (!VIN_RE.test(vin)) throw new InputError('vin must be a 17-character VIN');
    query.vin = vin;
  }
  if (body.zip != null && body.zip !== '') {
    const zip = String(body.zip).trim();
    if (!/^\d{5}$/.test(zip)) throw new InputError('zip must be a 5-digit US ZIP code');
    query.zip = zip;
  }
  if (body.miles != null && body.miles !== '') {
    const miles = Number(body.miles);
    if (!Number.isInteger(miles) || miles < 0 || miles > 500000) throw new InputError('miles must be between 0 and 500,000');
    query.miles = miles;
  }
  const series = text(body.series, 60);
  if (series) query.series = series;
  // A pickup or van (from the server's decode): the price service never prices it with other weight series. Sent as
  // 0 or 1 whenever the server decoded the VIN, so the price service can tell this caller from the website before
  // this change (no flag: it never gets decoded listings of several weight series).
  if (body.work === true || body.work === 1 || body.work === '1') query.work = 1;
  else if (body.work === false || body.work === 0 || body.work === '0') query.work = 0;
  return query;
}

/** A pickup, van, chassis cab or other truck by its decode (as lib/model-names.mjs reads "work" vehicles). */
export function workVehicle(v = {}) {
  return /TRUCK|INCOMPLETE|BUS/i.test(v.vehicle_type || '') || /pickup|van|chassis|cutaway|incomplete/i.test(v.body_class || '');
}

/**
 * The price answer for one decoded vehicle. The web route calls this (server.mjs POST /api/market); a REST route or an
 * MCP tool for prices should call it too, so every caller gets the same matching.
 *
 * Input
 *   decoded  {vin?, vehicle: {year, make, model, trim?}, raw?: {Series?, Series2?, Trim?, BodyCabType?}}: the report's
 *            `vehicle` (vPIC's decode, as lib/nhtsa.mjs decodeVin returns it) and vPIC's raw fields. The price service
 *            matches year, make and model to dealer listings whose own VINs were decoded the same way, and prefers
 *            listings of the same vPIC Series ("1500" for a Silverado 1500); `vin` marks this car when a dealer lists it.
 *            Series2, Trim and BodyCabType are not used for matching yet (Trim is: the dealer's trim text, as before).
 *   zip      optional 5-digit US ZIP code: prices within 50, 150 or 500 miles, else national.
 *   miles    optional odometer reading, 0-500,000: the used-car price is read at that mileage.
 * Output: the price service's answer, or {ok: false, reason: 'unavailable'} on any outage (never throws for one):
 *   {ok: true, as_of, year, make, model, zip, mode: 'used'|'new', comparables, radius_miles, national_comparables,
 *    dealer_asking: {low, mid, high}, private_party?, trade_in?: {low, mid, high}, miles?, per_10k_miles_pct?,
 *    typical_miles?, points: [[miles, price]], listings: [{vin, price, miles, year, trim, condition, color, dealer, city,
 *    state, url, distance}], this_car, notes: ['zip_unknown'|'nearby_years'|'thin'|'no_mileage_adjustment'|
 *    'similar_models'|'other_series'|'same_weight_series'|'wider_years'|'few_same_series'], match: 'vin_decoded'
 *    (listings matched by their decoded VINs) | 'dealer_name' (by the dealers' model text: older price service or too
 *    few decoded matches), series? (the Series matched), series_used? (series keys included besides the VIN's own),
 *    series_unknown_cars? (cars included whose series is not known), models_used?, trim?}
 *   or {ok: false, reason: 'no_comparables' (notes: ['series_not_listed'] when no car of its weight series is listed)
 *    | 'series_unknown' (a pickup or van whose weight series the VIN does not give, listed in several; series_used)}.
 *   Weight series are never mixed silently, and for a pickup or van (`work`, sent from the decode) not at all.
 * Throws InputError for a bad year, make, model, VIN, ZIP or mileage.
 */
export async function marketForVehicle(decoded, { zip, miles } = {}, opts = {}) {
  const v = decoded?.vehicle || {}, raw = decoded?.raw || {};
  return market({ vin: decoded?.vin ?? '', year: v.year, make: v.make, model: v.model, trim: v.trim || '', series: raw.Series || '', zip, miles,
    work: workVehicle(v) }, opts);
}

/** Ask the price service. Returns its answer, or {ok:false, reason:'unavailable'}: never throws for an outage. */
export async function market(body, { fetchImpl = fetch, base = BASE, timeoutMs = TIMEOUT_MS } = {}) {
  const query = marketQuery(body);
  if (!base || base === 'off') return { ok: false, reason: 'unavailable' };
  const url = `${base}/market?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) return { ok: false, reason: 'unavailable' };
    const data = await res.json();
    return data && typeof data === 'object' ? data : { ok: false, reason: 'unavailable' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}
