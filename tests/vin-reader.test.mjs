// VIN reader (public/vin-reader/): VIN rules for barcode payloads and printed text, and real barcode decoding with the
// bundled ZXing subset on generated labels (tests/fixtures/vin-reader, made by scripts/vin-reader/make-test-barcodes.mjs).
// Results are compared as strings: never deepEqual DOM nodes here.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync, readdirSync} from 'node:fs';
import {inflateSync} from 'node:zlib';

const dir = new URL('../public/vin-reader/', import.meta.url);
const fixtures = new URL('./fixtures/vin-reader/', import.meta.url);

function load(files) {
  const ctx = {};
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(readFileSync(new URL(f, dir), 'utf8'), ctx, {filename: f});
  return ctx;
}
const plain = load(['vin-text.js']).VinText; // without the maker-code list
const ctx = load(['vin-text.js', 'maker-codes.js', 'zxing-vin.min.js', 'barcode.js']);
const {VinText, VinBarcode} = ctx;

// ── minimal PNG reader (8-bit grey / RGB / RGBA, not interlaced): enough for the generated fixtures ──
function readPng(buf) {
  assert.equal(buf.readUInt32BE(0), 0x89504e47, 'PNG signature');
  let pos = 8, width = 0, height = 0, type = 0, depth = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('latin1', pos + 4, pos + 8), body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; assert.equal(body[12], 0, 'not interlaced'); }
    if (kind === 'IDAT') idat.push(body);
    pos += 12 + len;
  }
  assert.equal(depth, 8);
  const channels = {0: 1, 2: 3, 4: 2, 6: 4}[type];
  const raw = inflateSync(Buffer.concat(idat)), stride = width * channels, px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= channels && y ? px[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a; else if (filter === 2) v += b; else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  const lum = new Uint8ClampedArray(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * channels;
    const [r, g, b2, al] = channels >= 3 ? [px[o], px[o + 1], px[o + 2], channels === 4 ? px[o + 3] : 255] : [px[o], px[o], px[o], channels === 2 ? px[o + 1] : 255];
    lum[i] = 255 - (((255 - ((r * 77 + g * 150 + b2 * 29) >> 8)) * al) / 255); // on white
  }
  return {lum, width, height};
}
const fixture = name => readPng(readFileSync(new URL(name, fixtures)));

// A camera-like frame: the label small in a 1280 x 720 grey scene, tilted, softened, unevenly lit, with seeded noise.
function scene({lum, width, height}, {angle = 4, scale = 0.8, noise = 10, seed = 7} = {}) {
  const W = 1280, H = 720, out = new Uint8ClampedArray(W * H);
  const rad = angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x - W / 2) / scale, dy = (y - H / 2) / scale;
    const sx = cos * dx + sin * dy + width / 2, sy = -sin * dx + cos * dy + height / 2;
    let v = 110 + 35 * Math.sin(x / 290);
    if (sx >= 0 && sy >= 0 && sx < width - 1 && sy < height - 1) {
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0, i = y0 * width + x0;
      v = (lum[i] * (1 - fx) + lum[i + 1] * fx) * (1 - fy) + (lum[i + width] * (1 - fx) + lum[i + width + 1] * fx) * fy;
      v = 30 + v * 0.8;
    }
    out[y * W + x] = v + (rand() - 0.5) * 2 * noise;
  }
  // soften: one 3x3 box blur
  const soft = new Uint8ClampedArray(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    let sum = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) sum += out[(y + j) * W + x + i];
    soft[y * W + x] = sum / 9;
  }
  return {lum: soft, width: W, height: H};
}

// ── the check digit ──
test('check digits of the public example VINs', () => {
  for (const [vin, digit] of [['1FTEX1EP4FFD06976', '4'], ['5J6RS6H82RL008945', '2'], ['1HGCM82633A004352', '3']]) {
    assert.equal(VinText.checkDigit(vin), digit);
    assert.equal(VinText.isValid(vin), true);
  }
  assert.equal(VinText.isValid('1HGCM82633A004353'), false);
  assert.equal(VinText.isValid('1HGCM82633AO04352'), false, 'O is never in a VIN');
  assert.equal(VinText.checkDigit('SHORT'), null);
});

// ── barcode payloads ──
test('barcode payload quirks: import prefix, spaces, lowercase, VIN inside a longer payload', () => {
  const cases = [
    ['I1FTEX1EP4FFD06976', '1FTEX1EP4FFD06976', 'import-prefix', true],
    ['  1hgcm82633a004352 \n', '1HGCM82633A004352', '', true],
    ['@ANSI 636001 REG|ST:NY|VIN:5J6RS6H82RL008945|PLATE:ABC1234', '5J6RS6H82RL008945', 'inside-payload', false],
    ['DOC0042VIN5J6RS6H82RL008945EXP20271231', '5J6RS6H82RL008945', 'inside-payload', false],
    ['1HGCM 82633 A004352', '1HGCM82633A004352', 'joined', true],
  ];
  for (const [payload, vin, note, whole] of cases) {
    const r = VinText.fromBarcode(payload);
    assert.equal(r?.vin, vin, payload);
    assert.equal(r.valid, true, payload);
    assert.equal(r.note, note, payload);
    assert.equal(r.whole, whole, payload);
  }
  // the import "I" is a Code 39 habit: on a QR code the 17 characters after it are not the whole payload
  assert.equal(VinText.fromBarcode('I1FTEX1EP4FFD06976', 'code_39').whole, true);
  assert.equal(VinText.fromBarcode('I1FTEX1EP4FFD06976', 'qr_code').whole, false);
});

