/* ── VIN Decoder Frontend ── */
const apiFetch=(url,options={})=>fetch(url,{...options,cache:'no-store'});

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ── Elements ──
const hero = $('#hero');
const form = $('#vin-form');
const input = $('#vin-input');
const btn = $('#decode-btn');
const inputError = $('#input-error');
const results = $('#results');
// The server sends a plain summary on /{VIN} pages for crawlers; the app draws the full report instead.
$('#ssr-summary')?.remove?.();

// ── State ──
let currentReport = null;
let authToken = localStorage.getItem('vin-auth-token');
let currentUser = null;
let userPrefs = null;
let savedVinsList = [];
let decodeRevision = 0;

// ── VIN Validation (client-side quick check) ──
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;
const TRANSLITERATION = {A:1,B:2,C:3,D:4,E:5,F:6,G:7,H:8,J:1,K:2,L:3,M:4,N:5,P:7,R:9,S:2,T:3,U:4,V:5,W:6,X:7,Y:8,Z:9};
const WEIGHTS = [8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2];

function quickValidate(vin) {
  vin = vin.toUpperCase().trim();
  if (vin.length !== 17) return { valid: false, error: `VIN must be 17 characters (got ${vin.length})` };
  if (!VIN_RE.test(vin)) return { valid: false, error: 'VIN contains invalid characters (I, O, Q not allowed)' };

  // Checksum
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const ch = vin[i];
    const val = /\d/.test(ch) ? parseInt(ch) : TRANSLITERATION[ch];
    if (val === undefined) return { valid: false, error: `Invalid character: ${ch}` };
    sum += val * WEIGHTS[i];
  }
  const remainder = sum % 11;
  const expected = remainder === 10 ? 'X' : String(remainder);
  if (vin[8] !== expected) return { valid: false, error: `Checksum invalid (expected ${expected}, got ${vin[8]})` };

  return { valid: true };
}

// ── Form Submit ──
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const vin = input.value.trim().toUpperCase();
  const revision = ++decodeRevision;
  if (!e.detail?.preserveView) window.VinWorkspace?.navigate('report');
  currentReport = null;
  results.hidden = true;
  window.VinWorkspace?.clearReport();

  // Client-side validation
  const check = quickValidate(vin);
  if (!check.valid) {
    showInputError(check.error);
    input.classList.add('invalid');
    setBtnLoading(false);
    $('#decode-status').textContent = '';
    input.focus();
    return;
  }

  input.classList.remove('invalid');
  hideInputError();
  setBtnLoading(true);
  $('#decode-status').textContent = 'Retrieving vehicle and safety records…';

  try {
    const res = await apiFetch(`/api/vin/${encodeURIComponent(vin)}?complaints=all`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Server error' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    const report = await res.json();
    if (revision !== decodeRevision) return;
    if (!report.valid) {
      showInputError('Invalid VIN — validation failed');
      $('#decode-status').textContent = '';
      return;
    }

    if (!report.vehicle) {
      showInputError(report.error || 'Could not decode VIN');
      $('#decode-status').textContent = '';
      return;
    }
    currentReport = report;

    // Save to history
    saveToHistory(vin, report);

    // Render results
    renderResults(report);
    applyPreferences();
    updateSaveButton(vin);

    // Compact hero
    hero.classList.add('compact');
    results.hidden = false;
    $('#decode-status').textContent = readyMessage(report);
    followPending(report);
    if (!location.hash || location.hash === '#report') {
      history.replaceState(null, '', '/' + encodeURIComponent(vin) + location.search + '#report');
      results.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    }

  } catch (err) {
    if (revision === decodeRevision) { showInputError(err.message); $('#decode-status').textContent = ''; }
  } finally {
    if (revision === decodeRevision) setBtnLoading(false);
  }
});

// ── Example VIN link ──
$$('[data-vin]').forEach(el => {
  el.addEventListener('click', (e) => {
    e.preventDefault();
    input.value = el.dataset.vin;
    form.dispatchEvent(new Event('submit'));
  });
});

// ── Render Results ──
function renderResults(report) {
  report = window.OwnerDetails?.applyToReport(report) || report; // the owner's stated transmission (public/owner-details.js)
  renderHero(report);
  window.CarSheet?.render(report);
  renderOverview(report);
  renderEngine(report);
  renderDecodeChecks(report); // checks on the official decode (public/decode-checks.js)
  renderSafetyRatings(report);
  window.TestVehicle?.render(report); // FMVSS 135 brake test block (public/test-vehicle.js)
  renderFuel(report);
  renderRecalls(report);
  renderComplaints(report);
  renderSafetyEquipment(report);
  renderPlant(report);
  renderRaw(report);
  window.MoreSources?.render(report); // extra official sources (public/more-sources.js)
  if (typeof window !== 'undefined') window.VinWorkspace?.reportUpdated(report);
  window.ReportTabs?.reportUpdated(report); // tab bar over the report (public/report-tabs.js)
  window.Market?.render(report); // Price tab: local asking prices and cars for sale (public/market.js)
  window.TiresTab?.render(report); // Tires tab: size and pressures up top (public/tires-tab.js)
}

