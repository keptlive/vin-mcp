/* VIN reader: barcode decoding with the bundled ZXing subset (zxing-vin.min.js, global ZXingVin).
   Runs in the reader's worker (worker.js) and in node tests. Input is a grey (luminance) image; no DOM, no network. */
(function (root) {
  'use strict';
  const FORMATS = ['code_39', 'code_128', 'data_matrix', 'qr_code', 'pdf417'];
  let readers = null;

  function getReaders() {
    const z = root.ZXingVin;
    if (!readers) readers = [
      ['code_39', new z.Code39Reader()],
      ['code_128', new z.Code128Reader()],
      ['data_matrix', new z.DataMatrixReader()],
      ['qr_code', new z.QRCodeReader()],
      ['pdf417', new z.PDF417Reader()],
    ];
    return readers;
  }

  /** RGBA pixels (ImageData.data) to one grey byte per pixel. */
  function luminance(rgba, width, height) {
    const out = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    return out;
  }

  /** A quarter turn, for a 1D barcode held upright. */
  function rotate(lum, width, height) {
    const out = new Uint8ClampedArray(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = lum[y * width + x];
    return {lum: out, width: height, height: width};
  }

  function attempt(lum, width, height, kind, tryHarder, formats) {
    const z = root.ZXingVin;
    const source = new z.RGBLuminanceSource(lum, width, height);
    const bitmap = new z.BinaryBitmap(kind === 'global' ? new z.GlobalHistogramBinarizer(source) : new z.HybridBinarizer(source));
    const hints = new Map();
    if (tryHarder) hints.set(z.DecodeHintType.TRY_HARDER, true);
    for (const [name, reader] of getReaders()) {
      if (formats && !formats.includes(name)) continue;
      try {
        const found = reader.decode(bitmap, hints);
        if (found && found.getText()) return {text: found.getText(), format: name};
      } catch (err) {
        // not found / checksum / format errors: try the next reader
      } finally {
        if (reader.reset) reader.reset();
      }
    }
    return null;
  }

  /**
   * Look for a VIN barcode. options: {tryHarder, rotate, binarizers: ['hybrid','global'], formats}.
   * Returns {text, format} or null. The camera loop asks for one quick pass per frame; a still photo for every pass.
   */
  function decode(lum, width, height, options) {
    const o = options || {};
    const kinds = o.binarizers || ['hybrid', 'global'];
    for (const kind of kinds) {
      const found = attempt(lum, width, height, kind, !!o.tryHarder, o.formats);
      if (found) return found;
    }
    if (o.rotate) {
      const r = rotate(lum, width, height);
      for (const kind of kinds) {
        const found = attempt(r.lum, r.width, r.height, kind, !!o.tryHarder, ['code_39', 'code_128']);
        if (found) return found;
      }
    }
    return null;
  }

  const api = {FORMATS, luminance, rotate, decode};
  root.VinBarcode = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