test('a barcode VIN whose check digit fails is returned as not valid, never as valid', () => {
  const r = VinText.fromBarcode('1HGCM82633A004353');
  assert.equal(r.vin, '1HGCM82633A004353');
  assert.equal(r.valid, false);
  assert.equal(r.reason, 'check-digit');
  // inside a longer payload a failing 17-character piece is not offered at all (it would be a random slice)
  assert.equal(VinText.fromBarcode('X1HGCM82633A004353X9'), null);
  assert.equal(VinText.fromBarcode('https://example.com/ticket/12345'), null);
  assert.equal(VinText.fromBarcode(''), null);
});

// ── printed text ──
test('text-reader confusions are resolved by the check digit (O/Q->0, I->1, L/T->1, S/5, Z/2, G/6)', () => {
  const confident = [
    ['VIN 1HGCM82633AOO4352', '1HGCM82633A004352', '11,12'],  // O for 0 (O is never in a VIN)
    ['1FTEXIEP4FFDQ6976', '1FTEX1EP4FFD06976', '5,12'],       // I for 1, Q for 0
    ['5J6RS6H82RL008945', '5J6RS6H82RL008945', ''],
    ['1HGCM 82633 A004352', '1HGCM82633A004352', ''],         // split by spaces
    ['LHGCM82633A004352', '1HGCM82633A004352', '0'],          // L for 1
    ['1HGCM8Z633A004352', '1HGCM82633A004352', '6'],          // Z for 2
    ['5J6RS6H82RL008945'.replace('H8', 'HB'), '5J6RS6H82RL008945', '7'], // B for 8
    ['1FTEX1EP4FFD0G976', '1FTEX1EP4FFD06976', '13'],         // G for 6
  ];
  for (const [text, vin, corrected] of confident) {
    const r = VinText.fromText(text);
    assert.equal(r?.vin, vin, text);
    assert.equal(r.valid, true, text);
    assert.equal(r.confident, true, text);
    assert.equal(r.corrected.join(','), corrected, text);
  }
});

test('readings that need more than one swap, or a digit turned into a letter, are offered for checking, not confident', () => {
  for (const text of ['5J6RS6H82RL0089A5', 'WVWZZZ1KZAW000001', '1HGCM8263SA0O4352']) {
    const r = VinText.fromText(text);
    assert.ok(r, text);
    assert.equal(r.confident, false, text);
    if (r.valid) assert.equal(VinText.isValid(r.vin), true, text);
  }
});

test('corrections are reported by position, and a swap that needs a digit read as a letter is not confident', () => {
  const r = VinText.fromText('1HGCM8Z633AOO4352');
  assert.equal(r.vin, '1HGCM82633A004352');
  assert.equal(r.corrected.join(','), '6,11,12');
  assert.equal(r.swapped.join(','), '6');
  // the reader saw 8 where the VIN has B: fixing that turns a digit into a letter, which the reader rarely gets wrong,
  // so the VIN is offered for checking (valid check digit) but not called confident
  const withB = '1HGBM82633A004352';
  const truth = withB.slice(0, 8) + VinText.checkDigit(withB) + withB.slice(9);
  const seen = truth.slice(0, 3) + '8' + truth.slice(4);
  assert.equal(VinText.isValid(seen), false);
  const back = VinText.fromText(seen);
  assert.equal(back.confident, false);
  assert.equal(back.valid, true);
});

test('an invalid reading stays invalid: it is returned with valid=false, never silently fixed', () => {
  const r = VinText.fromText('1FTEX1EP4FFD06977'); // last digit wrong; no allowed swap fits the check digit
  assert.equal(r.vin, '1FTEX1EP4FFD06977');
  assert.equal(r.valid, false);
  assert.equal(r.confident, false);
  assert.equal(r.reason, 'check-digit');
  assert.equal(VinText.fromText('1HGCM82633A0043'), null, 'too short to be a VIN');
  assert.equal(VinText.fromText('no vin here'), null);
  assert.equal(VinText.fromText(''), null);
});

test('the maker-code list: a reading whose first three characters are no known maker code is not confident', () => {
  // without the list the plain reading passes; with it, LFT is unknown and L->1 gives the known 1FT
  const raw = 'LFTEX1EP4FFD06976';
  assert.equal(plain.fromText(raw).vin === '1FTEX1EP4FFD06976' || plain.fromText(raw).valid, true);
  const r = VinText.fromText(raw);
  assert.equal(r.vin, '1FTEX1EP4FFD06976');
  assert.equal(r.makerKnown, true);
  const unknownMaker = VinText.fromText('0AAAA0AA9AA000000');
  assert.ok(!unknownMaker || unknownMaker.confident === false);
});

test('a registration card: the VIN line is found among other text', () => {
  const card = 'STATE OF NEW YORK\nREGISTRATION 2027\nPLATE ABC1234  CLASS PAS\nVIN 5J6RS6H8ZRL008945\nMAKE HOND  YR 2024';
  const r = VinText.fromText(card);
  assert.equal(r.vin, '5J6RS6H82RL008945');
  assert.equal(r.valid, true);
});