// ── Hero ──
function renderHero(r) {
  const v = r.vehicle;
  const title = [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ');
  $('#vehicle-title').textContent = title;
  $('#research-model-link').href = '#communications';

  // VIN segments
  const vin = r.vin;
  $('#vin-display').innerHTML = `
    <span class="vin-seg vin-wmi" title="WMI: ${esc(r.validation?.wmi?.manufacturer || 'Unknown')}">${vin.slice(0,3)}</span>
    <span class="vin-seg vin-vds" title="VDS: Vehicle attributes">${vin.slice(3,8)}</span>
    <span class="vin-seg vin-check" title="Check digit">${vin[8]}</span>
    <span class="vin-seg vin-year" title="Model year: ${v.year || '?'}">${vin[9]}</span>
    <span class="vin-seg vin-plant" title="Assembly plant">${vin[10]}</span>
    <span class="vin-seg vin-seq" title="Sequential number">${vin.slice(11)}</span>
  `;

  // Badges
  const badges = [];
  badges.push(`<span class="badge badge-green">Checksum Valid</span>`);
  if (v.body_class) badges.push(`<span class="badge badge-neutral">${esc(v.body_class)}</span>`);
  if (v.vehicle_type) badges.push(`<span class="badge badge-neutral">${esc(v.vehicle_type)}</span>`);

  const recallCount = r.recalls?.count || 0;
  // `incomplete`: a part of the count could not be checked (a general or related name, vPIC's model list): never a
  // plain zero or a green state, and a count is "at least".
  const recallsIncomplete = r.recalls?.incomplete === true;
  if (recallCount > 0) {
    badges.push(`<span class="badge badge-red">${recallCount}${recallsIncomplete ? '+' : ''} model-year recall campaign${recallCount > 1 || recallsIncomplete ? 's' : ''}</span>`);
  } else if (r.recalls?.count === null && r.recalls?.candidates) {
    // The VIN does not say which version it is: the count is unknown, not zero (lib/reports.mjs withCandidateRecalls).
    badges.push(`<span class="badge badge-neutral">Recall campaigns depend on the version</span>`);
  } else if (r.recalls?.available === false) {
    badges.push(`<span class="badge badge-neutral">Recall lookup unavailable</span>`);
  } else if (r.recalls?.count === null || recallsIncomplete) {
    badges.push(`<span class="badge badge-neutral">Recall campaigns not fully checked</span>`);
  } else if (r.recalls?.set_aside?.count) {
    // Zero counted, but campaigns filed under this name whose NHTSA text names other versions only: never green.
    badges.push(`<span class="badge badge-neutral">Campaigns for other versions only</span>`);
  } else if (r.recalls?.related_campaigns_found === true) {
    // Zero under the exact model name is not "no campaigns" when NHTSA files them under a related name.
    badges.push(`<span class="badge badge-neutral">Campaigns under related model names</span>`);
  } else if (r.recalls?.related_campaigns_found === null || r.recalls?.related_models?.decoded_name_in_recall_data === false) {
    badges.push(`<span class="badge badge-neutral">Campaigns may be under another model name</span>`);
  } else {
    badges.push(`<span class="badge badge-green">No model-year campaigns found</span>`);
  }

  if (r.safety_ratings?.rated) {
    const stars = r.safety_ratings.overall;
    if (stars) badges.push(`<span class="badge badge-neutral">${stars}/5 Stars</span>`);
  }

  $('#hero-badges').innerHTML = badges.join('');

  // Photos of NHTSA's test car (public/test-photos.js); no photo area when there are none
  window.TestPhotos?.render(r);
}

// ── Overview Card ──
function renderOverview(r) {
  const v = r.vehicle;
  const rows = [
    ['Year', v.year],
    ['Make', v.make],
    ['Model', v.model],
    ['Trim', v.trim],
    ['Body Class', v.body_class, 'body'],
    ['Doors', v.doors],
    ['Vehicle Type', v.vehicle_type],
  ];
  $('#overview-body').innerHTML = rows.map(([l, v, f]) => checkedRow(r, l, v, f)).join('');
}

// ── Engine Card ──
function renderEngine(r) {
  const e = r.engine || {};
  const t = r.transmission || {};
  // third item: the decode-check field (lib/decode-checks.mjs) whose corrected, doubtful or filled value is marked
  const rows = [
    ['Engine', e.type],
    ['Cylinders', e.cylinders, 'cylinders'],
    ['Displacement', e.displacement_l ? `${Number(e.displacement_l).toFixed(1)}L` : null, 'engine_size'],
    ['Horsepower', e.hp ? `${e.hp} HP` : null],
    ['Fuel Type', e.fuel_type, e.ev_type ? null : 'powertrain'],
    ['Fuel Injection', e.fuel_injection],
    ['Turbo', e.turbo],
    ['Transmission', t.type, 'transmission'],
    ['Speeds', t.speeds, 'speeds'],
    ['Drive Type', t.drive_type, 'drive'],
    ['EV Type', e.ev_type, e.ev_type ? 'powertrain' : null],
    ['Battery', e.battery_kwh ? `${e.battery_kwh} kWh` : null],
  ];
  $('#engine-body').innerHTML = rows.map(([l, v, f]) => checkedRow(r, l, v, f)).join('');
}

/** A data row whose value the decode checks corrected, doubted or filled: marked, the official value kept visible. */
function checkedRow(r, label, value, field) {
  const dc = window.DecodeChecks, c = field && dc ? dc.check(r, field) : null;
  if (!c || !['corrected', 'doubtful', 'filled'].includes(c.status)) return dataRow(label, value);
  return `<div class="data-row"><span class="data-label">${esc(label)}</span><span class="data-value">${dc.valueHtml(r, field, value)}</span></div>`;
}

// ── Decode checks card ──
function renderDecodeChecks(r) {
  const body = $('#decode-checks-body');
  if (body) body.innerHTML = window.DecodeChecks ? window.DecodeChecks.cardHtml(r) : '';
}

// ── Safety Ratings Card ──
function renderSafetyRatings(r) {
  const s = r.safety_ratings;
  if (s && !s.rated && s.candidates?.length) {
    // The VIN does not say which rated version this is: each one's overall rating, never "not rated".
    $('#safety-ratings-body').innerHTML = `<p class="empty-state">${esc(s.name_resolution?.note || 'The VIN does not say which rated version this is.')}</p>`
      + s.candidates.map(c => `<div class="recall-item"><div class="recall-component">If it is ${esc(c.nhtsa_model)}: ${c.overall ? `${esc(c.overall)} of 5 stars overall` : 'rated, no overall score'}</div></div>`).join('');
    return;
  }
  if (!s || !s.rated) {
    $('#safety-ratings-body').innerHTML = '<div class="empty-state">No safety ratings available for this vehicle</div>';
    return;
  }

  const overall = `
    <div class="overall-rating">
      <div class="stars stars-lg">${starsHTML(s.overall)}</div>
      <div class="overall-label">Overall Safety Rating</div>
    </div>
  `;

  const ratings = [
    ['Frontal (Driver)', s.frontal_driver],
    ['Frontal (Passenger)', s.frontal_passenger],
    ['Side (Driver)', s.side_driver],
    ['Side (Passenger)', s.side_passenger],
    ['Rollover', s.rollover],
    ['Side Pole', s.side_pole],
  ];

  const ratingRows = ratings
    .filter(([, v]) => v != null)
    .map(([label, val]) => `
      <div class="rating-row">
        <span class="rating-label">${label}</span>
        <div class="stars">${starsHTML(val)}</div>
      </div>
    `).join('');

  // Which rated version is shown, when the VIN does not pin one or none fits (lib/reports.mjs chooseRatingVariant).
  const vm = s.variant_match?.note ? `<p class="empty-state name-note">${esc(s.variant_match.note)}</p>` : '';
  $('#safety-ratings-body').innerHTML = overall + ratingRows + nameNoteHTML(s) + vm;
}

// ── Fuel Economy Card ──
// The transmission assumption or the owner's choice, and the switch, lead the card (public/owner-details.js).
function renderFuel(r) {
  const tc = r.fuel_economy?.transmission_choice; // its label leads the card, so the summary below does not repeat it
  renderFuelBody(tc && r.fuel_economy.summary ? {...r, fuel_economy: {...r.fuel_economy, summary: String(r.fuel_economy.summary).replace(tc.label + ': ', '')}} : r);
  const control = window.OwnerDetails?.controlHtml(r.fuel_economy, r.vin);
  if (control) $('#fuel-body').insertAdjacentHTML('afterbegin', control);
}
function rerenderOwnerView(focusChoice) {
  if (!currentReport) return;
  const view = window.OwnerDetails?.applyToReport(currentReport) || currentReport;
  renderFuel(view); window.CarSheet?.update ? CarSheet.update(view) : window.CarSheet?.render(view); window.VinWorkspace?.reportUpdated(view);
  if (focusChoice) $('#fuel-body [data-owner-transmission]')?.focus();
}
$('#fuel-body').addEventListener('click', async e => {
  const b = e.target.closest('[data-owner-transmission],[data-owner-save]');
  if (!b || !currentReport || !window.OwnerDetails) return;
  if (b.hasAttribute('data-owner-save')) { editVehicleLabel(currentReport.vin); return; }
  const token = authToken, t = b.dataset.ownerTransmission; b.disabled = true;
  try {
    const kept = await OwnerDetails.set(currentReport.vin, {transmission: t}, {request: accountRequest});
    if (token !== authToken) return;
    rerenderOwnerView(true);
    toast(`${t === 'manual' ? 'Manual' : 'Automatic'} transmission ${kept === 'account' ? 'saved with this vehicle' : kept === 'session' ? 'kept for this visit' : 'saved in this browser'}`);
  } catch (err) { b.disabled = false; toast('Your choice could not be saved. ' + err.message, 'error'); }
});
function renderFuelBody(r) {
  const f = r.fuel_economy;
  if (!f || !f.available) {
    // Several EPA configurations fit: their range and each one (public/more-sources.js).
    const several = window.MoreSources?.fuelSeveralHtml?.(f);
    if (several) { $('#fuel-body').innerHTML = several; return; }
    const message = f?.reason === 'ambiguous_variant' ? 'Multiple EPA variants match. Fuel economy cannot be assigned confidently to this VIN.'
      : f?.reason === 'no_matching_variant' ? 'No EPA variant matches the decoded engine and transmission.'
      : f?.reason === 'upstream_error' ? 'EPA lookup is temporarily unavailable. Please try again.'
      : f?.reason === 'heavy_duty_not_rated' ? 'EPA fuel economy ratings do not cover heavy-duty pickups and vans (gross vehicle weight rating over 8,500 lb).' : 'No fuel economy data available';
    const checked = f?.match_basis?.length && f.reason !== 'heavy_duty_not_rated' ? `<p class="small source-note">Checked: ${esc(f.match_basis.join('; '))}.</p>` : '';
    $('#fuel-body').innerHTML = `<div class="empty-state">${message}</div>${checked}`;
    return;
  }

  const mpgRow = (f.city_mpg || f.highway_mpg || f.combined_mpg) ? `
    <div class="mpg-row">
      ${f.city_mpg ? `<div class="mpg-item"><div class="mpg-value">${f.city_mpg}</div><div class="mpg-label">City MPG</div></div>` : ''}
      ${f.highway_mpg ? `<div class="mpg-item"><div class="mpg-value">${f.highway_mpg}</div><div class="mpg-label">Highway MPG</div></div>` : ''}
      ${f.combined_mpg ? `<div class="mpg-item"><div class="mpg-value">${f.combined_mpg}</div><div class="mpg-label">Combined MPG</div></div>` : ''}
    </div>
  ` : '';

  const details = [
    ['Fuel Type', f.fuel_type],
    ['Annual Fuel Cost', f.annual_fuel_cost ? `$${f.annual_fuel_cost}` : null],
    ['CO2 (g/mile)', f.co2_grams_per_mile == null ? null : Math.round(f.co2_grams_per_mile)], // the vehicle table carries EPA's unrounded figure (403.9545...)
    ['CO2 (tailpipe)', f.co2_tailpipe],
    ['Fuel Grade', f.fuel_grade],
    ['EV Range', f.ev_range ? `${f.ev_range} mi` : null],
    ['Total range (gas + electric)', f.total_range ? `${f.total_range} mi` : null],
    ['Charge Time (240V)', f.ev_charge_time_240v ? `${f.ev_charge_time_240v} hr` : null],
    ['EPA Variant', f.matched_variant],
    ['kWh/100mi', f.kwh_per_100mi],
  ];

  $('#fuel-body').innerHTML = mpgRow + details.map(([l, v]) => dataRow(l, v)).join('') + (window.MoreSources?.fuelMatchNote?.(f) || '');
}


// ── Recalls Card ──
// NHTSA's campaigns for the model year, then where to check this VIN's repairs: mcp.vin does not check them itself
// (it never asks a manufacturer about a VIN), so the card links to the maker's own recall page and to NHTSA's
// (recall_status, lib/recall-links.mjs).
function renderRecalls(r) {
  // The block goes after the campaigns filed under this model name and before "Related model names": the clean view
  // (report-clean.js) folds everything after that heading under "Show", and these links must stay in view.
  renderCampaigns(r, `<div class="recall-item recall-check" id="recall-status-block">${recallStatusHtml(r)}</div>`);
  $('#recalls-body').innerHTML = `<h3>Model-year recall campaigns</h3>` + $('#recalls-body').innerHTML;
}
// NHTSA's recall page with the VIN in its address (lib/recall-links.mjs; whether the page reads it is not confirmed).
function nhtsaRecallUrl(vin) {
  return 'https://www.nhtsa.gov/recalls' + (/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin || '') ? '?vin=' + String(vin).toUpperCase() : '');
}
// "Ford's", "Lexus'" (a name ending in s takes the apostrophe alone).
const possessive = name => /s$/i.test(name) ? `${name}’` : `${name}’s`;
function recallStatusHtml(r) {
  const s = r.recall_status || {};
  const vin = String(r.vin || '');
  const https = u => typeof u === 'string' && /^https:\/\//.test(u);
  const nhtsa = https(s.nhtsa_lookup_url) ? s.nhtsa_lookup_url : nhtsaRecallUrl(vin);
  const maker = s.maker && https(s.manufacturer_lookup_url)
    ? `<a class="button-link recall-check-btn" href="${esc(s.manufacturer_lookup_url)}" target="_blank" rel="noopener">Check this VIN on ${esc(possessive(s.maker))} recall page</a>` : '';
  const paste = maker && !s.vin_prefilled
    ? `<div class="small recall-paste rc-screen">${esc(possessive(s.maker))} page does not take the VIN from a link: enter <code>${esc(vin)}</code> there. <button type="button" class="recall-copy" data-copy="${esc(vin)}">Copy VIN</button></div>` : '';
  return `<h3>This VIN’s recall repairs</h3>`
    + `<p class="recall-check-lead">mcp.vin shows the model year’s campaigns above. Only the maker or NHTSA can say whether this exact car’s repairs are done.</p>`
    + `<div class="recall-check-actions rc-screen">${maker}<a class="button-link recall-check-btn${maker ? ' secondary' : ''}" href="${esc(nhtsa)}" target="_blank" rel="noopener">Check on NHTSA</a></div>${paste}`
    + `<div class="rc-print recall-check-print">Not checked by mcp.vin. Check this VIN at ${maker ? esc(shortUrl(s.manufacturer_page_url || s.manufacturer_lookup_url)) + ' or ' : ''}nhtsa.gov/recalls.</div>`;
}
// A link as printed: host and path, no scheme, "www." or query ("ford.com/support/recalls").
function shortUrl(url) {
  return /^https?:\/\//.test(url || '') ? String(url).replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '') : '';
}
// The "Copy VIN" button next to a maker page that does not take the VIN from a link.
document.addEventListener('click', e => {
  const b = e.target.closest?.('.recall-copy');
  if (!b) return;
  const done = ok => { b.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { b.textContent = 'Copy VIN'; }, 2000); };
  try { navigator.clipboard.writeText(b.dataset.copy).then(() => done(true), () => done(false)); } catch { done(false); }
});

