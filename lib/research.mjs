/**
 * Public EPA and Transport Canada research; independent of VIN-specific claims.
 * The EPA catalog menus, vehicle records and emissions lists come from mcp.vin's copy of EPA's fuel economy files
 * (lib/epa-local.mjs, data/fueleconomy.db, checked daily); the FuelEconomy.gov web service answers only when that
 * copy cannot (data_source.fallback_reason). Fuel prices and owner-reported MPG (fueleconomy.gov) and Canadian
 * dimensions (NHTSA's vPIC API) have no public bulk file and are asked live. Every answer carries data_source.
 */
import {localMenu, localRecord, localEmissions, epaFallbackReason, EPA_SOURCE_LOCAL, EPA_SOURCE_LIVE, EPA_LIVE_ONLY_FIELDS} from './epa-local.mjs';

const cache = new Map();
const EPA = 'https://www.fueleconomy.gov/ws/rest';
const EPA_FILES_URL = 'https://www.fueleconomy.gov/feg/download.shtml';
const HOUR_MS = 3_600_000;
/** A live answer given because the local copy could not answer is kept only this long (lib/cache.mjs, FALLBACK_TTL_MS). */
const FALLBACK_TTL_MS = 5 * 60_000;
export class InputError extends Error {}
/** Transport Canada's Canadian Vehicle Specifications are published under the Open Government Licence – Canada, which
 * asks users to acknowledge the source with this statement and a link to the licence (open.canada.ca). */
export const TC_LICENCE = Object.freeze({attribution:'Contains information licensed under the Open Government Licence – Canada.',licence_url:'https://open.canada.ca/en/open-government-licence-canada',publisher:'Transport Canada (Canadian Vehicle Specifications)'});
export function yearValue(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1971 || n > new Date().getUTCFullYear()+2) throw new InputError('Invalid model year');
  return String(n);
}
export function textValue(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new InputError(`Provide ${name} (1–100 characters)`);
  return value.trim();
}
async function source(url, provider, validate = () => true, {ttl = HOUR_MS} = {}) {
  const old = cache.get(url);
  if (old && old.expires > Date.now()) return old.value;
  try {
    const r = await fetch(url, {headers:{Accept:'application/json'}, signal:AbortSignal.timeout(12000)});
    if (!r.ok) throw Error('HTTP '+r.status);
    const data = await r.json();
    if (!validate(data)) return {available:false,reason:'invalid_response',source:{provider,url},data:null};
    const value = {available:true, source:{provider,url,retrieved_at:new Date().toISOString()},data};
    if (cache.size >= 300) cache.delete(cache.keys().next().value);
    cache.set(url,{expires:Date.now()+ttl,value});
    return value;
  } catch {
    return {available:false,reason:'upstream_unavailable',source:{provider,url},data:null};
  }
}
const LIVE_LABELS = {epa: 'FuelEconomy.gov web service, live', vpic: 'NHTSA vPIC API (Transport Canada specifications), live'};
/** Where a research answer came from: mcp.vin's copy of EPA's files (with the file date) or a live service. */
function localSource(local, extra = {}) {
  return {source: EPA_SOURCE_LOCAL, label: 'mcp.vin copy of EPA\'s fuel economy files (fueleconomy.gov vehicles.csv and emissions.csv)', ...local.info, fallback_reason: null, ...extra};
}
function liveSource(reason, local, service = 'epa') {
  return {source: service === 'epa' ? EPA_SOURCE_LIVE : 'nhtsa_vpic_api', label: LIVE_LABELS[service], fallback_reason: reason,
    ...(local !== undefined ? {local_file_date: local?.info?.file_date ?? null} : {live_only: 'no public bulk file has this'})};
}

/** What a local vehicle record lacks or computes differently from the live service's (docs/nhtsa-local-data.md, EPA). */
const LOCAL_RECORD = {note: `From EPA's files: the ${EPA_LIVE_ONLY_FIELDS.length} fields only the live service sends are absent (live_only_fields_absent); fuelCost08 and youSaveSpend are EPA's file values at the fuel prices of the file's date, which the live service recomputes with current prices.`,
  live_only_fields_absent: EPA_LIVE_ONLY_FIELDS};
const LOCAL_EMISSIONS = {note: 'From EPA\'s files, in the file\'s order; the live service may list the same rows in another order.'};

/**
 * The local copy's answer (`toData(local)`, data_source with `about`: what it lacks), else the live service's (`url`);
 * when the local copy is only stale and the live service fails, the local copy again, marked live_api: 'failed'.
 * Like lib/nhtsa.mjs localFirst.
 */
async function epaLocalFirst(local, url, provider, validate, toData, now, about = {}) {
  const reason = epaFallbackReason(local, now);
  const localAnswer = (extra = {}) => ({available: true, source: {provider, url: EPA_FILES_URL, file_date: local.info?.file_date ?? null}, data: toData(local),
    data_source: localSource(local, {...about, ...extra, ...(about.note || extra.note ? {note: [extra.note, about.note].filter(Boolean).join(' ')} : {})})});
  if (!reason) return localAnswer();
  const live = await source(url, provider, validate, {ttl: FALLBACK_TTL_MS});
  if (!live.available && local?.available) return localAnswer({fallback_reason: reason, live_api: 'failed', note: 'The live FuelEconomy.gov service was asked because of the fallback reason and did not answer; this is the local copy.'});
  return {...live, data_source: liveSource(reason, local)};
}