test('a "VIN" label in front of the number (read as VN or V1N) is set aside', () => {
  for (const text of ['VN5J6RS6H82 RL008945', 'V1N5J6RS6H82RL008945', 'VN 5J6RS 6H82 RL008945']) {
    const r = VinText.fromText(text);
    assert.equal(r.vin, '5J6RS6H82RL008945', text);
    assert.equal(r.valid, true, text);
    assert.equal(r.confident, true, text);
  }
});

// ── who may run the lookup: VinText.lookupBlock (a wrong VIN looked up with one tap is the failure to prevent) ──
// Seeded generators from the independent review of 6 December 2026 (review1: bc.mjs, euro.mjs, sim.mjs).
const lcg = seed => () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const FORMATS = ['code_39', 'code_128', 'data_matrix', 'qr_code', 'pdf417'];
const templates = readFileSync(new URL('repo-vins.txt', fixtures), 'utf8').split('\n').filter(l => l && !l.startsWith('#'));
const MADE_UP = ['1ZZAB1236C1234567']; // a test VIN of this repo whose maker code does not exist

test('no non-VIN payload runs the lookup: URL hashes, UUIDs, tokens, 17- and 20-digit numbers, UPS 1Z, random codes', () => {
  const rnd = lcg(7);
  const rstr = (alpha, n) => Array.from({length: n}, () => alpha[Math.floor(rnd() * alpha.length)]).join('');
  const HEX = '0123456789abcdef', DIG = '0123456789', UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const gens = {
    urlSha1: () => 'https://example.com/t/' + rstr(HEX, 40),
    urlMd5: () => 'https://example.com/d?id=' + rstr(HEX, 32),
    uuid: () => rstr(HEX, 32),
    uuidDashes: () => [8, 4, 4, 4, 12].map(n => rstr(HEX, n)).join('-'),
    token: () => 'https://x.co/' + rstr('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 22),
    digits20: () => rstr(DIG, 20),
    digits17: () => rstr(DIG, 17),
    alnum17: () => rstr(UP, 17),
    alnum18: () => rstr(UP, 18),
    alnum24: () => rstr(UP, 24),
    ups1z: () => '1Z' + rstr(UP, 6) + rstr(DIG, 10),
  };
  const N = 3000;
  let shownValid = 0;
  for (const [name, g] of Object.entries(gens)) {
    let auto = 0;
    for (let i = 0; i < N; i++) {
      const payload = g();
      for (const format of FORMATS) {
        const r = VinText.fromBarcode(payload, format);
        if (r && r.valid) shownValid++;
        if (r && VinText.lookupBlock(r, 99) === '') auto++;
      }
    }
    assert.equal(auto, 0, name);
  }
  // the sets do produce reads whose check digit matches (13% of URL hashes, 19% of 20-digit numbers): none may look up
  assert.ok(shownValid > 10000, String(shownValid));
});

test('a real VIN as the whole barcode payload runs the lookup from two frames; a photo (one frame) never', () => {
  assert.ok(templates.length >= 50);
  for (const vin of templates) {
    assert.equal(VinText.isValid(vin), true, vin);
    const expectBlock = MADE_UP.includes(vin) ? 'maker' : '';
    for (const [payload, format] of [[vin, 'code_39'], ['I' + vin, 'code_39'], [vin.toLowerCase(), 'qr_code'], [' ' + vin + '\n', 'data_matrix'], [vin, 'pdf417'], [vin, 'code_128']]) {
      const r = VinText.fromBarcode(payload, format);
      assert.equal(r.vin, vin, payload);
      assert.equal(VinText.lookupBlock(r, 2), expectBlock, payload + ' ' + format);
      assert.equal(VinText.lookupBlock(r, 1), expectBlock || 'one-frame', payload + ' one frame');
    }
    // inside a longer payload: never by itself
    assert.equal(VinText.lookupBlock(VinText.fromBarcode('VIN:' + vin, 'qr_code'), 9), 'inside-payload');
    assert.equal(VinText.lookupBlock(VinText.fromBarcode('I' + vin, 'qr_code'), 9), 'inside-payload');
  }
  // random serials on the same templates
  const rnd = lcg(3);
  for (let i = 0; i < 2000; i++) {
    const t = templates[Math.floor(rnd() * templates.length)].split('');
    if (MADE_UP.includes(t.join(''))) continue;
    for (let k = 12; k < 17; k++) t[k] = String(Math.floor(rnd() * 10));
    const v = t.slice(0, 8).join('') + VinText.checkDigit(t.slice(0, 8).join('') + '0' + t.slice(9).join('')) + t.slice(9).join('');
    assert.equal(VinText.lookupBlock(VinText.fromBarcode(v, 'code_39'), 2), '', v);
  }
  // without the maker list nothing runs the lookup
  assert.equal(plain.lookupBlock(plain.fromBarcode('1HGCM82633A004352', 'code_39'), 2), 'no-maker-list');
  // a matching check digit but no letter, or North American rules broken: into the box
  assert.equal(VinText.lookupBlock(VinText.fromBarcode('10112345111123456', 'code_39'), 2), 'no-letter');
  assert.equal(VinText.lookupBlock(VinText.fromBarcode('1HGCM82673A0A4B5C', 'code_39'), 2), 'rules');
});

test('a VIN from outside North America (no matching check digit) never runs the lookup, as a barcode or as text', () => {
  const rnd = lcg(99), pick = a => a[Math.floor(rnd() * a.length)];
  const A = [...'ABCDEFGHJKLMNPRSTUVWXYZ0123456789'], L = [...'ABCDEFGHJKLMNPRSTUVWXYZ'], D = [...'0123456789'];
  const WMI = ['WVW', 'WBA', 'WDD', 'VF1', 'VF3', 'ZFA', 'TMB', 'SAL', 'WF0', 'W0L', 'WAU', 'VSS', 'TMA', 'NMT', 'SB1', 'VNK', 'JMZ', 'WME', 'UU1', 'SJN'];
  const YEAR = [...'ABCDEFGHJKLMNPRSTVWXY123456789'];
  let n = 0, other = 0;
  for (let i = 0; i < 3000; i++) {
    const vin = pick(WMI) + Array.from({length: 5}, () => pick(A)).join('') + pick(A) + pick(YEAR) + pick(L) + Array.from({length: 6}, () => pick(D)).join('');
    if (VinText.isValid(vin)) continue;
    n++;
    for (const format of FORMATS) assert.notEqual(VinText.lookupBlock(VinText.fromBarcode(vin, format), 99), '', vin);
    const t = VinText.fromText(vin);
    assert.equal(VinText.lookupBlock(t, 99), 'text', vin);
    // when the text reader "corrects" it into another VIN, it also says what was printed
    if (t.valid && t.vin !== vin) { other++; assert.equal(t.asRead, vin, vin); }
  }
  assert.ok(n > 2500 && other > 0);
});

test('a text read never runs the lookup, whatever the reading', () => {
  const rnd = lcg(12345), pick = a => a[Math.floor(rnd() * a.length)];
  const OTHER = {3: '85', 8: '360', 5: '63', 6: '58', 0: '89', 9: '08', 1: '7', 7: '1', 4: 'A', A: '4', H: 'NM', N: 'HMW', M: 'NHW', E: 'FB', F: 'EP', P: 'FR', R: 'PK', K: 'XR', X: 'KY', C: 'G', G: 'C'};
  for (let i = 0; i < 1500; i++) {
    const v = pick(templates);
    const k = Math.floor(rnd() * 17), alt = OTHER[v[k]];
    for (const text of [v, v.toLowerCase(), alt ? v.slice(0, k) + pick([...alt]) + v.slice(k + 1) : v, v.slice(0, 5) + ' ' + v.slice(5), 'X' + v]) {
      const r = VinText.fromText(text);
      if (r) assert.equal(VinText.lookupBlock(r, 99), 'text', text);
    }
  }
});

test('J and 1 (same check value): where both make a known, rule-abiding VIN the position is marked and the other is offered', () => {
  for (const [read, truth] of [['1G17JNYK383113250', '1G171NYK383113250'], ['JG11C5SA0GF264740', '1G11C5SA0GF264740'], ['5YJSAJDG6DFP24060', '5YJSA1DG6DFP24060']]) {
    const r = VinText.fromText(read);
    assert.equal(r.valid, true, read);
    assert.equal(VinText.lookupBlock(r, 99), 'text', read);
    const at = [...read].findIndex((ch, i) => ch !== truth[i]);
    assert.ok(r.marked.includes(at), read + ' marks ' + at + ': ' + r.marked.join(','));
    assert.ok(r.likely.includes(truth), read + ' offers ' + truth);
  }
  // a J read as 1 is the mistake measured (a 1 read as J was not), so a 1-to-J reading is offered first
  assert.equal(VinText.fromText('5YJSA1DG6DFP24060').likely[0], '5YJSAJDG6DFP24060');
  // a J where only digits are allowed (positions 13-17) is a 1, and is marked as changed
  const r = VinText.fromText('5YJSA1DG9DFPJ4705');
  assert.equal(r.vin, '5YJSA1DG9DFP14705');
  assert.ok(r.corrected.includes(12));
  // seeded sweep: a single J/1 swap is either read right or the truth is offered and the position marked
  const rnd = lcg(5);
  let wrong = 0, offered = 0;
  for (let i = 0; i < 3000; i++) {
    const v = templates[Math.floor(rnd() * templates.length)];
    if (MADE_UP.includes(v)) continue;
    const at = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11].filter(k => v[k] === 'J' || v[k] === '1');
    if (!at.length) continue;
    const k = at[Math.floor(rnd() * at.length)];
    const read = VinText.fromText(v.slice(0, k) + (v[k] === 'J' ? '1' : 'J') + v.slice(k + 1));
    if (read.vin === v) continue;
    wrong++;
    if (read.likely.includes(v) && read.marked.includes(k)) offered++;
  }
  assert.ok(wrong > 100);
  assert.equal(offered, wrong);
});

