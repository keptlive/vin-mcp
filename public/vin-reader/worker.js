/* VIN reader: barcode worker. The page sends camera frames or a photo as RGBA pixels; this worker looks for a VIN
   barcode and answers with what it read. Pixels stay in this browser: the worker makes no network request after loading
   these three same-origin scripts. */
importScripts('/vin-reader/zxing-vin.min.js?v=676dd1dae424', '/vin-reader/barcode.js?v=e360f535a3f1', '/vin-reader/vin-text.js?v=d7612275db12');

self.onmessage = event => {
  const {id, width, height, buffer, options, check} = event.data || {};
  // May a worker of this site compile WebAssembly? (the text reader needs it; a Content-Security-Policy without
  // 'wasm-unsafe-eval' forbids it). Compiling an empty module answers without loading anything.
  if (check === 'wasm') {
    let ok = false;
    try { ok = !!new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); } catch (err) { ok = false; }
    self.postMessage({id, ok});
    return;
  }
  let found = null, error = null;
  try {
    const lum = VinBarcode.luminance(new Uint8ClampedArray(buffer), width, height);
    found = VinBarcode.decode(lum, width, height, options || {});
    if (found) found.vin = VinText.fromBarcode(found.text);
  } catch (err) {
    error = String(err && err.message || err);
  }
  self.postMessage({id, found, error});
};