// ── Parts that arrive after the report ──
// The server does not hold a report back for NHTSA's complaint list (complaints.pending, lib/reports.mjs). The page
// asks for it again and fills it in place.
function readyMessage(report) {
  if (report.complaints?.pending) return 'Report ready. NHTSA’s complaint list is still loading; it fills in by itself.';
  return 'Report ready.';
}
function followPending(report) {
  if (report.complaints?.pending) followComplaints(report);
}
// Fetch `url` as JSON until `done(data)` accepts it, at most twice (3 s apart), while `live()` holds; null if not.
async function fetchFollowUp(url, done, live) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 3000));
    if (!live()) return null;
    try {
      const res = await apiFetch(url);
      const data = res.ok ? await res.json() : null;
      if (done(data)) return data;
    } catch { /* tried again once, then shown as not loaded */ }
  }
  return null;
}

// NHTSA's complaint list: /api/vin/{vin}/complaints joins the request the report started (cached once it arrives).
let complaintsFollow = 0;
async function followComplaints(report) {
  const token = ++complaintsFollow, vin = report.vin;
  const live = () => token === complaintsFollow && currentReport?.vin === vin && currentReport.complaints?.pending === true;
  let next = await fetchFollowUp(`/api/vin/${encodeURIComponent(vin)}/complaints`, data => data && typeof data.available === 'boolean' && !data.pending, live);
  if (!live()) return;
  if (!next) next = {...currentReport.complaints, pending: false, available: false, reason: 'lookup_not_loaded',
    note: 'NHTSA’s complaint list could not be loaded here. The count is unknown; reload the report.'};
  currentReport = {...currentReport, complaints: next};
  const view = window.OwnerDetails?.applyToReport(currentReport) || currentReport;
  const around = window.KeepState ? KeepState.around : (roots, fn) => fn();
  around([$('#complaints-body')], () => {
    renderComplaints(view);
    window.CarSheet?.update ? CarSheet.update(view) : window.CarSheet?.render(view);
    window.VinWorkspace?.reportUpdated(view);
    // inside the redraw: a shorter status line moves the page too
    $('#decode-status').textContent = next.available ? 'NHTSA’s owner complaints have loaded.' : 'NHTSA’s owner complaints could not be loaded; see the complaints section.';
  }, [$('#sheet-body'), $('#sheet-foot')]);
}