// One {conf} per character, as the text reader returns them (sure = 99 unless given for a position).
const confs = (text, at = {}) => [...text.replace(/\s+/g, '')].map((ch, i) => ({conf: at[i] ?? 99}));

test('J/1 marks follow the text reader\'s own confidence: none on sure reads, a doubted 1 is offered as J', () => {
  // error-free reads of real VINs, every character read with confidence: no J/1 mark, no other reading
  let marked = 0, n = 0;
  for (const v of templates) {
    if (MADE_UP.includes(v)) continue;
    const r = VinText.fromText(v, confs(v));
    n++;
    if (r.j1.length || r.likely.length) marked++;
    assert.equal(r.vin, v);
  }
  assert.ok(n >= 50);
  assert.equal(marked, 0);
  // the same reads as plain text (no confidence): every plausible J/1 is doubted, as before
  assert.ok(templates.filter(v => !MADE_UP.includes(v) && VinText.fromText(v).j1.length).length > n / 4);
  // a made-up VIN with an unknown maker code is read as the nearest plausible one, and says what was printed
  assert.equal(VinText.fromText('1ZZAB1236C1234567').asRead, '1ZZAB1236C1234567');
  // a J read as 1 at confidence 90 (under 97): marked, and the true VIN offered first
  const truth = '5YJSAJDG6DFP24060', read = '5YJSA1DG6DFP24060';
  let r = VinText.fromText(read, confs(read, {5: 90}));
  assert.equal(r.vin, read);
  assert.equal(r.j1.join(','), '5');
  assert.equal(r.likely[0], truth);
  assert.equal(VinText.lookupBlock(r, 99), 'text');
  // read at 98 it is not doubted (the check digit cannot tell; the plate check is the guard)
  r = VinText.fromText(read, confs(read, {5: 98}));
  assert.equal(r.j1.length, 0);
  assert.equal(r.likely.length, 0);
  // a J is doubted only under 85: a 1 read as J was not seen in the measurements
  assert.equal(VinText.fromText(truth, confs(truth, {5: 90})).j1.length, 0);
  assert.equal(VinText.fromText(truth, confs(truth, {5: 80})).j1.join(','), '5');
  // confidences that do not line up with the text are ignored: every plausible J/1 is doubted
  assert.equal(VinText.fromText(read, confs(read).slice(1)).j1.join(','), '5');
  // spaces and a VIN label keep the characters lined up with their confidences
  const spaced = 'VIN 5YJSA1 DG6DFP 24060';
  r = VinText.fromText(spaced, confs(spaced, {[3 + 5]: 90}));
  assert.equal(r.vin, read);
  assert.equal(r.j1.join(','), '5');
  r = VinText.fromText(spaced, confs(spaced, {[3 + 6]: 90}));
  assert.equal(r.j1.length, 0);
});