/** Options (tests): {file: the local EPA file or null, now}. */
export async function catalog(level, query={}, opts={}) {
  if (!['year','make','model','options'].includes(level)) throw new InputError('Unknown catalog level');
  const params = new URLSearchParams();
  if (level !== 'year') params.set('year',yearValue(query.year));
  if (['model','options'].includes(level)) params.set('make',textValue(query.make,'make'));
  if (level === 'options') params.set('model',textValue(query.model,'model'));
  const local = localMenu(level, Object.fromEntries(params), opts);
  const r = await epaLocalFirst(local, `${EPA}/vehicle/menu/${level}?${params}`, 'EPA FuelEconomy.gov', d => d === null || (d && (Array.isArray(d.menuItem) ? d.menuItem : [d.menuItem]).every(i => i && typeof i.value === 'string' && typeof i.text === 'string')),
    l => ({menuItem: l.menuItem}), opts.now);
  if (!r.available) return r;
  const items=r.data?.menuItem;
  if (!items) return {...r,data:[],scope:'vehicle configuration; not VIN-specific'};
  const data=(Array.isArray(items)?items:[items]).map(i=>({value:String(i.value),text:String(i.text)}));
  return {...r,data,scope:'vehicle configuration; not VIN-specific'};
}
export async function epaRecord(id, opts={}) {
  if (!/^\d{1,6}$/.test(String(id))) throw new InputError('Invalid EPA vehicle ID');
  const r=await epaLocalFirst(localRecord(id, opts), `${EPA}/vehicle/${id}`,'EPA FuelEconomy.gov', d => d && String(d.id)===String(id) && d.year && d.make && d.model, l => l.record, opts.now, LOCAL_RECORD);
  return {...r,scope:'EPA test configuration; not an exact-VIN match',reference_url:`https://www.fueleconomy.gov/feg/Find.do?action=sbs&id=${id}`};
}
export async function emissions(id, opts={}) {
  if (!/^\d{1,6}$/.test(String(id))) throw new InputError('Invalid EPA vehicle ID');
  return {...await epaLocalFirst(localEmissions(id, opts), `${EPA}/vehicle/emissions/${id}`,'EPA emissions',d => d===null || (d && (Array.isArray(d.emissionsInfo)?d.emissionsInfo:[d.emissionsInfo]).every(x=>x && String(x.id)===String(id))), l => l.emissions, opts.now, LOCAL_EMISSIONS),scope:'EPA test configuration'};
}
export async function fuelPrices() {
  return {...await source(`${EPA}/fuelprices`,'EPA FuelEconomy.gov', d => d && ['regular','electric'].every(k => d[k] !== null && d[k] !== '' && Number.isFinite(Number(d[k])) && Number(d[k])>0)),data_source:liveSource(null),scope:'EPA calculation assumptions; not a local pump-price quote',units:{regular:'USD/gallon',midgrade:'USD/gallon',premium:'USD/gallon',diesel:'USD/gallon',e85:'USD/gallon',electric:'USD/kWh'}};
}
export async function dimensions(query) {
  const params=new URLSearchParams({year:yearValue(query.year),make:textValue(query.make,'make'),model:textValue(query.model,'model'),units:'Metric',format:'json'});
  const r=await source('https://vpic.nhtsa.dot.gov/api/vehicles/GetCanadianVehicleSpecifications/?'+params,'Transport Canada via NHTSA vPIC', d => Array.isArray(d?.Results) && d.Results.every(x => Array.isArray(x.Specs)));
  return {...r,data:r.available?r.data.Results:null,data_source:liveSource(null,undefined,'vpic'),scope:'Canadian model variants; select the applicable configuration; not VIN-specific',units:'lengths cm, mass kg',coverage_note:'An empty result means no matching records, not zero dimensions.',...TC_LICENCE};
}

export async function ownerMpg(id) {
  if (!/^\d{1,6}$/.test(String(id))) throw new InputError('Invalid EPA vehicle ID');
  const numeric=v=>v!==null && v!==undefined && v!=='' && Number.isFinite(Number(v));
  const r=await source(`${EPA}/ympg/shared/ympgVehicle/${id}`,'FuelEconomy.gov Your MPG',d => d && String(d.vehicleId)===String(id) && numeric(d.recordCount) && Number.isInteger(Number(d.recordCount)) && Number(d.recordCount)>=0 && (Number(d.recordCount)===0 || ['avgMpg','minMpg','maxMpg'].every(k=>numeric(d[k]) && Number(d[k])>0)));
  const data=r.available?{vehicle_id:String(id),record_count:Number(r.data.recordCount),average_mpg:Number(r.data.recordCount)?Number(r.data.avgMpg):null,minimum_mpg:Number(r.data.recordCount)?Number(r.data.minMpg):null,maximum_mpg:Number(r.data.recordCount)?Number(r.data.maxMpg):null,city_percent:numeric(r.data.cityPercent)?Number(r.data.cityPercent):null,highway_percent:numeric(r.data.highwayPercent)?Number(r.data.highwayPercent):null}:null;
  return {...r,data,data_source:liveSource(null),scope:'Voluntary owner reports for this EPA configuration; not a representative sample or an exact-VIN measurement',method:'Harmonic mean of owner-submitted MPG. Record count is not necessarily a count of unique drivers.',reference_url:'https://www.fueleconomy.gov/feg/ws/'};
}