// `check`: the recall check block, placed after this model name's campaigns and before related model names.
function renderCampaigns(r, check = '') {
  const rec = r.recalls;
  const count = rec?.count || 0;
  const badge = $('#recall-count');

  if (rec?.available === false) {
    badge.textContent = '?';
    badge.className = 'count-badge';
    $('#recalls-body').innerHTML = '<div class="empty-state">Recall lookup is temporarily unavailable. Please try again.</div>' + check;
    return;
  }
  const related = setAsideHTML(rec) + relatedCampaignsHTML(rec);
  const nameNote = splitNoteHTML(rec) + nameNoteHTML(rec) + incompleteNoteHTML(rec);
  if (rec?.count === null && !rec?.candidates) {
    // Unknown (a possible name could not be checked): never zero.
    badge.textContent = '?';
    badge.className = 'count-badge';
    $('#recalls-body').innerHTML = `<p class="empty-state">${esc(rec.count_note || 'The campaign count is unknown.')}</p>` + check + related;
    return;
  }
  if (rec?.count === null && rec?.candidates) {
    badge.textContent = '?';
    badge.className = 'count-badge';
    $('#recalls-body').innerHTML = `<p class="empty-state">${esc(rec.name_resolution?.note || 'The VIN does not say which version this is.')} The count depends on which one it is.</p>`
      + rec.candidates.map(cand => `<div class="recall-item"><div class="recall-component">If it is ${esc(cand.nhtsa_model)}: ${esc(cand.count)} campaign${cand.count === 1 ? '' : 's'}</div>${(cand.recalls || []).map(recall => `<div class="recall-details"><div><span class="recall-detail-label">${esc(recall.component || 'Unknown Component')}</span></div>${recall.campaign_number ? `<div><span class="recall-detail-label">Campaign:</span> ${esc(recall.campaign_number)}</div>` : ''}</div>`).join('')}</div>`).join('')
      + check + related;
    return;
  }
  if (count === 0) {
    const nameUnused = rec?.related_models?.decoded_name_in_recall_data === false;
    const incomplete = rec?.incomplete === true;
    // Not checked in full: '?' and no green. Green only when related model names were checked, carry nothing more,
    // and NHTSA uses this model name.
    badge.textContent = incomplete ? '?' : '0';
    badge.className = incomplete || rec?.related_campaigns_found === true || rec?.related_campaigns_found === null || nameUnused || rec?.set_aside?.count ? 'count-badge' : 'count-badge count-green';
    $('#recalls-body').innerHTML = (incomplete
      ? '<div class="empty-state">No campaigns were found under the names that could be checked; part of the lookup could not be checked, so the count may be incomplete. Check your VIN at NHTSA for unrepaired recalls.</div>'
      // Set aside (lib/campaign-text.mjs): filed under this name, but NHTSA's text names only other versions.
      : rec?.set_aside?.count
      ? `<div class="empty-state">None counted for this version. NHTSA files ${esc(rec.set_aside.count)} campaign${rec.set_aside.count === 1 ? '' : 's'} for this make, model and year under this name whose text names only other versions; ${rec.set_aside.count === 1 ? 'it is' : 'they are'} listed below and not counted.${rec?.related_campaigns_found === true ? ' NHTSA also lists campaigns under related model names below.' : ''} Check your VIN at NHTSA for unrepaired recalls.</div>`
      : rec?.related_campaigns_found === true
      ? '<div class="empty-state">No campaigns are filed under this exact make, model and year. NHTSA lists campaigns under related model names below. Check your VIN at NHTSA for unrepaired recalls.</div>'
      : nameUnused ? '<div class="empty-state">No campaigns are filed under this exact make, model and year. NHTSA has never filed a recall under this model name, so campaigns for this vehicle may be listed under another name. Check your VIN at NHTSA for unrepaired recalls.</div>'
      : '<div class="empty-state">No campaigns found for this make, model and year. Check your VIN at NHTSA for unrepaired recalls.</div>') + nameNote + check + related;
    return;
  }

  badge.textContent = rec?.incomplete ? `${count}+` : count;
  badge.className = 'count-badge count-red';

  const MAX_SHOW = 5;
  const items = rec.recalls.slice(0, MAX_SHOW).map(recall => `
    <div class="recall-item">
      <div class="recall-component">${esc(recall.component || 'Unknown Component')}</div>
      <div class="recall-summary">${esc(recall.summary || '')}</div>
      <div class="recall-details">
        ${recall.consequence ? `<div><span class="recall-detail-label">Consequence:</span> ${esc(recall.consequence)}</div>` : ''}
        ${recall.remedy ? `<div><span class="recall-detail-label">Remedy:</span> ${esc(recall.remedy)}</div>` : ''}
        ${recall.campaign_number ? `<div><span class="recall-detail-label">Campaign:</span> ${esc(recall.campaign_number)}</div>` : ''}
        ${recall.report_received_date || recall.report_date ? `<div><span class="recall-detail-label">Reported to NHTSA:</span> ${esc(recall.report_received_date || recall.report_date)}</div>` : ''}
        ${window.MoreSources?.builtHtml(recall) || ''}
        ${recall.park_it ? `<div><span class="recall-detail-label">NHTSA advisory:</span> Park it: do not drive until repaired</div>` : ''}
        ${recall.park_outside ? `<div><span class="recall-detail-label">NHTSA advisory:</span> Park outside and away from structures</div>` : ''}
      </div>
    </div>
  `).join('');

  const showMore = count > MAX_SHOW
    ? `<button class="show-more-btn" onclick="toggleRecalls(this)">Show ${count - MAX_SHOW} more</button>
       <div class="recall-overflow" hidden>${rec.recalls.slice(MAX_SHOW).map(recall => `
         <div class="recall-item">
           <div class="recall-component">${esc(recall.component || 'Unknown Component')}</div>
           <div class="recall-summary">${esc(recall.summary || '')}</div>
           ${window.MoreSources?.builtHtml(recall) || ''}
         </div>`).join('')}</div>`
    : '';

  $('#recalls-body').innerHTML = '<p class="empty-state">Campaigns for this make, model and year; your VIN may not be affected.</p>' + nameNote + items + showMore + check + related;
}

// The count's split when the general name adds to it, values first: "6 under SILVERADO 1500 · 14 under SILVERADO (all versions)".
function splitNoteHTML(block) {
  const s = block?.count_by_name?.specific, g = block?.count_by_name?.general;
  if (!s || !g) return '';
  if (g.count === null) return `<p class="empty-state name-note">${esc(s.count)} under ${esc(s.names.join(', '))} · ${esc(g.names.join(', '))} (all versions) not checked</p>`;
  // Campaigns under a long version's plain name whose NHTSA text names this version (lib/reports.mjs withCampaignText).
  const t = block.count_by_name.text;
  const text = t?.count ? `${esc(t.count)} under ${esc(t.names.join(', '))} (its text names this version)` : '';
  if (!g.count && !text) return '';
  return `<p class="empty-state name-note">${[s.count ? `${esc(s.count)} under ${esc(s.names.join(', '))}` : '', g.count ? `${esc(g.count)} under ${esc(g.names.join(', '))} (all versions)` : '', text].filter(Boolean).join(' · ')}</p>`;
}

// Campaigns filed under this vehicle's name whose NHTSA text names only other versions (lib/reports.mjs
// withCampaignText): listed with the reason, never counted.
function setAsideHTML(rec) {
  const a = rec?.set_aside;
  if (!a?.count) return '';
  return `<h3>Not counted · ${esc(a.count)} campaign${a.count === 1 ? '' : 's'} for other versions</h3>
    <p class="empty-state">Filed under a name NHTSA uses for several versions, but NHTSA's own campaign text names only other versions (another body or weight series), so they are not counted above. Check your VIN with the manufacturer or NHTSA.</p>
    ${a.recalls.map(recall => `<div class="recall-item"><div class="recall-component">${esc(recall.text_check?.reason || '')}</div>
      <div class="recall-details">
        <div><span class="recall-detail-label">${esc(recall.component || 'Unknown Component')}</span></div>
        <div class="recall-summary">${esc(recall.summary || '')}</div>
        ${recall.campaign_number ? `<div><span class="recall-detail-label">Campaign:</span> ${esc(recall.campaign_number)} (filed as ${esc(recall.nhtsa_model || '')})</div>` : ''}
      </div></div>`).join('')}`;
}

// One line when a source files this vehicle under another name than vPIC's (lib/model-names.mjs): "Filed as SILVERADO 1500 ...",
// when it files it only under the model's general name, or when vPIC's model list could not be read (`unchecked`).
function nameNoteHTML(block) {
  const n = block?.name_resolution;
  return n && n.note && (n.match === 'exact' || n.match === 'general_only' || n.unchecked?.length) ? `<p class="empty-state name-note">${esc(n.note)}</p>` : '';
}

// One line when part of a count could not be checked (lib/reports.mjs `incomplete`) and no other line says so.
function incompleteNoteHTML(block) {
  if (block?.incomplete !== true) return '';
  const said = block.count_by_name?.general?.count === null || block.name_resolution?.unchecked?.length || block.related_campaigns_found === null;
  return said ? '' : '<p class="empty-state name-note">Part of this lookup could not be checked, so the count may be incomplete.</p>';
}

// Campaigns NHTSA files under other model names (CR-V HYBRID for a CR-V, F150 for F-150).
// Shown apart from the exact list and never added to its count.
const RELATED_MATCH_TEXT = { plain_name: 'plain model name, shared with other versions', longer_name: 'longer model name', spelling: 'different spelling', parenthetical: 'name without the bracketed part', family_name: 'model within the family', make_name: 'name with or without the make', shorter_name: 'shorter model name', trailing_name: 'last part of the model name' };
function relatedCampaignsHTML(rec) {
  const rel = rec?.related_models;
  if (rec?.related_campaigns_found === null) return '<p class="empty-state">Related NHTSA model names could not be checked, so campaigns filed under another model name may be missing.</p>';
  const flatOnly = rel?.available && rel.flat_file_only?.count ? rel.flat_file_only : null;
  if (!rel?.available || (!rel.count && !flatOnly)) return '';
  const groups = rel.models.map(m => `
    <div class="recall-item">
      <div class="recall-component">NHTSA model name: ${esc(m.nhtsa_model)}${RELATED_MATCH_TEXT[m.match] ? ` (${esc(RELATED_MATCH_TEXT[m.match])})` : ''}</div>
      ${m.recalls.map(recall => `<div class="recall-details">
        <div><span class="recall-detail-label">${esc(recall.component || 'Unknown Component')}</span></div>
        <div class="recall-summary">${esc(recall.summary || '')}</div>
        ${recall.campaign_number ? `<div><span class="recall-detail-label">Campaign:</span> ${esc(recall.campaign_number)}</div>` : ''}
        ${recall.report_received_date || recall.report_date ? `<div><span class="recall-detail-label">Reported to NHTSA:</span> ${esc(recall.report_received_date || recall.report_date)}</div>` : ''}
        ${window.MoreSources?.builtHtml(recall) || ''}
      </div>`).join('')}
    </div>`).join('');
  const flatList = flatOnly ? `<div class="recall-item"><div class="recall-component">Listed in NHTSA's recall file but not returned by NHTSA's live lookup · ${esc(flatOnly.count)}</div><div class="recall-details">${flatOnly.campaigns.map(c => `<div><span class="recall-detail-label">Campaign:</span> ${esc(c.campaign_number)} (filed as ${esc(c.nhtsa_model)})</div>${window.MoreSources?.builtHtml(c) || ''}`).join('')}</div></div>` : '';
  const total = (rel.count || 0) + (flatOnly?.count || 0);
  const unchecked = rel.unchecked_labels?.length ? `<p class="empty-state">${esc(rel.unchecked_labels.length)} more related model name${rel.unchecked_labels.length === 1 ? ' was' : 's were'} not checked.</p>` : '';
  return `<h3>Related model names · ${esc(total)} campaign${total === 1 ? '' : 's'}</h3>
    <p class="empty-state">These may or may not apply to this vehicle. NHTSA files them for the same make and year under another model name, such as another version, a hybrid or a body-style name. They are not counted above. Check your VIN with the manufacturer or NHTSA.</p>${groups}${flatList}${unchecked}`;
}