test('printed text: a reading with a known maker code that keeps the North American rules comes first', () => {
  // read "T" and "L" for the 1s: the plainest reading (TFT...) passes the check digit, but its maker code is unknown
  let r = VinText.fromText('TFTEXLEP4FFD06976');
  assert.equal(r.vin, '1FTEX1EP4FFD06976');
  assert.equal(r.plausible, true);
  assert.equal(r.corrected.join(','), '0,5');
  assert.equal(r.asRead, 'TFTEXLEP4FFD06976');
  assert.ok(!r.likely.includes('TFTEXLEP4FFD06976'), 'an implausible reading is not shown');
  // nothing plausible: the reading says so (the result screen names the unknown maker code)
  r = VinText.fromText('XAE4KM7R6HN347194');
  assert.equal(r.vin, 'XAE4KM7R6HN347194');
  assert.equal(r.valid, true);
  assert.equal(r.makerKnown, false);
  assert.equal(r.plausible, false);
  assert.equal(VinText.lookupBlock(r, 99), 'text');
});

test('an 18-character word: every deletion that fits the check digit counts as another reading', () => {
  const r = VinText.fromText('X1HGCM82633A004352');
  assert.equal(r.vin, '1HGCM82633A004352');
  assert.ok(r.alternatives.length > 10, String(r.alternatives.length));
  assert.equal(r.confident, false);
  assert.equal(r.ambiguous, true);
  // and a corrected reading says what was printed
  assert.equal(VinText.fromText('1HGCM8Z633AOO4352').asRead, '1HGCM8Z633A004352');
});

test('photos: size and EXIF orientation come from the file header; of several codes in a picture the VIN is chosen', () => {
  const rctx = {document: {createElement: () => ({getContext: () => ({})})}, addEventListener() {}, VinText};
  rctx.window = rctx;
  vm.createContext(rctx);
  vm.runInContext(readFileSync(new URL('reader.js', dir), 'utf8'), rctx, {filename: 'reader.js'});
  const info = f => JSON.stringify(rctx.VinReader.imageInfo(new Uint8Array(readFileSync(new URL(f, fixtures)))));
  assert.equal(info('orientation-6.jpg'), '{"width":30,"height":20,"orientation":6}');
  assert.equal(info('orientation-3.jpg'), '{"width":30,"height":20,"orientation":3}');
  assert.equal(info('qrcode-1FTEX1EP4FFD06976.png'), '{"width":264,"height":264,"orientation":1}');
  assert.equal(info('size-29x13.gif'), '{"width":29,"height":13,"orientation":1}');
  assert.equal(info('size-31x17.webp'), '{"width":31,"height":17,"orientation":1}');
  assert.equal(JSON.stringify(rctx.VinReader.imageInfo(new Uint8Array([1, 2, 3, 4, 5]))), 'null');
  const best = rctx.VinReader.bestCode([
    {text: 'https://example.com/t/d12ae4a153cebb680356458570443165170e56cd', format: 'qr_code'},
    {text: 'SCAN ME', format: 'code_128'},
    {text: '1HGCM82633A004352', format: 'code_39'},
  ]);
  assert.equal(best.vin.vin, '1HGCM82633A004352');
  assert.equal(best.format, 'code_39');
  assert.equal(best.vin.whole, true);
});

