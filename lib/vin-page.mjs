/**
 * Server-rendered head and summary for /{VIN} pages.
 *
 * The workspace is a client-side app, so without this every VIN URL returned
 * the same generic HTML. Crawlers and link previews now get the vehicle's own
 * title, description, canonical URL, structured data and a short summary. The
 * app removes the summary block when it starts and draws the full report.
 */
const esc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const titleCase = v => String(v || '').toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
const num = v => Number(v).toLocaleString('en-US');
/** "17-19 mpg combined across 3 EPA configurations (the VIN does not say which)". */
function fuelRange(f) {
  const c = f.mpg_range.combined, n = f.configuration_count || f.configurations?.length;
  return `${c.min === c.max ? c.min : `${c.min}-${c.max}`} ${f.mpg_range.unit} combined across ${n} EPA configurations (the VIN does not say which)`;
}

/** Plain facts from a report; every entry is omitted when the source has no value. */
export function vinFacts(report) {
  const v = report.vehicle || {}, e = report.engine || {}, t = report.transmission || {}, p = report.plant || {};
  const make = /^[A-Z]{2,4}$/.test(v.make || '') && (v.make || '').length <= 3 ? v.make : titleCase(v.make);
  const name = [v.year, make, v.model, v.trim].filter(Boolean).join(' ');
  const engine = [e.displacement_l && Number(e.displacement_l).toFixed(1) + ' L', e.cylinders && e.cylinders + '-cylinder', e.fuel_type && String(e.fuel_type).toLowerCase()].filter(Boolean).join(' ');
  const facts = [];
  const add = (label, value) => { if (value !== null && value !== undefined && value !== '') facts.push([label, String(value)]); };
  add('VIN', report.vin);
  add('Year, make and model', name);
  add('Body', v.body_class);
  add('Engine', engine + (e.hp ? `${engine ? ', ' : ''}${e.hp} hp` : ''));
  add('Transmission', [t.type, t.speeds && t.speeds + '-speed'].filter(Boolean).join(', '));
  add('Assembly plant', [titleCase(p.city), titleCase(p.state)].filter(Boolean).join(', '));
  const f = report.fuel_economy;
  const unit = f?.unit || (f?.is_ev ? 'MPGe' : 'mpg');
  if (f?.available && f.combined_mpg) add('EPA fuel economy', `${f.combined_mpg} ${unit} combined${f.city_mpg && f.highway_mpg ? ` (${f.city_mpg} city, ${f.highway_mpg} highway)` : ''}${f.match === 'closest' ? ', closest EPA configuration' : f.match === 'same_rating' ? `, the same for ${f.configuration_count === 2 ? 'both' : `all ${f.configuration_count}`} EPA configurations this VIN fits` : ''}`);
  else if (f?.match === 'multiple_configurations' && f.mpg_range?.combined) add('EPA fuel economy', fuelRange(f));
  // The page has no per-visitor state: the default assumption, said as such, with the manual figure (lib/transmission-choice.mjs).
  const alt = f?.transmission_choice && f.alternatives?.[0];
  if (alt && facts.length && facts.at(-1)[0] === 'EPA fuel economy') {
    const altText = alt.available && alt.combined_mpg ? `${alt.combined_mpg} ${alt.unit || unit} combined` : alt.mpg_range?.combined ? `${alt.mpg_range.combined.min === alt.mpg_range.combined.max ? alt.mpg_range.combined.min : `${alt.mpg_range.combined.min}-${alt.mpg_range.combined.max}`} ${alt.mpg_range.unit} combined` : null;
    facts.at(-1)[1] += `; assuming an automatic transmission (the VIN does not say)${altText ? `. With a manual: ${altText}` : ''}`;
  }
  const r = report.recalls;
  // `incomplete`: part of the lookup could not be checked (lib/reports.mjs): "at least", never a plain zero.
  const NOT_ALL = 'part of the lookup could not be checked';
  const partly = (b, noun) => b.count ? `At least ${num(b.count)}; ${NOT_ALL}` : `None found under the names checked; ${NOT_ALL}`;
  if (r?.count === null && !r?.candidates && r?.incomplete) add('Recall campaigns for this model year', `Unknown; ${NOT_ALL}`);
  else if (r?.available !== false && typeof r?.count === 'number' && r.incomplete) add('Recall campaigns for this model year', partly(r));
  else if (r?.available !== false && typeof r?.count === 'number') add('Recall campaigns for this model year', !zeroMayMislead(r) ? num(r.count)
    // Campaigns set aside (lib/campaign-text.mjs): filed under this name, but their text names only other versions.
    : r.set_aside?.count > 0 ? `None counted for this version; NHTSA files ${num(r.set_aside.count)} campaign${r.set_aside.count === 1 ? '' : 's'} under this name whose text names only other versions, listed in the full report and not counted${r.related_campaigns_found === true ? '; NHTSA also lists campaigns under related model names that may or may not apply' : ''}`
    : r.related_campaigns_found === true ? '0 under this exact model name; NHTSA lists campaigns under related model names that may or may not apply'
    : '0 under this exact model name; NHTSA has never filed a campaign under this name, so campaigns may be listed under another name');
  if (r?.count === null && r?.candidates) add('Recall campaigns for this model year', `Depends on the version, which the VIN does not give: ${r.candidates.map(k => `${k.nhtsa_model} ${num(k.count)}`).join(', ')}`);
  const c = report.complaints;
  if (c?.count === null && !c?.candidates && c?.incomplete) add('NHTSA complaints for this model year', `Unknown; ${NOT_ALL}`);
  else if (c?.available !== false && typeof c?.count === 'number' && c.incomplete) add('NHTSA complaints for this model year', partly(c));
  else if (c?.available !== false && typeof c?.count === 'number') add('NHTSA complaints for this model year', num(c.count));
  else if (c?.count === null && c?.candidates) add('NHTSA complaints for this model year', `Depends on the version, which the VIN does not give: ${c.candidates.map(k => `${k.nhtsa_model} ${num(k.count)}`).join(', ')}`);
  const s = report.safety_ratings;
  if (s?.rated && s.overall) add('NHTSA overall safety rating', `${s.overall} of 5 stars`);
  return { name, make, engine, facts };
}