window.toggleRecalls = function(btn) {
  const overflow = btn.nextElementSibling;
  overflow.hidden = !overflow.hidden;
  if (!btn.dataset.moreLabel) btn.dataset.moreLabel = btn.textContent;
  btn.textContent = overflow.hidden ? btn.dataset.moreLabel : 'Show less';
};

// ── Complaints Card ──
function renderComplaints(r) {
  const c = r.complaints;
  const count = c?.count || 0;
  const badge = $('#complaint-count');

  if (c?.pending) {
    // Still arriving (followComplaints fills it in): unknown, never zero; on paper it was not loaded.
    badge.textContent = '…';
    badge.className = 'count-badge';
    $('#complaints-body').innerHTML = '<div class="empty-state"><p class="recall-pending pending-screen"><span class="pending-dot" aria-hidden="true"></span>Loading NHTSA’s owner complaints… The list for a common model is large and can take 15 seconds or more; this card fills in by itself.</p><p class="pending-print">Not loaded: NHTSA’s complaint list had not arrived when this page was printed.</p></div>';
    return;
  }
  if (c?.available === false) {
    badge.textContent = '?';
    badge.className = 'count-badge';
    $('#complaints-body').innerHTML = c.reason === 'lookup_not_loaded'
      ? '<div class="empty-state">NHTSA’s complaint list could not be loaded here. The count is unknown; reload the report.</div>'
      : '<div class="empty-state">Complaint lookup is temporarily unavailable. Please try again.</div>';
    return;
  }
  // Complaints under the plain name of an electric version's nameplate (EQUINOX for an EQUINOX EV): not counted.
  const plain = c?.related_models?.available && c.related_models.count > 0
    ? `<p class="empty-state name-note">Not counted: ${c.related_models.models.map(m => `${esc(m.count)} under ${esc(m.nhtsa_model)}`).join(', ')} (other versions; may or may not apply)</p>` : '';
  const nameNote = splitNoteHTML(c) + nameNoteHTML(c) + plain + incompleteNoteHTML(c);
  if (c?.count === null && !c?.candidates) {
    // Unknown (a possible name could not be checked): never zero.
    badge.textContent = '?';
    badge.className = 'count-badge';
    $('#complaints-body').innerHTML = `<p class="empty-state">${esc(c.count_note || 'The complaint count is unknown.')}</p>`;
    return;
  }
  if (c?.count === null && c?.candidates) {
    // The VIN does not say which version it is: each name's count, never zero.
    badge.textContent = '?';
    badge.className = 'count-badge';
    $('#complaints-body').innerHTML = `<p class="empty-state">${esc(c.name_resolution?.note || 'The VIN does not say which version this is.')}</p>`
      + c.candidates.map(x => `<div class="complaint-item"><div class="complaint-component">If it is ${esc(x.nhtsa_model)}: ${esc(x.count)} complaint${x.count === 1 ? '' : 's'}</div></div>`).join('');
    return;
  }
  if (count === 0) {
    // Not checked in full: '?' and no green.
    const incomplete = c?.incomplete === true;
    badge.textContent = incomplete ? '?' : '0';
    badge.className = incomplete ? 'count-badge' : 'count-badge count-green';
    $('#complaints-body').innerHTML = (incomplete ? '<div class="empty-state">No complaints were found under the names that could be checked; the count may be incomplete.</div>' : '<div class="empty-state">No complaints found</div>') + nameNote;
    return;
  }

  badge.textContent = c?.incomplete ? `${count}+` : count;
  badge.className = count > 10 ? 'count-badge count-red' : 'count-badge count-orange';

  const summary = c.summary || {};
  const stats = `
    <div class="complaint-stats">
      <div class="complaint-stat">
        <div class="complaint-stat-value">${count}</div>
        <div class="complaint-stat-label">Total</div>
      </div>
      <div class="complaint-stat">
        <div class="complaint-stat-value" style="color:var(--red)">${summary.crashes || 0}</div>
        <div class="complaint-stat-label">Crashes</div>
      </div>
      <div class="complaint-stat">
        <div class="complaint-stat-value" style="color:var(--orange)">${summary.fires || 0}</div>
        <div class="complaint-stat-label">Fires</div>
      </div>
      <div class="complaint-stat">
        <div class="complaint-stat-value" style="color:var(--yellow)">${summary.injuries || 0}</div>
        <div class="complaint-stat-label">Injuries</div>
      </div>
      <div class="complaint-stat">
        <div class="complaint-stat-value" style="color:var(--red)">${summary.deaths || 0}</div>
        <div class="complaint-stat-label">Deaths</div>
      </div>
    </div>
  `;

  const MAX_SHOW = 5;
  const items = c.complaints.slice(0, MAX_SHOW).map(comp => `
    <div class="complaint-item">
      <div class="complaint-component">${esc(comp.component || 'Unknown')}
        ${comp.crash ? '<span class="badge badge-red" style="font-size:.7rem">Crash</span>' : ''}
        ${comp.fire ? '<span class="badge badge-orange" style="font-size:.7rem">Fire</span>' : ''}
      </div>
      <div class="complaint-summary">${esc(truncate(comp.summary || '', 300))}</div>
      <div class="complaint-meta">
        ${comp.date_of_incident ? `<span>Incident: ${esc(comp.date_of_incident)}</span>` : ''}
        ${comp.date_complaint_filed ? `<span>Filed: ${esc(comp.date_complaint_filed)}</span>` : ''}
      </div>
    </div>
  `).join('');

  const showMore = count > MAX_SHOW
    ? `<button class="show-more-btn" onclick="toggleComplaints(this)">Show ${count - MAX_SHOW} more</button>
       <div class="complaint-overflow" hidden>${c.complaints.slice(MAX_SHOW).map(comp => `
         <div class="complaint-item">
           <div class="complaint-component">${esc(comp.component || 'Unknown')}</div>
           <div class="complaint-summary">${esc(truncate(comp.summary || '', 200))}</div>
         </div>`).join('')}</div>`
    : '';

  $('#complaints-body').innerHTML = stats + nameNote + items + showMore;
}

window.toggleComplaints = function(btn) {
  const overflow = btn.nextElementSibling;
  overflow.hidden = !overflow.hidden;
  if (!btn.dataset.moreLabel) btn.dataset.moreLabel = btn.textContent;
  btn.textContent = overflow.hidden ? btn.dataset.moreLabel : 'Show less';
};

// ── Safety Equipment Card ──
function renderSafetyEquipment(r) {
  const s = r.safety_equipment;
  if (!s) {
    $('#safety-equip-body').innerHTML = '<div class="empty-state">No safety equipment data</div>';
    return;
  }

  const items = [
    ['Frontal Air Bags', s.airbags_front],
    ['Side Air Bags', s.airbags_side],
    ['Curtain Air Bags', s.airbags_curtain],
    ['Knee Air Bags', s.airbags_knee],
    ['ABS', s.abs],
    ['ESC', s.esc],
    ['Traction Control', s.traction_control],
    ['TPMS', s.tpms],
    ['Forward Collision Warning', s.forward_collision_warning],
    ['Lane Departure Warning', s.lane_departure_warning],
    ['Lane Keeping', s.lane_keeping],
    ['Adaptive Cruise Control', s.adaptive_cruise],
    ['Backup Camera', s.backup_camera],
    ['Parking Assist', s.parking_assist],
    ['Blind Spot Monitor', s.blind_spot],
    ['Auto Emergency Braking', s.auto_emergency_braking],
    ['Pedestrian Detection', s.pedestrian_detection],
    ['Daytime Running Lights', s.daytime_running_lights],
    ['Pretensioner', s.pretensioner],
    ['Seat Belts', s.seat_belt_type],
  ];

  const html = items.map(([label, value]) => {
    const has = value && value !== 'Not Applicable';
    return `
      <div class="equip-item ${has ? 'equip-yes' : 'equip-no'}">
        <span class="equip-icon">${has ? '\u2713' : '\u2013'}</span>
        <span>${esc(label)}${has && typeof value === 'string' && value !== 'Standard' && value !== 'Yes' ? `: ${esc(value)}` : ''}</span>
      </div>
    `;
  }).join('');

  $('#safety-equip-body').innerHTML = `<div class="equip-grid">${html}</div>`;
}