// photoCanvas with the decoders stubbed as different browsers behave: the photo is turned upright exactly once.
async function photoRun(browser, bytes) {
  const drawn = {};
  const rctx = {Blob, atob, VinText, addEventListener() {},
    document: {createElement: () => {
      const c = {width: 0, height: 0, getContext: () => ({setTransform: (...m) => { drawn.transform = m.join(','); }, drawImage: (src, x, y, w, h) => { drawn.draw = w + 'x' + h; }})};
      return c;
    }}};
  rctx.window = rctx;
  vm.createContext(rctx);
  vm.runInContext(readFileSync(new URL('reader.js', dir), 'utf8'), rctx, {filename: 'reader.js'});
  // a decoder: reads the stored size and orientation from the file, then turns (or not) and resizes like the browser
  const decode = async (blob, turns, opts) => {
    const info = rctx.VinReader.imageInfo(new Uint8Array(await blob.arrayBuffer()));
    if (!info) throw new Error('not a picture');
    let w = info.width, h = info.height;
    if (turns && info.orientation >= 5) [w, h] = [h, w];
    if (opts && opts.resizeWidth) { h = Math.round(h * opts.resizeWidth / w); w = opts.resizeWidth; }
    return {width: w, height: h, close() {}};
  };
  const calls = [];
  if (browser.bitmap) {
    rctx.createImageBitmap = async (blob, opts) => {
      calls.push(opts ? Object.keys(opts).join('+') : 'plain');
      const way = opts ? browser.bitmap.options : browser.bitmap.plain;
      if (way === 'throws') throw new TypeError('unsupported');
      if (opts && opts.resizeWidth && browser.bitmap.resize === 'throws') throw new TypeError('unsupported');
      return decode(blob, way === 'turns', opts);
    };
  }
  rctx.FileReader = class { readAsDataURL(blob) { this.blob = blob; this.result = blob; setTimeout(() => this.onload(), 0); } };
  rctx.Image = class {
    set src(blob) { calls.push('img'); decode(blob, browser.img === 'turns').then(d => { this.naturalWidth = d.width; this.naturalHeight = d.height; this.onload(); }, () => this.onerror()); }
    removeAttribute() {}
  };
  const canvas = await rctx.VinReader.photoCanvas(new Blob([bytes], {type: 'image/jpeg'}));
  return {size: canvas ? canvas.width + 'x' + canvas.height : 'none', transform: drawn.transform || '', draw: drawn.draw || '', calls: calls.join(' ')};
}
// a JPEG header with another size in its SOF0 (imageInfo reads only the header)
function resized(bytes, width, height) {
  const b = Uint8Array.from(bytes);
  for (let i = 2; i < b.length - 9; i++) if (b[i] === 0xff && b[i + 1] === 0xc0) { b[i + 5] = height >> 8; b[i + 6] = height & 255; b[i + 7] = width >> 8; b[i + 8] = width & 255; return b; }
  throw new Error('no SOF0');
}

test('photos are turned upright once, whichever way the browser decodes them (EXIF 6 and 3)', async () => {
  const six = readFileSync(new URL('orientation-6.jpg', fixtures)), three = readFileSync(new URL('orientation-3.jpg', fixtures));
  const TURN6 = '0,1,-1,0,20,0', TURN3 = '-1,0,0,-1,30,20';
  // a current browser: every way turns the photo; the reader does not turn it again
  let r = await photoRun({bitmap: {options: 'turns', plain: 'turns'}}, six);
  assert.equal(r.size + ' ' + r.transform, '20x30 ');
  // options accepted but the photo not turned: the reader turns it
  r = await photoRun({bitmap: {options: 'keeps', plain: 'keeps'}}, six);
  assert.equal(r.size + ' ' + r.transform, '20x30 ' + TURN6);
  // older Safari: options refused, the plain call does not turn: the reader turns it once
  r = await photoRun({bitmap: {options: 'throws', plain: 'keeps'}}, six);
  assert.equal(r.size + ' ' + r.transform, '20x30 ' + TURN6);
  // options refused, the plain call turns it: not turned twice
  r = await photoRun({bitmap: {options: 'throws', plain: 'turns'}}, six);
  assert.equal(r.size + ' ' + r.transform, '20x30 ');
  // no createImageBitmap at all: an <img>, probed the same way
  r = await photoRun({img: 'turns'}, six);
  assert.equal(r.size + ' ' + r.transform + ' ' + r.calls.split(' ')[0], '20x30  img');
  r = await photoRun({img: 'keeps'}, six);
  assert.equal(r.size + ' ' + r.transform, '20x30 ' + TURN6);
  // a half turn does not show in the shape: the probe of the way used decides
  assert.equal((await photoRun({bitmap: {options: 'turns', plain: 'turns'}}, three)).transform, '');
  assert.equal((await photoRun({bitmap: {options: 'keeps', plain: 'keeps'}}, three)).transform, TURN3);
  assert.equal((await photoRun({bitmap: {options: 'throws', plain: 'keeps'}}, three)).transform, TURN3);
  assert.equal((await photoRun({bitmap: {options: 'throws', plain: 'turns'}}, three)).transform, '');
  // a big photo is decoded smaller (its upright width), and never drawn larger than 2,000 px
  r = await photoRun({bitmap: {options: 'turns', plain: 'turns'}}, resized(six, 4000, 3000));
  assert.equal(r.size + ' ' + r.transform + ' ' + r.draw, '1500x2000  1500x2000');
  assert.ok(r.calls.includes('imageOrientation+resizeWidth+resizeQuality'), r.calls);
  r = await photoRun({bitmap: {options: 'keeps', plain: 'keeps', resize: 'keeps'}}, resized(six, 4000, 3000));
  assert.equal(r.size + ' ' + r.transform.split(',').slice(0, 4).join(','), '1500x2000 0,1,-1,0');
  r = await photoRun({bitmap: {options: 'turns', plain: 'keeps', resize: 'throws'}}, resized(six, 8000, 6000));
  assert.equal(r.size + ' ' + r.transform, '1500x2000 ');
  // not a picture
  assert.equal((await photoRun({bitmap: {options: 'turns', plain: 'turns'}, img: 'turns'}, new Uint8Array([1, 2, 3]))).size, 'none');
});

