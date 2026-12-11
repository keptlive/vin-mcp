/* VIN reader: the scanner sheet. Loaded on the first tap of a Scan button (public/vin-scan.js), after vin-text.js.
   Live rear camera -> barcode (the browser's own BarcodeDetector where it exists, else the ZXing worker); printed text
   (Tesseract, loaded only when the reader asks for it or a photo has no barcode); or a still photo. Frames and photos
   never leave the device: the only requests are for this site's own reader files. Nothing is stored.
   Only a barcode that is the whole VIN, read the same in two frames, with a matching check digit, a known maker code
   and the North American rules kept, runs the lookup by itself (VinText.lookupBlock). Everything else, every text
   read and every photo, goes into the box for the person to check first. */
(() => {
  'use strict';
  const FILES = {
    worker: '/vin-reader/worker.js?v=e660c0990cd4',
    makers: '/vin-reader/maker-codes.js?v=6a38a5467bee',
    tesseract: '/vin-reader/ocr/tesseract.min.js?v=000c27d9cd0d',
    ocrWorker: '/vin-reader/ocr/worker.min.js?v=576b7df7e339',
    // versioned folders (the engine picks files by name, so these paths carry the version instead of ?v=)
    ocrCore: '/vin-reader/ocr/tesseract-core-7.0.0/tesseract-core-simd-lstm.wasm.js',
    ocrLang: '/vin-reader/ocr/eng-fast-4.0.0-vin1',
  };
  const FORMATS = ['code_39', 'code_128', 'data_matrix', 'qr_code', 'pdf417'];
  const VIN_CHARS = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
  const HINT = {
    barcode: 'Point at the VIN barcode on the driver’s door frame, or the VIN plate at the base of the windshield.',
    text: 'Fit the 17-character VIN inside the strip, hold still, then tap Read VIN.',
  };
  const NO_READ_MS = 9000;
  const PHOTO_MAX = 2000; // photos are decoded at most this many pixels on the long side
  const $ = (sel, el) => (el || document).querySelector(sel);

  let sheet = null, el = {};
  let target = null, opener = null, action = 'lookup', pageStatus = null;
  let mode = 'barcode', state = 'closed', session = 0;
  let stream = null, track = null, torchOn = false, hiddenPause = false;
  let worker = null, workerBusy = false, workerJobs = new Map(), jobId = 0;
  let detector = null, nativeFormats = [], nativeChecked = false;
  let timer = 0, tickCount = 0, liveSince = 0, lastKey = '', hits = 0, noReadShown = false;
  let ocrWorker = null, ocrLoading = null, makersLoaded = null;
  let result = null;
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', {willReadFrequently: true});

  // ── building the sheet ──
  function build() {
    sheet = document.createElement('div');
    sheet.className = 'vr';
    sheet.id = 'vin-reader';
    sheet.hidden = true;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'vr-title');
    sheet.tabIndex = -1; // a tap on the picture keeps focus in the sheet (not on the page behind)
    sheet.innerHTML = `
      <div class="vr-col">
        <div class="vr-top"><h2 id="vr-title" tabindex="-1">Scan a VIN</h2><button type="button" class="vr-close">Close</button></div>
        <div class="vr-modes" role="group" aria-label="What to read">
          <button type="button" data-mode="barcode" aria-pressed="true">Barcode</button>
          <button type="button" data-mode="text" aria-pressed="false">Printed VIN</button>
        </div>
        <div class="vr-stage">
          <video class="vr-video" playsinline muted aria-hidden="true"></video>
          <canvas class="vr-still" hidden aria-hidden="true"></canvas>
          <div class="vr-guide" aria-hidden="true"></div>
          <p class="vr-stage-note" hidden></p>
        </div>
        <div class="vr-panel">
          <div class="vr-live">
            <p class="vr-hint"></p>
            <div class="vr-actions">
              <button type="button" class="vr-shutter" hidden>Read VIN</button>
              <button type="button" class="vr-torch" aria-pressed="false" hidden>Light</button>
              <button type="button" class="vr-photo">Take a photo</button>
            </div>
          </div>
          <div class="vr-result" hidden>
            <p class="vr-result-label">VIN read</p>
            <p class="vr-vin"></p>
            <p class="vr-check"></p>
            <div class="vr-more"></div>
            <div class="vr-actions">
              <button type="button" class="vr-use">Use this VIN</button>
              <button type="button" class="vr-again">Scan again</button>
            </div>
          </div>
          <p class="vr-status" role="status" aria-live="polite"></p>
        </div>
      </div>
      <input type="file" class="vr-file" accept="image/*" capture="environment" hidden tabindex="-1" aria-hidden="true">`;
    document.body.append(sheet);
    for (const k of ['close', 'stage', 'video', 'still', 'guide', 'stage-note', 'live', 'hint', 'shutter', 'torch', 'photo', 'result', 'vin', 'check', 'more', 'use', 'again', 'status', 'file']) el[k] = $('.vr-' + k, sheet);
    el.title = $('#vr-title', sheet);
    el.modes = [...sheet.querySelectorAll('.vr-modes button')];
    el.close.addEventListener('click', () => close());
    el.modes.forEach(b => b.addEventListener('click', () => {
      // from a result or a photo, a mode button goes back to the live camera in that mode
      if (state === 'result' || state === 'photo') { setMode(b.dataset.mode, true); restart(); } else setMode(b.dataset.mode);
    }));
    el.shutter.addEventListener('click', readTextFromCamera);
    el.torch.addEventListener('click', toggleTorch);
    el.photo.addEventListener('click', () => { el.file.value = ''; el.file.click(); });
    el.file.addEventListener('change', () => { if (el.file.files && el.file.files[0]) readPhoto(el.file.files[0]); });
    el.use.addEventListener('click', useResult);
    el.again.addEventListener('click', () => restart());
    // on the document, not the sheet: Escape must close the sheet wherever focus is
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVisibility);
    addEventListener('pagehide', () => stopCamera());
  }

  // ── open / close ──
  function open(options) {
    if (!sheet) build();
    target = options.input;
    opener = options.opener || null;
    action = options.action === 'add' ? 'add' : 'lookup';
    pageStatus = options.status || null;
    el.use.textContent = action === 'add' ? 'Add this VIN' : 'Use this VIN';
    sheet.hidden = false;
    for (const sel of ['.workspace-layout', '.app-header']) { const n = $(sel); if (n) n.inert = true; }
    document.documentElement.classList.add('vr-open');
    state = 'idle';
    setMode('barcode', true);
    el.close.focus();
    restart();
  }

  function close() {
    if (state === 'closed') return;
    state = 'closed';
    session++;
    stopCamera();
    stopWorker();
    stopOcr();
    el.still.width = el.still.height = 0; // the frame or photo on screen is dropped with the sheet
    el.still.hidden = true;
    sheet.hidden = true;
    for (const sel of ['.workspace-layout', '.app-header']) { const n = $(sel); if (n) n.inert = false; }
    document.documentElement.classList.remove('vr-open');
    const back = target && target.isConnected ? target : opener;
    if (back) back.focus();
  }

  function controls() {
    return [...sheet.querySelectorAll('button')].filter(b => !b.hidden && !b.closest('[hidden]') && !b.disabled);
  }

  function onKey(event) {
    if (state === 'closed' || !sheet || sheet.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    // keep focus inside the sheet (the page behind is inert as well)
    const items = controls();
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1], at = document.activeElement;
    if (!items.includes(at)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
    else if (event.shiftKey && at === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && at === last) { event.preventDefault(); first.focus(); }
  }

  // Focus never rests on the page behind or on nothing: if it is on the sheet itself, its heading, or a control that
  // went away, it moves to the control that matters now.
  function rescueFocus(preferred) {
    if (state === 'closed') return;
    const at = document.activeElement;
    const lost = !at || at === document.body || at === sheet || at === el.title || !sheet.contains(at) || at.disabled || at.hidden || !!at.closest('[hidden]');
    if (!lost) return;
    const pick = [preferred, el.shutter, el.photo, el.close].find(b => b && !b.hidden && !b.disabled && !b.closest('[hidden]'));
    if (pick) pick.focus();
  }

  function onVisibility() {
    if (state === 'closed') return;
    if (document.hidden) {
      if (stream) { hiddenPause = true; stopCamera(); }
    } else if (hiddenPause && (state === 'live' || state === 'starting')) {
      hiddenPause = false;
      startCamera();
    }
    // while a printed-VIN read runs, hiddenPause stays set: the read restarts the camera when it ends (backToLive)
  }

  function say(text) { el.status.textContent = text; }

  function setMode(next, quiet) {
    mode = next === 'text' ? 'text' : 'barcode';
    sheet.dataset.mode = mode;
    el.modes.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    el.hint.textContent = HINT[mode];
    el.shutter.hidden = mode !== 'text' || !stream;
    if (quiet) return;
    noReadShown = false;
    liveSince = Date.now();
    if (mode === 'text') { say('Loading the text reader (about 1.9 MB)…'); prepareOcr().then(() => { if (mode === 'text' && state === 'live') say('Text reader ready. ' + HINT.text); }, err => say(ocrError(err))); }
    else { say(stream ? 'Looking for a barcode…' : ''); if (state === 'live') tick(); }
  }

  // Back to the live camera (or the photo choice where the camera cannot be used).
  function restart() {
    result = null;
    el.result.hidden = true;
    el.live.hidden = false;
    el.still.hidden = true;
    el.still.classList.remove('is-frame');
    el.video.hidden = false;
    el['stage-note'].hidden = true;
    lastKey = ''; hits = 0; noReadShown = false;
    sheet.classList.remove('vr-has-result');
    startCamera();
  }

  // ── camera ──
  function cameraAllowed() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.isSecureContext) return false;
    const policy = document.permissionsPolicy || document.featurePolicy;
    try { if (policy && policy.allowsFeature && !policy.allowsFeature('camera')) return false; } catch (err) { /* unknown: try */ }
    return true;
  }

  async function startCamera(note) {
    const mine = ++session;
    stopCamera();
    if (!cameraAllowed()) return noCamera('This page cannot use the camera here. Take a photo of the VIN instead.');
    state = 'starting';
    say('Starting the camera…');
    let s;
    try {
      // the camera's own frames (no browser crop), the one nearest 1920 x 1080
      s = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}, resizeMode: {ideal: 'none'}}});
    } catch (err) {
      if (mine !== session) return;
      const name = err && err.name;
      return noCamera(name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Camera permission is off for this site. Take a photo of the VIN instead, or allow the camera in your browser settings.'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'No camera found. Take or choose a photo of the VIN instead.'
          : 'The camera could not start. Take a photo of the VIN instead.');
    }
    if (mine !== session || state === 'closed' || document.hidden) { s.getTracks().forEach(t => t.stop()); if (document.hidden && state !== 'closed') hiddenPause = true; return; }
    stream = s;
    track = s.getVideoTracks()[0] || null;
    el.video.srcObject = s;
    try { await el.video.play(); } catch (err) { /* autoplay of a muted inline video is allowed; ignore */ }
    if (mine !== session) return;
    torchOn = false;
    el.torch.setAttribute('aria-pressed', 'false');
    let caps = {};
    try { caps = (track && track.getCapabilities && track.getCapabilities()) || {}; } catch (err) { caps = {}; }
    el.torch.hidden = !caps.torch;
    if (caps.focusMode && caps.focusMode.includes && caps.focusMode.includes('continuous')) track.applyConstraints({advanced: [{focusMode: 'continuous'}]}).catch(() => {});
    el.shutter.hidden = mode !== 'text';
    state = 'live';
    hiddenPause = false;
    liveSince = Date.now();
    say(note || (mode === 'text' ? (ocrWorker ? 'Text reader ready. ' + HINT.text : 'Loading the text reader…') : 'Looking for a barcode…'));
    rescueFocus();
    if (mode === 'text' && !ocrWorker) prepareOcr().then(() => { if (mode === 'text' && state === 'live') say('Text reader ready. ' + HINT.text); }, err => say(ocrError(err)));
    await setupNative();
    tick();
  }

  function stopCamera() {
    clearTimeout(timer);
    timer = 0;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    track = null;
    if (el.video) { el.video.pause && el.video.pause(); el.video.srcObject = null; }
    if (el.torch) el.torch.hidden = true;
    if (el.shutter) el.shutter.hidden = true;
  }

  function noCamera(message) {
    stopCamera();
    state = 'nocamera';
    el.video.hidden = true;
    el['stage-note'].hidden = false;
    el['stage-note'].textContent = message;
    el.shutter.hidden = true;
    say(message);
    el.photo.focus();
  }

  async function toggleTorch() {
    if (!track) return;
    torchOn = !torchOn;
    try { await track.applyConstraints({advanced: [{torch: torchOn}]}); } catch (err) { torchOn = false; }
    el.torch.setAttribute('aria-pressed', String(torchOn));
  }

  // ── barcode reading ──
  async function setupNative() {
    if (nativeChecked) return;
    nativeChecked = true;
    if (!('BarcodeDetector' in window)) return;
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      nativeFormats = FORMATS.filter(f => supported.includes(f));
      if (nativeFormats.length) detector = new window.BarcodeDetector({formats: nativeFormats});
    } catch (err) { detector = null; nativeFormats = []; }
  }

  function getWorker() {
    if (!worker) {
      worker = new Worker(FILES.worker);
      worker.onmessage = event => {
        const job = workerJobs.get(event.data.id);
        if (!job) return;
        workerJobs.delete(event.data.id);
        job(event.data);
      };
      worker.onerror = () => { stopWorker(); };
    }
    return worker;
  }
  function stopWorker() {
    if (worker) worker.terminate();
    worker = null;
    workerBusy = false;
    for (const job of workerJobs.values()) job({found: null, error: 'stopped'});
    workerJobs.clear();
  }
  function decodeInWorker(image, options) {
    return new Promise(resolve => {
      const id = ++jobId;
      workerJobs.set(id, resolve);
      getWorker().postMessage({id, width: image.width, height: image.height, buffer: image.data.buffer, options}, [image.data.buffer]);
    });
  }

  // The part of the camera picture inside the guide (with a margin), in video pixels. wide: the whole frame width
  // (a long 1D barcode may reach past the guide's sides, or past the edges of what the screen shows).
  function guideBox(margin, wide) {
    const v = el.video, vw = v.videoWidth, vh = v.videoHeight;
    const stage = el.stage.getBoundingClientRect(), guide = el.guide.getBoundingClientRect();
    if (!vw || !vh || !stage.width || !stage.height) return null;
    const scale = Math.max(stage.width / vw, stage.height / vh);
    const offX = (vw - stage.width / scale) / 2, offY = (vh - stage.height / scale) / 2;
    const gx = (guide.left - stage.left) / scale + offX, gy = (guide.top - stage.top) / scale + offY;
    const gw = guide.width / scale, gh = guide.height / scale;
    const mx = gw * margin, my = gh * margin;
    const x = wide ? 0 : Math.max(0, gx - mx), y = Math.max(0, gy - my);
    return {x, y, w: wide ? vw : Math.min(vw - x, gw + 2 * mx), h: Math.min(vh - y, gh + 2 * my)};
  }

  function grab(source, box, maxWidth) {
    const scale = Math.min(1, maxWidth / box.w);
    work.width = Math.max(1, Math.round(box.w * scale));
    work.height = Math.max(1, Math.round(box.h * scale));
    wctx.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, work.width, work.height);
    return wctx.getImageData(0, 0, work.width, work.height);
  }

  async function tick() {
    clearTimeout(timer);
    if (state !== 'live' || mode !== 'barcode') return;
    const mine = session;
    timer = setTimeout(tick, 140);
    if (workerBusy || el.video.readyState < 2) return;
    workerBusy = true;
    tickCount++;
    try {
      let found = null;
      if (detector) {
        const codes = await detector.detect(el.video).catch(() => []);
        found = bestCode(codes.map(c => ({text: c.rawValue, format: c.format})));
        if (!found && codes.length) noteOtherCode();
      }
      // ZXing covers what the browser cannot read: every frame without a native reader, every third frame beside one
      const missing = FORMATS.filter(f => !nativeFormats.includes(f));
      if (!found && missing.length && (!detector || tickCount % 3 === 0) && mine === session && state === 'live') {
        const box = guideBox(0.3, true);
        if (box) {
          const reply = await decodeInWorker(grab(el.video, box, 1920), {formats: detector ? missing : undefined, binarizers: [tickCount % 2 ? 'hybrid' : 'global']});
          found = reply.found ? bestCode([reply.found]) : null;
          if (reply.found && !found) noteOtherCode();
        }
      }
      if (mine !== session || state !== 'live' || mode !== 'barcode') return;
      if (found) accept(found);
      else if (!noReadShown && Date.now() - liveSince > NO_READ_MS) {
        noReadShown = true;
        say('No barcode found yet. Move closer and keep the barcode level in the frame, or choose Printed VIN to read the letters and numbers.');
      }
    } finally {
      workerBusy = false;
    }
  }

  let otherNoted = 0;
  function noteOtherCode() {
    if (Date.now() - otherNoted < 4000) return;
    otherNoted = Date.now();
    say('That barcode does not hold a VIN. Look for the one next to the VIN on the label.');
  }

  // Of the barcodes in one picture, the one most likely to be the VIN: the whole payload a VIN with a matching check
  // digit, then any matching check digit, then a VIN-shaped field. Read in the page, where the maker list is loaded.
  function bestCode(codes) {
    let best = null, bestScore = 0;
    for (const c of codes) {
      const vin = VinText.fromBarcode(c.text, c.format);
      if (!vin) continue;
      const score = vin.valid ? (vin.whole ? 3 : 2) : 1;
      if (score > bestScore) { best = {text: c.text, format: c.format, vin}; bestScore = score; }
    }
    return best;
  }

  // A barcode read is shown once the same VIN comes back in two frames, three when the check digit does not match.
  // The count goes with it: lookupBlock lets a read run the lookup only from two frames on.
  function accept(found) {
    const r = found.vin;
    const key = r.vin + (r.valid ? '+' : '-') + (r.whole ? 'w' : '');
    hits = key === lastKey ? hits + 1 : 1;
    lastKey = key;
    if (hits < (r.valid ? 2 : 3)) return;
    showResult({...r, format: found.format, frames: hits});
  }

  // ── text reading (Tesseract, on this device) ──
  function simdSupported() {
    try {
      return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    } catch (err) { return false; }
  }
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('load'));
      document.head.append(s);
    });
  }
  // true / false from the worker; null when it could not answer (stopped or crashed): then the engine is tried anyway
  function wasmAllowed() {
    return new Promise(resolve => {
      const id = ++jobId;
      workerJobs.set(id, reply => resolve(reply.error || typeof reply.ok !== 'boolean' ? null : reply.ok));
      getWorker().postMessage({id, check: 'wasm'});
    });
  }
  function ocrError(err) {
    const m = String(err && err.message || err);
    if (m === 'nosimd') return 'Text reading needs a newer browser. Use the barcode, or type the VIN.';
    if (m === 'blocked') return 'Text reading is not available on this page in this browser. Use the barcode, or type the VIN.';
    if (m === 'stalled') return 'The text reader stopped loading. Check the connection and try again, or type the VIN.';
    if (m === 'load') return 'The text reader could not load. Check the connection and try again, or type the VIN.';
    return 'The text reader could not start in this browser. Use the barcode, or type the VIN.';
  }
  function prepareOcr() {
    if (ocrWorker) return Promise.resolve(ocrWorker);
    if (ocrLoading) return ocrLoading;
    const mine = session;
    ocrLoading = (async () => {
      if (typeof WebAssembly !== 'object' || !simdSupported()) throw new Error('nosimd');
      // the engine fails without a word when the page's policy forbids WebAssembly: ask first, before 1.9 MB loads
      const allowed = await wasmAllowed();
      if (state === 'closed') throw new Error('closed');
      if (allowed === false) throw new Error('blocked');
      // the maker list comes with the reader (vin-scan.js); load it here only if that failed
      if (!VinText.hasMakerCodes() && !makersLoaded) makersLoaded = loadScript(FILES.makers).catch(() => {});
      if (!window.Tesseract) await loadScript(FILES.tesseract);
      await makersLoaded;
      // A safety net, as a failed engine start never answers: no sign of life for 60 s ends the wait, but while a file
      // is downloading (the engine is 1.46 MB and reports no progress of its own) it may take up to 5 minutes.
      let stall = 0, w = null, arm = () => {};
      const created = window.Tesseract.createWorker('eng', 1, {
        workerPath: FILES.ocrWorker, corePath: FILES.ocrCore, langPath: FILES.ocrLang,
        workerBlobURL: false, cacheMethod: 'none', gzip: true,
        logger: m => {
          arm(m && /^loading/.test(m.status || '') && (m.progress || 0) < 1 ? 300000 : 60000);
          if (m && m.status && /loading|initializ/.test(m.status) && mine === session && state !== 'closed') say('Loading the text reader (about 1.9 MB)… ' + Math.round((m.progress || 0) * 100) + '%');
        },
      });
      try {
        w = await Promise.race([created, new Promise((resolve, reject) => {
          arm = ms => { clearTimeout(stall); stall = setTimeout(() => reject(new Error('stalled')), ms); };
          arm(300000); // the engine's own worker file loads before it says anything
        })]);
      } catch (err) {
        created.then(late => late.terminate(), () => {}); // a start that answers after giving up is closed again
        throw err;
      } finally { clearTimeout(stall); arm = () => {}; }
      await w.setParameters({tessedit_char_whitelist: VIN_CHARS, tessedit_pageseg_mode: '7', user_defined_dpi: '300'});
      if (state === 'closed') { w.terminate(); throw new Error('closed'); }
      ocrWorker = w;
      return w;
    })();
    ocrLoading.catch(() => {}).then(() => { ocrLoading = null; });
    return ocrLoading;
  }
  function stopOcr() {
    if (ocrWorker) ocrWorker.terminate();
    ocrWorker = null;
  }

  // Grey, contrast stretched, scaled so capital letters are about 30-60 pixels tall.
  function prepareForText(source, box, targetHeight) {
    const scale = Math.min(3, Math.max(0.25, targetHeight / box.h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * scale));
    c.height = Math.max(1, Math.round(box.h * scale));
    const g = c.getContext('2d', {willReadFrequently: true});
    g.imageSmoothingQuality = 'high';
    g.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
    const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
    let lo = 255, hi = 0;
    const lum = new Uint8ClampedArray(d.length / 4);
    for (let i = 0, j = 0; j < lum.length; i += 4, j++) { const v = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; lum[j] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
    const span = Math.max(1, hi - lo);
    for (let i = 0, j = 0; j < lum.length; i += 4, j++) { const v = ((lum[j] - lo) * 255) / span; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    g.putImageData(img, 0, 0);
    return c;
  }

  // The text, and the text reader's confidence in each character (for J and 1, which the check digit cannot tell apart)
  async function recognize(canvas, psm) {
    const w = await prepareOcr();
    await w.setParameters({tessedit_pageseg_mode: String(psm)});
    const out = await w.recognize(canvas, {}, {text: true, blocks: true});
    const data = (out && out.data) || {};
    const symbols = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const wd of l.words || []) {
      for (const sym of wd.symbols || []) symbols.push({conf: sym.confidence});
    }
    return {text: data.text || '', symbols};
  }

  async function readTextFromCamera() {
    if (state !== 'live' || !stream) return;
    const mine = session;
    const strip = guideBox(0.15), wide = guideBox(1.2);
    if (!strip) return;
    // freeze what was read, so the reader can see it while the text is worked out
    const snap = document.createElement('canvas');
    snap.width = el.video.videoWidth; snap.height = el.video.videoHeight;
    snap.getContext('2d').drawImage(el.video, 0, 0);
    state = 'reading';
    // the button is disabled while it works: focus goes to the heading first, never to the page
    if (document.activeElement === el.shutter) el.title.focus();
    el.shutter.disabled = true;
    say('Reading the VIN…');
    try {
      const first = await recognize(prepareForText(snap, strip, 90), 7);
      let r = VinText.fromText(first.text, first.symbols);
      if ((!r || !r.valid) && mine === session) {
        const second = await recognize(prepareForText(snap, wide, 260), 6);
        const again = VinText.fromText(second.text, second.symbols);
        if (again && (!r || again.valid)) r = again;
      }
      if (mine !== session || state !== 'reading') return;
      if (r) return showResult(r, snap);
      backToLive('No VIN found in the strip. Move closer so the VIN fills the strip, keep it level, and try again.');
    } catch (err) {
      if (mine !== session || state !== 'reading') return;
      backToLive(ocrError(err));
    } finally {
      el.shutter.disabled = false;
      if (state === 'live') rescueFocus(el.shutter);
    }
  }

  // After a printed-VIN read that found nothing: back to the live camera. If the tab was hidden during the read, the
  // camera was stopped: it starts again now, or when the tab is shown again.
  function backToLive(message) {
    state = 'live';
    if (stream) { say(message); return; }
    if (document.hidden) { hiddenPause = true; say(message); return; }
    startCamera(message);
  }

  // ── a still photo: barcode first, then the printed text ──
  /* Width, height and EXIF orientation from the first bytes of a JPEG, PNG, GIF or WebP file (read on the device),
     or null. Used to decode big photos at a reduced size and to turn them upright. */
  function imageInfo(bytes) {
    const b = bytes, n = b.length;
    const u16 = (i, le) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
    const u32 = (i, le) => (le ? (u16(i, true) | (u16(i + 2, true) << 16)) >>> 0 : ((u16(i) << 16) | u16(i + 2)) >>> 0);
    if (n > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return {width: u32(16), height: u32(20), orientation: 1};
    if (n > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return {width: u16(6, true), height: u16(8, true), orientation: 1};
    if (n > 30 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') {
      const kind = String.fromCharCode(...b.subarray(12, 16));
      if (kind === 'VP8 ') return {width: u16(26, true) & 0x3fff, height: u16(28, true) & 0x3fff, orientation: 1};
      if (kind === 'VP8L') return {width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | (b[22] >> 6)), orientation: 1};
      if (kind === 'VP8X') return {width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)), orientation: 1};
      return null;
    }
    if (n < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    let i = 2, orientation = 1;
    while (i + 9 < n) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
      const len = u16(i + 2);
      if (marker === 0xe1 && String.fromCharCode(...b.subarray(i + 4, i + 8)) === 'Exif') {
        const t = i + 10, le = b[t] === 0x49;
        const ifd = t + u32(t + 4, le);
        const count = ifd + 2 <= n ? u16(ifd, le) : 0;
        for (let k = 0; k < count && ifd + 2 + k * 12 + 10 <= n; k++) {
          const e = ifd + 2 + k * 12;
          if (u16(e, le) === 0x0112) { const o = u16(e + 8, le); if (o >= 1 && o <= 8) orientation = o; break; }
        }
      }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return {width: u16(i + 7), height: u16(i + 5), orientation};
      i += 2 + len;
    }
    return null;
  }

  // A 2 x 1 JPEG marked "turn 90 degrees" in its EXIF (195 bytes): decoded upright it comes back 1 x 2.
  const TURNED_JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z';
  // Ways to decode a photo, best first; each gives {source, width, height, close}. A browser may turn a photo upright
  // from its EXIF orientation in one way and not in another (older Safari), so each way is probed with TURNED_JPEG
  // through exactly the same call, and a quarter turn is also read off the decoded shape: the reader turns the photo
  // itself only when the way it was decoded did not, and never twice.
  const asPicture = bm => ({source: bm, width: bm.width, height: bm.height, close() { if (bm.close) bm.close(); }});
  const DECODERS = [
    async (blob, width) => (width ? asPicture(await createImageBitmap(blob, {imageOrientation: 'from-image', resizeWidth: width, resizeQuality: 'high'})) : null),
    async blob => asPicture(await createImageBitmap(blob, {imageOrientation: 'from-image'})),
    async blob => asPicture(await createImageBitmap(blob)),
    blob => imageElement(blob),
  ];
  // The last way, for browsers that cannot make a bitmap from a file: an <img> from a data: URL (the page's image
  // policy allows data:, not blob:).
  function imageElement(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error('unreadable'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve({source: img, width: img.naturalWidth, height: img.naturalHeight, close() { img.removeAttribute('src'); }});
        img.onerror = () => reject(new Error('not a picture'));
        img.src = reader.result;
      };
      reader.readAsDataURL(blob);
    });
  }
  const turnsBy = []; // per way: true = turns photos upright itself, false = does not, null = could not tell
  async function decoderTurns(k) {
    if (turnsBy[k] !== undefined) return turnsBy[k];
    let pic = null;
    try {
      const bytes = Uint8Array.from(atob(TURNED_JPEG), c => c.charCodeAt(0));
      pic = await DECODERS[k](new Blob([bytes], {type: 'image/jpeg'}), 4);
      turnsBy[k] = pic ? pic.height > pic.width : null; // 2 x 1 stored, 1 x 2 upright (at width 4: 4 x 8 or 4 x 2)
    } catch (err) { turnsBy[k] = null; } finally { if (pic) pic.close(); }
    return turnsBy[k];
  }

  // The photo, upright, at most PHOTO_MAX pixels on its long side, on a canvas (the decoded picture is closed at once).
  async function photoCanvas(file) {
    let info = null;
    try { info = imageInfo(new Uint8Array(await file.slice(0, 262144).arrayBuffer())); } catch (err) { info = null; }
    const o = info ? info.orientation : 1;
    const swap = n => n >= 5 && n <= 8;
    const scale = info && info.width && info.height ? Math.min(1, PHOTO_MAX / Math.max(info.width, info.height)) : 1;
    let pic = null, used = -1;
    for (let k = 0; k < DECODERS.length && !pic; k++) {
      let width = 0;
      if (k === 0) {
        if (scale >= 1) continue; // decoding smaller only pays for big photos of known size
        // only the width is given, so the picture keeps its shape; it is the upright width if this way turns photos
        width = Math.max(1, Math.round((swap(o) && (await decoderTurns(0)) === true ? info.height : info.width) * scale));
      }
      try { pic = await DECODERS[k](file, width); used = k; } catch (err) { pic = null; }
    }
    if (!pic) return null;
    try {
      // Did the way it was decoded turn it already? A quarter turn shows in the shape; a half turn or a mirror only
      // in that way's probe (if the probe cannot tell, the browser is trusted: a photo is never turned twice).
      let upright = true;
      if (o > 1 && o <= 8) {
        if (swap(o) && info.width !== info.height && pic.width !== pic.height) upright = (pic.height > pic.width) === (info.width > info.height);
        else upright = (await decoderTurns(used)) !== false;
      }
      const turn = upright ? 1 : o; // what is left for the reader to do
      const w = pic.width, h = pic.height;
      const fit = Math.min(1, PHOTO_MAX / Math.max(w, h));
      const dw = Math.max(1, Math.round(w * fit)), dh = Math.max(1, Math.round(h * fit));
      const c = document.createElement('canvas');
      c.width = swap(turn) ? dh : dw;
      c.height = swap(turn) ? dw : dh;
      const g = c.getContext('2d');
      // EXIF orientations 2-8, when the browser did not apply them
      const m = {2: [-1, 0, 0, 1, dw, 0], 3: [-1, 0, 0, -1, dw, dh], 4: [1, 0, 0, -1, 0, dh], 5: [0, 1, 1, 0, 0, 0],
        6: [0, 1, -1, 0, dh, 0], 7: [0, -1, -1, 0, dh, dw], 8: [0, -1, 1, 0, 0, dw]}[turn];
      if (m) g.setTransform(...m);
      g.drawImage(pic.source, 0, 0, dw, dh);
      return c;
    } finally {
      pic.close();
    }
  }

  async function readPhoto(file) {
    const mine = ++session;
    stopCamera();
    state = 'photo';
    el.live.hidden = false;
    el['stage-note'].hidden = true;
    say('Reading the photo…');
    const photo = await photoCanvas(file);
    if (mine !== session) return;
    if (!photo) { say('That file could not be opened as a picture. Try another photo.'); return; }
    // show the photo in place of the camera
    const fit = Math.min(1, 1600 / Math.max(photo.width, photo.height));
    el.still.width = Math.round(photo.width * fit);
    el.still.height = Math.round(photo.height * fit);
    el.still.getContext('2d').drawImage(photo, 0, 0, el.still.width, el.still.height);
    el.still.classList.remove('is-frame');
    el.still.hidden = false;
    el.video.hidden = true;
    const full = {x: 0, y: 0, w: photo.width, h: photo.height};
    let found = null;
    await setupNative();
    if (detector) {
      const codes = await detector.detect(photo).catch(() => []);
      found = bestCode(codes.map(c => ({text: c.rawValue, format: c.format})));
    }
    if (!found) {
      const center = {x: photo.width * 0.2, y: photo.height * 0.2, w: photo.width * 0.6, h: photo.height * 0.6};
      for (const box of [full, center]) {
        const reply = await decodeInWorker(grab(photo, box, PHOTO_MAX), {tryHarder: true, rotate: true});
        if (mine !== session) return;
        found = reply.found ? bestCode([reply.found]) : null;
        if (found) break;
      }
    }
    if (mine !== session) return;
    // a photo is one frame: its read goes into the box, it never runs the lookup by itself
    if (found) return showResult({...found.vin, format: found.format, frames: 1});
    // no barcode: read the printed VIN
    say('No barcode in the photo. Reading the printed text…');
    try {
      let r = null;
      for (const [psm, height] of [[11, 1400], [6, 1100]]) {
        const big = Math.max(photo.width, photo.height);
        const canvas = prepareForText(photo, full, Math.min(height, big) * photo.height / big);
        const read = await recognize(canvas, psm);
        const next = VinText.fromText(read.text, read.symbols);
        if (mine !== session) return;
        if (next && (!r || (next.valid && !r.valid) || (next.confident && !r.confident))) r = next;
        if (r && r.confident) break;
      }
      if (r) return showResult(r);
      say('No VIN found in this photo. Try a closer, sharper photo of the barcode or the VIN line, or type the VIN.');
    } catch (err) {
      if (mine === session) say(ocrError(err));
    } finally {
      photo.width = photo.height = 0;
    }
  }

  // ── the result ──
  // Keep the picture the VIN was read from on screen (a canvas on this page, nothing stored) while the camera is off.
  function freezeFrame(source) {
    const v = el.video;
    const from = source || (v && !v.hidden && v.videoWidth && v.readyState >= 2 ? v : null);
    if (!from) return;
    const w = from.videoWidth || from.width, h = from.videoHeight || from.height;
    if (!w || !h) return;
    const fit = Math.min(1, 1280 / Math.max(w, h));
    el.still.width = Math.round(w * fit);
    el.still.height = Math.round(h * fit);
    try { el.still.getContext('2d').drawImage(from, 0, 0, el.still.width, el.still.height); } catch (err) { return; }
    el.still.classList.add('is-frame');
    el.still.hidden = false;
    v.hidden = true;
  }

  const plural = (n, one, many) => (n === 1 ? one : many);

  // What the result screen says, and whether "Use this VIN" may run the lookup (only VinText.lookupBlock decides).
  function verdict(r) {
    const block = VinText.lookupBlock(r, r.frames || 0);
    const text = r.source === 'text';
    const thing = text ? 'the plate' : 'the car';
    const then = action === 'add' ? 'generate the comparison.' : 'View report.';
    // printed text: what to do comes first, the check digit second (it cannot catch every misread, and J and 1 have
    // the same check value); a maker code that is not known, or a VIN that breaks the North American rules, is said
    if (text) {
      const sub = !r.valid ? 'Check digit does not match.'
        : r.makerKnown === false ? 'Check digit matches, but the maker code (the first three characters) is unknown.'
        : r.plausible === false ? 'Check digit matches, but this does not look like a North American VIN.'
        : 'Check digit matches.';
      return {tone: r.valid && r.plausible !== false ? 'note' : 'warn', sure: false, sub,
        after: (r.valid ? 'Compare it with the plate, then ' : 'Correct the VIN if needed, then ') + then,
        check: 'Read from printed text: check every character against the plate.'};
    }
    if (!r.valid) return {tone: 'warn', sure: false, after: 'Correct the VIN if needed, then ' + then,
      check: 'Check digit does not match. It may be misread, or a VIN from outside North America. Compare it with ' + thing + ' and correct it before you look it up.'};
    const after = 'Compare it with ' + thing + ', then ' + then;
    if (block === '') return {tone: 'ok', sure: true, after: '', check: 'Check digit matches.'};
    if (block === 'one-frame') return {tone: 'note', sure: false, after, check: 'Check digit matches. Read from a photo: ' + after[0].toLowerCase() + after.slice(1)};
    if (block === 'inside-payload') return {tone: 'warn', sure: false, after, check: 'Check digit matches, but this VIN was cut from a longer code. Compare it with the car before you look it up.'};
    if (block === 'no-maker-list') return {tone: 'note', sure: false, after, check: 'Check digit matches. Compare it with the car, then View report.'};
    return {tone: 'warn', sure: false, after, check: 'Check digit matches, but this does not look like a North American VIN. Compare it with the car before you look it up.'};
  }

  function showResult(r, picture) {
    freezeFrame(picture);
    stopCamera();
    session++;
    state = 'result';
    result = r;
    sheet.classList.add('vr-has-result');
    el.live.hidden = true;
    el.result.hidden = false;
    const marked = r.marked || r.corrected || [];
    el.vin.replaceChildren(...[...r.vin].map((ch, i) => {
      const span = document.createElement(marked.includes(i) ? 'mark' : 'span');
      span.textContent = ch;
      return span;
    }));
    const v = verdict(r);
    result.after = v.after;
    el.check.textContent = v.check;
    el.check.className = 'vr-check is-' + v.tone;
    // text reads: the check-digit line (v.sub, first); then the marked characters, the other readings that fit, and the
    // characters as printed
    const more = [];
    const corrected = (r.corrected || []).length, j1 = marked.length - corrected;
    if (corrected && j1) more.push('Marked: changed by the reader, or J and 1, which the check digit cannot tell apart.');
    else if (corrected) more.push(plural(corrected, 'The marked character was changed by the reader.', 'The marked characters were changed by the reader.'));
    else if (j1) more.push(plural(j1, 'The marked character could be J or 1: the check digit cannot tell them apart.', 'The marked characters could be J or 1: the check digit cannot tell them apart.'));
    const likely = r.likely || [];
    if (likely.length) more.push(['Other readings that fit: ', likely.slice(0, 3), likely.length > 3 ? ' and ' + (likely.length - 3) + ' more.' : '.']);
    if (r.asRead) more.push(['As printed it reads ', [r.asRead], '.']);
    // a line is a sentence, or [text, VINs (set in the VIN type), text]
    const lines = more.map(line => {
      const p = document.createElement('p');
      if (typeof line === 'string') { p.textContent = line; return p; }
      p.append(line[0]);
      line[1].forEach((vin, k) => { if (k) p.append(', '); const c = document.createElement('code'); c.textContent = vin; p.append(c); });
      p.append(line[2]);
      return p;
    });
    if (v.sub) {
      const p = document.createElement('p');
      p.className = 'vr-sub';
      p.textContent = v.sub;
      lines.unshift(p);
    }
    el.more.replaceChildren(...lines);
    el.more.hidden = !lines.length;
    const spoken = (v.sub ? [v.sub] : []).concat(more.map(line => (typeof line === 'string' ? line : line[0] + line[1].join(', ') + line[2])));
    // only a read lookupBlock allows runs the lookup; anything else goes into the box to be checked
    el.use.textContent = v.sure ? (action === 'add' ? 'Add this VIN' : 'Use this VIN') : (action === 'add' ? 'Add to the list' : 'Put in the box');
    el.use.dataset.submit = v.sure ? '1' : '';
    say('VIN read: ' + r.vin.split('').join(' ') + '. ' + v.check + (spoken.length ? ' ' + spoken.join(' ') : ''));
    el.use.focus();
  }

  function useResult() {
    if (!result || !target) return close();
    const vin = result.vin, after = result.after;
    const submit = el.use.dataset.submit === '1';
    if (action === 'add') {
      const vins = target.value.trim().toUpperCase().split(/[\s,;]+/).filter(Boolean);
      if (!vins.includes(vin)) vins.push(vin);
      target.value = vins.join('\n');
      target.dispatchEvent(new Event('input', {bubbles: true}));
      close();
      if (after && pageStatus) pageStatus.textContent = after;
      return;
    }
    target.value = vin;
    target.dispatchEvent(new Event('input', {bubbles: true}));
    close();
    if (submit && target.form) { target.form.dispatchEvent(new Event('submit', {cancelable: true})); return; }
    if (target.setSelectionRange) target.setSelectionRange(vin.length, vin.length);
    if (after && pageStatus) pageStatus.textContent = after;
  }

  // imageInfo and bestCode are pure; photoCanvas is exported for the tests (decoding stubbed there)
  window.VinReader = {open, close, imageInfo, bestCode, photoCanvas};
})();