// ── Plant / Manufacturing Card ──
function renderPlant(r) {
  const p = r.plant || {};
  const v = r.validation || {};
  const rows = [
    ['Manufacturer', v.wmi?.manufacturer],
    ['Country of Origin', v.wmi?.country],
    ['Region', v.wmi?.region],
    ['Plant City', p.city],
    ['Plant State', p.state],
    ['Plant Country', p.country],
    ['Plant Company', p.company],
  ];
  $('#plant-body').innerHTML = rows.map(([l, v]) => dataRow(l, v)).join('');
}

// ── Raw Data Card ──
function renderRaw(r) {
  const raw = r.raw_nhtsa;
  if (!raw) {
    $('#raw-body').innerHTML = '<div class="empty-state">No raw data available</div>';
    return;
  }

  // raw_nhtsa is NHTSA's official decode; a value an mcp.vin rule fix changed is listed with the fixed value beside it.
  const fixedBy = new Map(((r.vpic_rule_fixes && r.vpic_rule_fixes.changed) || []).map(c => [c.field, c]));
  const entries = Object.entries(raw).filter(([k, v]) => (v && v !== '' && v !== 'Not Applicable') || fixedBy.has(k));
  entries.sort((a, b) => a[0].localeCompare(b[0]));

  const filterInput = `<input class="raw-filter" placeholder="Filter fields..." oninput="filterRaw(this.value)">`;
  const tableRows = entries.map(([k, v]) => {
    const fx = fixedBy.get(k);
    const note = fx ? ` <span class="dc-detail dc-detail-corrected">mcp.vin rule fix (${esc((fx.fix_ids || []).join(', '))}): ${esc(fx.value || 'blank')}</span>` : '';
    return `<tr class="raw-row"><td>${esc(k)}</td><td>${esc(String(v || (fx ? 'blank' : '')))}${note}</td></tr>`;
  }).join('');

  $('#raw-body').innerHTML = `${filterInput}<table class="raw-table"><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>${tableRows}</tbody></table>`;
}

window.filterRaw = function(query) {
  const q = query.toLowerCase();
  $$('.raw-row').forEach(row => {
    const text = row.textContent.toLowerCase();
    row.style.display = text.includes(q) ? '' : 'none';
  });
};

// ── Collapsible raw data ──
$$('.card-title-toggle').forEach(el => {
  el.addEventListener('click', () => {
    const target = el.dataset.target;
    const body = $(`#${target}`);
    el.classList.toggle('open');
    body.classList.toggle('expanded');
    el.setAttribute('aria-expanded', String(body.classList.contains('expanded')));
  });
});

// ── Helpers ──
function dataRow(label, value) {
  if (value == null || value === '') return '';
  return `<div class="data-row"><span class="data-label">${esc(label)}</span><span class="data-value">${esc(String(value))}</span></div>`;
}

function starsHTML(rating, max = 5) {
  if (rating == null) return '<span class="star-empty">N/A</span>';
  const n = Number(rating);
  let html = '';
  for (let i = 1; i <= max; i++) {
    html += `<span class="${i <= n ? 'star-filled' : 'star-empty'}">\u2605</span>`;
  }
  return html;
}