test('licence notices ship next to the third-party files, and the notice says what was modified', () => {
  for (const f of ['ocr/tesseract.min.js', 'ocr/worker.min.js']) {
    const ref = readFileSync(new URL(f, dir), 'utf8').match(/please see ([\w.-]+\.LICENSE\.txt)/);
    assert.ok(ref, f + ' points to its notices');
    assert.ok(readFileSync(new URL('ocr/' + ref[1], dir), 'utf8').length > 100, ref[1]);
  }
  const notice = readFileSync(new URL('licenses/NOTICE.txt', dir), 'utf8');
  for (const words of ['zxing-vin.min.js', 'eng-fast-4.0.0-vin1', 'dictionary', 'subset']) assert.ok(notice.includes(words), words);
  const bundled = readFileSync(new URL('licenses/tesseract.js-core-bundled-NOTICES.txt', dir), 'utf8');
  for (const lib of ['Leptonica', 'Independent JPEG Group', 'libpng', 'zlib', 'libtiff', 'libwebp']) assert.ok(bundled.includes(lib), lib);
});

// ── real decoding with the bundled ZXing subset ──
const expected = {
  'code39-1FTEX1EP4FFD06976.png': ['code_39', '1FTEX1EP4FFD06976', true],
  'code39-import-I5J6RS6H82RL008945.png': ['code_39', '5J6RS6H82RL008945', true],
  'code128-1HGCM82633A004352.png': ['code_128', '1HGCM82633A004352', true],
  'datamatrix-5J6RS6H82RL008945.png': ['data_matrix', '5J6RS6H82RL008945', true],
  'qrcode-1FTEX1EP4FFD06976.png': ['qr_code', '1FTEX1EP4FFD06976', true],
  'qrcode-lowercase-1hgcm82633a004352.png': ['qr_code', '1HGCM82633A004352', true],
  'pdf417-registration-1HGCM82633A004352.png': ['pdf417', '1HGCM82633A004352', true],
  'pdf417-5J6RS6H82RL008945.png': ['pdf417', '5J6RS6H82RL008945', true],
  'code39-badcheck-1HGCM82633A004353.png': ['code_39', '1HGCM82633A004353', false],
};

test('every fixture label is a known case', () => {
  assert.equal(readdirSync(fixtures).filter(f => f.endsWith('.png')).sort().join(','), Object.keys(expected).sort().join(','));
});

for (const [file, [format, vin, valid]] of Object.entries(expected)) {
  test(`decodes ${file} (clean label, then a camera-like frame)`, () => {
    const img = fixture(file);
    const clean = VinBarcode.decode(img.lum, img.width, img.height, {});
    assert.equal(clean?.format, format, 'clean format');
    const r = VinText.fromBarcode(clean.text);
    assert.equal(r?.vin, vin);
    assert.equal(r.valid, valid);
    // 2D codes read at any angle; a 1D label must be held roughly level with the guide and big enough that a narrow
    // bar is 2.5+ pixels wide (at 1.7 pixels, scale 0.85, Code 39 and Code 128 fail; checked 6 December 2026)
    const oneD = format === 'code_39' || format === 'code_128';
    const frame = scene(img, {angle: oneD ? 3 : format === 'pdf417' ? 3 : 9, scale: oneD ? 1.6 : format === 'pdf417' ? 1 : 0.85});
    const found = VinBarcode.decode(frame.lum, frame.width, frame.height, {tryHarder: true});
    assert.equal(found?.format, format, 'scene format');
    assert.equal(VinText.fromBarcode(found.text)?.vin, vin, 'scene VIN');
  });
}