/**
 * A bare zero is not stated when related names carry campaigns, NHTSA never uses this name, or part of the lookup
 * could not be checked (`incomplete`).
 */
function zeroMayMislead(r) {
  return r?.count === 0 && (r.incomplete === true || r.related_campaigns_found === true || r.related_models?.decoded_name_in_recall_data === false || r.set_aside?.count > 0);
}
const countPhrase = (b, noun) => `${b.incomplete ? 'at least ' : ''}${num(b.count)} ${noun}${b.count === 1 && !b.incomplete ? '' : 's'}`;
const sentence = t => t.charAt(0).toUpperCase() + t.slice(1);

const setTag = (html, pattern, replacement) => {
  if (!pattern.test(html)) throw new Error('vin page: template tag missing ' + pattern);
  return html.replace(pattern, () => replacement);
};

/** The generic page for a VIN that cannot be decoded: same app, kept out of search indexes. */
export function renderUnknownVinPage(html) {
  return setTag(html, /<link rel="canonical"[^>]*>/, '<meta name="robots" content="noindex">');
}

export function renderVinPage(html, report) {
  const vin = report.vin, url = `https://mcp.vin/${vin}`;
  const { name, make, engine, facts } = vinFacts(report);
  const v = report.vehicle, r = report.recalls, c = report.complaints, f = report.fuel_economy;
  const title = `${name} VIN ${vin}: specs, recalls and safety | mcp.vin`;
  const parts = [`${name}${v.body_class ? ' ' + String(v.body_class).toLowerCase() : ''}${engine ? ', ' + engine : ''}.`];
  const cOk = c?.available !== false && typeof c?.count === 'number' && !(c.incomplete && !c.count);
  if (r?.available !== false && typeof r?.count === 'number' && !zeroMayMislead(r)) parts.push(sentence(`${countPhrase(r, 'recall campaign')}${cOk ? ` and ${countPhrase(c, 'NHTSA complaint')}` : ''} for this model year.`));
  else if (cOk) parts.push(sentence(`${countPhrase(c, 'NHTSA complaint')} for this model year.`));
  if (f?.available && f.combined_mpg) parts.push(`${f.combined_mpg} ${f.unit || (f.is_ev ? 'MPGe' : 'mpg')} combined${f.transmission_choice ? ' (automatic assumed)' : ''}.`);
  else if (f?.match === 'multiple_configurations' && f.mpg_range?.combined) parts.push(`${fuelRange(f)}.`);
  parts.push('Free VIN report from NHTSA and EPA data.');
  const description = parts.join(' ');

  const car = {
    '@context': 'https://schema.org', '@type': 'Car', name, url,
    vehicleIdentificationNumber: vin,
    ...(make && { brand: { '@type': 'Brand', name: make } }),
    ...(v.model && { model: v.model }),
    ...(v.year && { vehicleModelDate: String(v.year) }),
    ...(v.body_class && { bodyType: v.body_class }),
    ...(v.doors && { numberOfDoors: v.doors }),
    ...(report.engine?.fuel_type && { fuelType: report.engine.fuel_type }),
    ...(report.transmission?.type && { vehicleTransmission: report.transmission.type }),
  };
  const summary = `<div id="ssr-summary" class="ssr-summary"><h2>${esc(name)}</h2><p>Vehicle report for VIN ${esc(vin)}, from public NHTSA and EPA data.</p><dl>${facts.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join('')}</dl><p>Recall campaigns and complaints are counted for the make, model and year. They do not show whether this vehicle is affected or repaired. JSON: <a href="/api/vin/${esc(vin)}">/api/vin/${esc(vin)}</a></p></div>`;

  html = setTag(html, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = setTag(html, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(description)}">`);
  html = setTag(html, /<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`);
  html = setTag(html, /<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(title)}">`);
  html = setTag(html, /<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(description)}">`);
  html = setTag(html, /<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`);
  html = setTag(html, /<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${esc(title)}">`);
  html = setTag(html, /<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${esc(description)}">`);
  html = setTag(html, /<\/head>/, `  <script type="application/ld+json">${JSON.stringify(car).replace(/</g, '\\u003c')}</script>\n</head>`);
  html = setTag(html, /<section id="report" class="workspace-panel">/, `<section id="report" class="workspace-panel">${summary}`);
  return html;
}