function esc(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function truncate(str, max) {
  return str.length > max ? str.slice(0, max) + '...' : str;
}

function showInputError(msg) {
  inputError.textContent = msg;
  inputError.hidden = false;
}
function hideInputError() {
  inputError.hidden = true;
}

function setBtnLoading(loading) {
  btn.disabled = loading;
  btn.setAttribute('aria-label', loading ? 'Loading vehicle report' : 'View report');
  btn.setAttribute('aria-busy', String(loading));
  $('.btn-text', btn).hidden = loading;
  $('.btn-spinner', btn).hidden = !loading;
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toast-container').appendChild(el);
  setTimeout(() => {
    el.classList.add('fade-out');
    setTimeout(() => el.remove(), 300);
  }, 4000);
}

// ── Copy code block ──
window.copyCode = function(btn) {
  const code = btn.closest('.code-block').querySelector('code');
  navigator.clipboard.writeText(code.textContent.trim()).then(() => {
    btn.classList.add('copied');
    setTimeout(() => btn.classList.remove('copied'), 1500);
  }).catch(() => {
    // Fallback
    const range = document.createRange();
    range.selectNodeContents(code);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('copy');
    sel.removeAllRanges();
    btn.classList.add('copied');
    setTimeout(() => btn.classList.remove('copied'), 1500);
  });
};

// ── History ──
const HISTORY_KEY = 'vin-history';
const MAX_HISTORY = 15;

function getHistory() {
  try {
    const entries = JSON.parse(localStorage.getItem(HISTORY_KEY));
    return Array.isArray(entries) ? entries.filter(entry => entry && VIN_RE.test(entry.vin)).slice(0,MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function saveToHistory(vin, report) {
  const v = report.vehicle || {};
  const entry = {
    vin,
    desc: [v.year, v.make, v.model].filter(Boolean).join(' '),
    ts: Date.now(),
  };

  let history = getHistory().filter(h => h.vin !== vin);
  history.unshift(entry);
  history = history.slice(0, MAX_HISTORY);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  renderHistory();
}

function renderHistory() {
  const history = getHistory();
  const list = $('#history-list');
  list.innerHTML = history.length ? history.map(h => `<li><button type="button" class="history-entry" data-vin="${esc(h.vin)}"><span class="history-vin">${esc(h.vin)}</span><span class="history-desc" style="display:block">${esc(h.desc || 'Unknown vehicle')}</span></button></li>`).join('') : '<li class="small">No recent reports yet. Start with a VIN.</li>';
  $$('[data-vin]', list).forEach(button => button.addEventListener('click', () => openVehicle(button.dataset.vin)));
}

function openVehicle(vin) {
  input.value = vin;
  window.VinWorkspace?.navigate('report');
  form.dispatchEvent(new Event('submit'));
}
function openHistory() { window.VinWorkspace?.navigate('saved'); renderHistory(); }
function closeHistory() { /* Recent vehicles are an inline workspace view. */ }
$('#history-toggle').addEventListener('click', openHistory);
$('#history-close').addEventListener('click', () => window.VinWorkspace?.navigate('report'));
$('#clear-history').addEventListener('click', () => { localStorage.removeItem(HISTORY_KEY); window.OwnerDetails?.clear('browser'); renderHistory(); rerenderOwnerView(); });

function checkUrlVin() {
  const match = window.location.pathname.match(new RegExp('^/([A-HJ-NPR-Z0-9]{17})$', 'i'));
  if (match && currentReport?.vin !== match[1].toUpperCase()) {
    input.value = match[1].toUpperCase();
    form.dispatchEvent(new CustomEvent('submit', {detail:{preserveView:true}}));
  }
}
addEventListener('popstate', checkUrlVin);
input.addEventListener('input', () => {
  const pos = input.selectionStart;
  input.value = input.value.toUpperCase();
  input.setSelectionRange(pos, pos);
  input.classList.remove('invalid');
  hideInputError();
  decodeRevision++;
  setBtnLoading(false);
  $('#decode-status').textContent = '';
  if (currentReport?.vin !== input.value.trim().toUpperCase()) {
    currentReport = null;
    results.hidden = true;
    window.VinWorkspace?.clearReport();
  }
});

// Dialogs have one focus owner. Saved/recent vehicles are never floating drawers.
let dialogReturnFocus = null;
function openDialog(id, focusSelector) {
  dialogReturnFocus = document.activeElement;
  $$('.modal-overlay').forEach(el => el.hidden = true);
  const overlay = $(id); overlay.hidden = false;
  $('.workspace-layout').inert = true;
  $('.app-header').inert = true;
  document.body.style.overflow = 'hidden';
  (focusSelector ? $(focusSelector) : overlay.querySelector('input,button')).focus();
  $('#user-menu').open = false;
}
function closeDialog(id) {
  $(id).hidden = true;
  $('.workspace-layout').inert = false;
  $('.app-header').inert = false;
  document.body.style.overflow = '';
  const collapsedMenu = dialogReturnFocus?.closest('details:not([open])');
  if (collapsedMenu && dialogReturnFocus !== collapsedMenu.querySelector('summary')) collapsedMenu.querySelector('summary')?.focus();
  else if (dialogReturnFocus?.isConnected && !dialogReturnFocus.closest('[hidden]')) dialogReturnFocus.focus();
  else $('#my-vins-btn').focus();
  dialogReturnFocus = null;
}
$$('.modal-overlay').forEach(overlay => overlay.addEventListener('click', e => { if (e.target === overlay) closeDialog('#' + overlay.id); }));
document.addEventListener('keydown', e => {
  const overlay = $('.modal-overlay:not([hidden])');
  if (!overlay) return;
  if (e.key === 'Escape') { e.preventDefault(); closeDialog('#' + overlay.id); return; }
  if (e.key === 'Tab') {
    const focusable = $$('button,input,select,textarea,a[href],[tabindex="0"]', overlay).filter(el => !el.disabled && !el.closest('[hidden]'));
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) { e.preventDefault(); first?.focus(); }
  }
});

// Account operations only update UI after a successful response.
let authRevision = 0;
function authHeaders() { return authToken ? { Authorization: `Bearer ${authToken}` } : {}; }
async function accountRequest(url, options={}) {
  const response = await apiFetch(url, { ...options, headers: { ...authHeaders(), ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status})`);
  return data;
}
async function checkAuth() {
  if (!authToken) { updateAuthUI(); return; }
  const revision = authRevision;
  try {
    const user = await accountRequest('/api/auth/me');
    if (revision !== authRevision) return;
    currentUser = user;
    await Promise.all([loadPreferences(), loadSavedVins()]);
    if (revision !== authRevision) return;
  } catch {
    if (revision !== authRevision) return;
    authToken = null; currentUser = null;
    localStorage.removeItem('vin-auth-token');
  }
  updateAuthUI(); applyPreferences();
}
function updateAuthUI() {
  $('#login-btn').hidden = !!currentUser;
  $('#user-menu').hidden = !currentUser;
  $('#user-menu').open = false;
  $('#saved-signin').hidden = !!currentUser;
  $('#saved-vins-list').hidden = !currentUser;
  if (currentUser) $('#user-email').textContent = currentUser.display_name || currentUser.email;
  updateSaveButton(currentReport?.vin);
  renderSavedVins();
}
function showSignIn() {
  $('#login-form').hidden = false; $('#register-form').hidden = true;
  $$('.modal-tab').forEach(tab => { const active = tab.dataset.tab === 'login'; tab.classList.toggle('active',active); tab.setAttribute('aria-pressed',String(active)); });
  openDialog('#auth-modal', '#login-email');
}
$('#login-btn').addEventListener('click', showSignIn);
$('#saved-login-btn').addEventListener('click', showSignIn);
$('#auth-close').addEventListener('click', () => closeDialog('#auth-modal'));
$$('.modal-tab').forEach(tab => tab.addEventListener('click', () => {
  $$('.modal-tab').forEach(t => { t.classList.toggle('active', t === tab); t.setAttribute('aria-pressed', String(t === tab)); });
  const isLogin = tab.dataset.tab === 'login';
  $('#login-form').hidden = !isLogin; $('#register-form').hidden = isLogin;
  $(isLogin ? '#login-email' : '#reg-email').focus();
}));
async function authenticate(e, register) {
  e.preventDefault();
  const revision = ++authRevision, button = e.target.querySelector('button[type=submit]');
  const errEl = $(register ? '#reg-error' : '#login-error'); errEl.hidden = true; button.disabled = true;
  try {
    const data = await accountRequest('/api/auth/' + (register ? 'register' : 'login'), {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(register ? {email:$('#reg-email').value,password:$('#reg-password').value,display_name:$('#reg-name').value || undefined} : {email:$('#login-email').value,password:$('#login-password').value})
    });
    if (revision !== authRevision) return;
    authToken = data.token; currentUser = data.user;
    localStorage.setItem('vin-auth-token', authToken);
    closeDialog('#auth-modal');
    await Promise.all([loadPreferences(), loadSavedVins()]);
    if (revision !== authRevision) return;
    updateAuthUI(); applyPreferences();
    if (document.activeElement === document.body || document.activeElement?.closest('[hidden]')) $('#user-email').focus();
    toast(register ? 'Account created' : 'Signed in');
  } catch (err) { if (revision === authRevision) { errEl.textContent = err.message; errEl.hidden = false; } }
  finally { button.disabled = false; }
}
$('#login-form').addEventListener('submit', e => authenticate(e, false));
$('#register-form').addEventListener('submit', e => authenticate(e, true));
$('#logout-btn').addEventListener('click', () => {
  authRevision++; authToken = null; currentUser = null; userPrefs = null; savedVinsList = [];
  localStorage.removeItem('vin-auth-token');
  window.OwnerDetails?.setAccount([], false); window.OwnerDetails?.clear('session'); rerenderOwnerView();
  $('#saved-status').textContent = '';
  updateAuthUI(); applyPreferences(); toast('Signed out');
  $('#login-btn').focus();
});
$('#delete-account-btn').addEventListener('click', () => {
  $('#delete-password').value = ''; $('#delete-error').hidden = true;
  openDialog('#delete-modal', '#delete-password');
});
$('#delete-close').addEventListener('click', () => closeDialog('#delete-modal'));
$('#delete-form').addEventListener('submit', async e => {
  e.preventDefault(); if (!currentUser) return;
  const button = $('#delete-submit'); button.disabled = true; $('#delete-error').hidden = true;
  try {
    await accountRequest('/api/auth/account', {method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('#delete-password').value})});
    authRevision++; authToken = null; currentUser = null; userPrefs = null; savedVinsList = [];
    localStorage.removeItem('vin-auth-token');
    window.OwnerDetails?.setAccount([], false); window.OwnerDetails?.clear('session'); rerenderOwnerView();
    $('#delete-password').value = ''; $('#saved-status').textContent = '';
    closeDialog('#delete-modal'); updateAuthUI(); applyPreferences(); toast('Account deleted');
    $('#login-btn').focus();
  } catch (err) { $('#delete-error').textContent = err.message; $('#delete-error').hidden = false; }
  finally { button.disabled = false; }
});
async function loadSavedVins() {
  if (!authToken) return;
  const token = authToken;
  try {
    const data = await accountRequest('/api/user/vins');
    if (token !== authToken) return;
    savedVinsList = data; $('#saved-status').textContent = ''; renderSavedVins();
    window.OwnerDetails?.setAccount(data, true); rerenderOwnerView();
  } catch (err) { if (token === authToken) $('#saved-status').textContent = 'Saved vehicles could not be loaded. ' + err.message; }
}
function updateSaveButton(vin) {
  const button = $('#save-vin-btn'); button.hidden = !vin;
  const saved = savedVinsList.find(s => s.vin === vin?.toUpperCase());
  button.classList.toggle('saved', !!saved);
  $('#save-vin-text').textContent = !currentUser ? 'Sign in to save' : saved ? (saved.label || 'Saved · edit label') : 'Save vehicle';
}
let labelTarget = null;
function editVehicleLabel(vin) {
  if (!currentUser) { showSignIn(); return; }
  const existing = savedVinsList.find(s => s.vin === vin);
  labelTarget = {vin, id:existing?.id};
  $('#label-title').textContent = existing ? 'Edit vehicle label' : 'Save vehicle';
  $('#label-vin').textContent = vin;
  $('#vehicle-label').value = existing?.label || '';
  $('#label-error').hidden = true;
  // A transmission the owner stated before saving goes with the vehicle; the dialog says so.
  const details = !existing && window.OwnerDetails?.get(vin);
  labelTarget.owner_details = details || null;
  $('#label-details').textContent = details ? `Your choice, ${details.transmission} transmission, is saved with it.` : '';
  $('#label-details').hidden = !details;
  openDialog('#label-modal', '#vehicle-label');
}
$('#save-vin-btn').addEventListener('click', () => { if (currentReport) editVehicleLabel(currentReport.vin); });
$('#label-close').addEventListener('click', () => closeDialog('#label-modal'));
$('#label-form').addEventListener('submit', async e => {
  e.preventDefault(); if (!labelTarget || !currentUser) return;
  const token = authToken, target = {...labelTarget}, label = $('#vehicle-label').value.trim(), button = $('#label-submit');
  button.disabled = true; $('#label-error').hidden = true;
  try {
    await accountRequest(target.id ? '/api/user/vins/' + target.id : '/api/user/vins', {method:target.id ? 'PUT' : 'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({vin:target.vin,label,...(!target.id && target.owner_details ? {owner_details:target.owner_details} : {})})});
    if (token !== authToken) return;
    await loadSavedVins(); updateSaveButton(currentReport?.vin); closeDialog('#label-modal'); toast(target.id ? 'Label updated' : 'Vehicle saved');
  } catch (err) { $('#label-error').textContent = err.message; $('#label-error').hidden = false; }
  finally { button.disabled = false; }
});
$('#my-vins-btn').addEventListener('click', () => { window.VinWorkspace?.navigate('saved'); renderSavedVins(); if (currentUser) loadSavedVins(); });
$('#saved-vins-close').addEventListener('click', () => window.VinWorkspace?.navigate('report'));
function renderSavedVins() {
  const list = $('#saved-vins-list');
  if (!currentUser) { list.replaceChildren(); return; }
  if (!savedVinsList.length) { list.innerHTML = '<li class="small">No saved vehicles yet. Open a VIN report and choose Save vehicle.</li>'; return; }
  list.innerHTML = savedVinsList.map(s => `<li class="saved-vin-item" data-vin="${esc(s.vin)}" data-id="${esc(s.id)}"><div class="saved-vin-info"><div class="saved-vin-label">${esc(s.label || [s.year,s.make,s.model].filter(Boolean).join(' ') || 'Vehicle')}</div><div class="saved-vin-number">${esc(s.vin)}</div></div><div class="saved-vin-actions"><button type="button" class="saved-vin-decode" aria-label="Open report ${esc(s.vin)}">Report</button><button type="button" class="saved-vin-compare" aria-label="Compare ${esc(s.vin)}">Compare</button><button type="button" class="saved-vin-rename" aria-label="Rename ${esc(s.vin)}">Rename</button><button type="button" class="saved-vin-delete" aria-label="Remove ${esc(s.vin)}">Remove</button></div></li>`).join('');
  $$('.saved-vin-decode', list).forEach(b => b.onclick = () => openVehicle(b.closest('li').dataset.vin));
  $$('.saved-vin-rename', list).forEach(b => b.onclick = () => editVehicleLabel(b.closest('li').dataset.vin));
  $$('.saved-vin-compare', list).forEach(b => b.onclick = () => window.VinWorkspace?.addComparison(b.closest('li').dataset.vin));
  $$('.saved-vin-delete', list).forEach(b => b.onclick = async () => {
    const li = b.closest('li'), id = li.dataset.id, token = authToken; b.disabled = true;
    try {
      await accountRequest('/api/user/vins/' + encodeURIComponent(id), {method:'DELETE'});
      if (token !== authToken) return;
      savedVinsList = savedVinsList.filter(s => String(s.id) !== id); renderSavedVins(); updateSaveButton(currentReport?.vin); toast('Vehicle removed');
    } catch (err) { $('#saved-status').textContent = 'Could not remove vehicle. ' + err.message; b.disabled = false; }
  });
}

// ── Output Preferences ──

async function loadPreferences() {
  if (!authToken) { userPrefs = null; return; }
  const token = authToken;
  try { const data = await accountRequest('/api/user/preferences'); if (token === authToken) userPrefs = data; } catch {}
}

function applyPreferences() {
  const prefs = userPrefs || {};
  const map = {
    show_overview: '#card-overview',
    show_engine: '#card-engine',
    show_safety_ratings: '#card-safety-ratings',
    show_fuel_economy: '#card-fuel',
    show_recalls: '#card-recalls',
    show_complaints: '#card-complaints',
    show_safety_equipment: '#card-safety-equip',
    show_photos: '.hero-photos',
    show_raw_nhtsa: '#card-raw',
  };
  for (const [key, selector] of Object.entries(map)) {
    const el = $(selector);
    if (el) {
      // If no prefs loaded (logged out), show everything. If prefs loaded, use them.
      el.style.display = userPrefs ? (prefs[key] ? '' : 'none') : '';
    }
  }
}

// Settings modal
$('#settings-btn').addEventListener('click', () => {
  syncSettingsUI();
  openDialog('#settings-modal', '#settings-toggles input');
});
$('#settings-close').addEventListener('click', () => {
  closeDialog('#settings-modal');
});


function syncSettingsUI() {
  const prefs = userPrefs || {};
  $$('#settings-toggles input[data-pref]').forEach(input => {
    const key = input.dataset.pref;
    input.checked = prefs[key] !== undefined ? !!prefs[key] : true;
  });
}

$$('#settings-toggles input[data-pref]').forEach(inp => {
  inp.addEventListener('change', async () => {
    if (!authToken) return;
    const token = authToken, key = inp.dataset.pref, value = inp.checked;
    inp.disabled = true;
    try {
      const data = await accountRequest('/api/user/preferences', { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({[key]:value}) });
      if (token === authToken) { userPrefs = data; applyPreferences(); }
    } catch (err) { if (token === authToken) { inp.checked = !value; toast('Setting could not be saved. ' + err.message, 'error'); } }
    finally { inp.disabled = false; }
  });
});

// ── WebMCP (W3C Web Model Context Protocol) ──
// Exposes VIN tools to browser-based AI agents (e.g. Gemini in Chrome)
// https://webmachinelearning.github.io/webmcp/

if (typeof navigator !== 'undefined' && navigator.modelContext) {
  const vinParam = {
    type: 'object',
    properties: { vin: { type: 'string', description: '17-character Vehicle Identification Number' } },
    required: ['vin'],
  };

  navigator.modelContext.registerTool({
    name: 'decode_vin',
    description: 'Decode a Vehicle Identification Number (VIN) to get the full vehicle report including make, model, year, engine specs, safety ratings, model-year recall campaigns, consumer complaints, fuel economy, and photos.',
    inputSchema: vinParam,
    execute: async ({ vin }) => {
      const res = await apiFetch(`/api/vin/${encodeURIComponent(vin)}`);
      if (!res.ok) return { error: `Failed to decode VIN: HTTP ${res.status}` };
      const report = await res.json();
      // Also render in the UI
      if (report.valid && report.vehicle) {
        window.VinWorkspace?.navigate('report');
        input.value = vin.toUpperCase();
        currentReport = report;
        saveToHistory(vin, report);
        renderResults(report);
        applyPreferences();
        updateSaveButton(vin);
        hero.classList.add('compact');
        results.hidden = false;
        followPending(report);
      }
      return report;
    },
  });

  navigator.modelContext.registerTool({
    name: 'validate_vin',
    description: 'Check if a VIN is valid (format, characters, checksum) without performing a full decode.',
    inputSchema: vinParam,
    execute: async ({ vin }) => {
      const res = await apiFetch(`/api/vin/${encodeURIComponent(vin)}/validate`);
      if (!res.ok) return { error: `Validation failed: HTTP ${res.status}` };
      return await res.json();
    },
  });

  navigator.modelContext.registerTool({
    name: 'lookup_recalls',
    description: 'Look up NHTSA safety recalls for a vehicle by VIN. Returns recall campaigns, affected components, consequences, and remedies.',
    inputSchema: vinParam,
    execute: async ({ vin }) => {
      const res = await apiFetch(`/api/vin/${encodeURIComponent(vin)}/recalls`);
      if (!res.ok) return { error: `Recall lookup failed: HTTP ${res.status}` };
      return await res.json();
    },
  });

  navigator.modelContext.registerTool({
    name: 'lookup_complaints',
    description: 'Look up NHTSA consumer complaints for a vehicle by VIN. Returns complaint summaries, crash/fire/injury counts.',
    inputSchema: vinParam,
    execute: async ({ vin }) => {
      const res = await apiFetch(`/api/vin/${encodeURIComponent(vin)}/complaints`);
      if (!res.ok) return { error: `Complaint lookup failed: HTTP ${res.status}` };
      return await res.json();
    },
  });

  navigator.modelContext.registerTool({
    name: 'lookup_safety_ratings',
    description: 'Get NHTSA crash test safety ratings for a vehicle by VIN. Returns overall rating and individual test scores (frontal, side, rollover).',
    inputSchema: vinParam,
    execute: async ({ vin }) => {
      const res = await apiFetch(`/api/vin/${encodeURIComponent(vin)}/safety`);
      if (!res.ok) return { error: `Safety rating lookup failed: HTTP ${res.status}` };
      return await res.json();
    },
  });

  navigator.modelContext.registerTool({
    name: 'lookup_fuel_economy',
    description: 'Get EPA fuel economy data for a vehicle by VIN. Returns city/highway/combined MPG, annual fuel cost, CO2 emissions.',
    inputSchema: vinParam,
    execute: async ({ vin }) => {
      const res = await apiFetch(`/api/vin/${encodeURIComponent(vin)}/fuel`);
      if (!res.ok) return { error: `Fuel economy lookup failed: HTTP ${res.status}` };
      return await res.json();
    },
  });

  navigator.modelContext.registerTool({
    name: 'batch_decode',
    description: 'Decode multiple VINs at once (up to 10). Returns an array of vehicle reports.',
    inputSchema: {
      type: 'object',
      properties: { vins: { type: 'array', items: { type: 'string' }, description: 'Array of up to 10 VINs to decode', maxItems: 10 } },
      required: ['vins'],
    },
    execute: async ({ vins }) => {
      const res = await apiFetch('/api/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vins }),
      });
      if (!res.ok) return { error: `Batch decode failed: HTTP ${res.status}` };
      return await res.json();
    },
  });

  console.log('[WebMCP] 7 VIN tools registered for browser AI agents');
}

// ── Init ──
renderHistory();
checkUrlVin();
checkAuth();