test('a 1D label held upright is read after a quarter turn', () => {
  const img = fixture('code39-1FTEX1EP4FFD06976.png');
  const turned = VinBarcode.rotate(img.lum, img.width, img.height);
  assert.equal(VinBarcode.decode(turned.lum, turned.width, turned.height, {}), null, 'not without turning');
  const found = VinBarcode.decode(turned.lum, turned.width, turned.height, {rotate: true});
  assert.equal(VinText.fromBarcode(found?.text)?.vin, '1FTEX1EP4FFD06976');
});

test('the barcode worker answers whether WebAssembly may be compiled, and reads a frame through the same handler', () => {
  const sent = [];
  const self = {postMessage: m => sent.push(m)};
  const wctx = {self, importScripts: () => {}, VinBarcode, VinText, WebAssembly, Uint8ClampedArray, String};
  vm.createContext(wctx);
  vm.runInContext(readFileSync(new URL('worker.js', dir), 'utf8'), wctx, {filename: 'worker.js'});
  self.onmessage({data: {id: 7, check: 'wasm'}});
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, 7);
  assert.equal(sent[0].ok, true);
  const blocked = {...wctx, self: {postMessage: m => sent.push(m)}, WebAssembly: {Module: function () { throw new Error('CSP'); }}};
  vm.createContext(blocked);
  vm.runInContext(readFileSync(new URL('worker.js', dir), 'utf8'), blocked, {filename: 'worker.js'});
  blocked.self.onmessage({data: {id: 8, check: 'wasm'}});
  assert.equal(sent[1].id, 8);
  assert.equal(sent[1].ok, false);
  const w = 64, h = 32, px = new Uint8ClampedArray(w * h * 4).fill(255);
  self.onmessage({data: {id: 9, width: w, height: h, buffer: px.buffer, options: {}}});
  assert.equal(sent[2].id, 9);
  assert.equal(sent[2].found, null);
  assert.equal(sent[2].error, null);
});

test('an empty frame finds nothing', () => {
  const frame = scene({lum: new Uint8ClampedArray(4 * 4).fill(255), width: 4, height: 4});
  assert.equal(VinBarcode.decode(frame.lum, frame.width, frame.height, {tryHarder: true}), null);
});

// ── the page, the loader and the reader's files ──
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
const pub = new URL('../public/', import.meta.url);
const text = file => readFileSync(new URL(file, pub), 'utf8');

test('the local page carries the Scan button and lazy loader without eagerly referencing reader files', () => {
  const html = text('index.html');
  assert.match(html, /id="vin-input"/);
  assert.match(html, /data-vin-scan="vin-input"/);
  assert.match(html, /<script src="\/vin-scan\.js"><\/script>/);
  assert.equal(/\/vin-reader\//.test(html), false, 'no reader file is referenced by the page itself');
});

test('every reader file reference exists with its current ?v= hash; the engine and model sit in versioned folders', () => {
  const digest = file => createHash('sha256').update(readFileSync(new URL(file, pub))).digest('hex').slice(0, 12);
  let seen = 0;
  for (const file of ['vin-scan.js', 'vin-reader/reader.js', 'vin-reader/worker.js']) {
    for (const [, ref, v] of text(file).matchAll(/'(\/vin-reader\/[\w./-]+?)(?:\?v=([0-9a-f]+))?'/g)) {
      assert.ok(existsSync(new URL(ref.slice(1), pub)) || existsSync(new URL(ref.slice(1) + '/eng.traineddata.gz', pub)), ref);
      if (/\/ocr\/(?:tesseract-core|eng)-/.test(ref)) { assert.equal(v, undefined, ref); continue; }
      assert.equal(v, digest(ref.slice(1)), `${file}: ${ref}`);
      seen++;
    }
  }
  assert.ok(seen >= 9, 'references checked: ' + seen);
});

test('the reader sends nothing anywhere: no fetch, beacon or XHR in its own files; Tesseract stays local', () => {
  for (const file of ['vin-scan.js', 'vin-reader/reader.js', 'vin-reader/worker.js', 'vin-reader/barcode.js', 'vin-reader/vin-text.js']) {
    const src = text(file);
    for (const call of ['fetch(', 'sendBeacon', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'indexedDB', 'http://', 'https://']) assert.equal(src.includes(call), false, `${file}: ${call}`);
  }
  const reader = text('vin-reader/reader.js');
  assert.match(reader, /workerBlobURL: false/, 'no blob: worker (CSP)');
  assert.match(reader, /cacheMethod: 'none'/, 'the model is not stored in IndexedDB');
  assert.match(reader, /corePath: FILES\.ocrCore, langPath: FILES\.ocrLang/);
  for (const t of ['stop()', "addEventListener('pagehide'", "'visibilitychange'"]) assert.ok(reader.includes(t), t);
});

test('the loader removes the Scan buttons where nothing could work (no secure context)', () => {
  const buttons = [{hidden: false, dataset: {}, addEventListener() { throw new Error('should not wire'); }}];
  const ctx = {window: {isSecureContext: false, createImageBitmap() {}, Worker() {}}, document: {querySelectorAll: () => buttons, createElement: () => ({getContext() {}})}};
  ctx.window.window = ctx.window;
  vm.createContext(ctx);
  vm.runInContext(`with (window) { ${text('vin-scan.js')} }`, ctx);
  assert.equal(buttons[0].hidden, true);
});
