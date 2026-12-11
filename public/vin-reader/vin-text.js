/* VIN reader: turns what a barcode or the text reader saw into a VIN (public/vin-reader/).
   Runs in the page, in the reader's worker (importScripts) and in node tests (tests/vin-reader.test.mjs).
   No DOM and no network. A VIN whose check digit does not match is never called valid. */
(function (root) {
  'use strict';
  const VALUE = {A:1,B:2,C:3,D:4,E:5,F:6,G:7,H:8,J:1,K:2,L:3,M:4,N:5,P:7,R:9,S:2,T:3,U:4,V:5,W:6,X:7,Y:8,Z:9};
  const WEIGHTS = [8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2];
  const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
  // Letters a VIN never uses: the text reader's O, Q and I can only be 0, 0 and 1.
  const FORCED = {O:'0', Q:'0', I:'1'};

  const value = ch => (ch >= '0' && ch <= '9' ? ch.charCodeAt(0) - 48 : VALUE[ch]);

  /** The check digit (position 9) a 17-character VIN should carry, or null when a character has no value. */
  function checkDigit(vin) {
    vin = String(vin || '').toUpperCase();
    if (vin.length !== 17) return null;
    let sum = 0;
    for (let i = 0; i < 17; i++) {
      const v = value(vin[i]);
      if (v === undefined) return null;
      sum += v * WEIGHTS[i];
    }
    const r = sum % 11;
    return r === 10 ? 'X' : String(r);
  }

  /** {format, check}: the 17 allowed characters, and a matching check digit. */
  function inspect(vin) {
    vin = String(vin || '').toUpperCase();
    const format = VIN_RE.test(vin);
    return {format, check: format && checkDigit(vin) === vin[8]};
  }

  const isValid = vin => inspect(vin).check;

  /* ── Barcodes ──
     Door-frame and registration labels carry the VIN as Code 39, Code 128, Data Matrix, QR or PDF417. Quirks handled:
     lowercase, spaces, a leading "I" (import) on 18-character Code 39 labels, and a VIN inside a longer payload
     (registration PDF417/QR): a 17-character field, or a 17-character piece at either end of a run or right after
     "VIN", whose check digit matches. `whole` says the payload is the VIN and nothing else: only such a read may run
     the lookup by itself (lookupBlock below). */
  function fromBarcode(payload, format) {
    const text = String(payload == null ? '' : payload).toUpperCase();
    const tokens = text.split(/[^A-Z0-9]+/).filter(Boolean);
    const bare = text.replace(/\s+/g, '');
    const onlyVinChars = /^[A-Z0-9\s]*$/.test(text);
    const cands = [];
    if (onlyVinChars && bare.length === 17) cands.push({vin: bare, note: tokens.length > 1 ? 'joined' : '', whole: true, rank: 0});
    // the import "I" is a Code 39 habit; on another symbology the 17 characters after it are not the whole payload
    if (onlyVinChars && bare.length === 18 && bare[0] === 'I') cands.push({vin: bare.slice(1), note: 'import-prefix', whole: !format || format === 'code_39', rank: 0});
    for (const token of tokens) {
      if (token.length === 17) cands.push({vin: token, note: 'inside-payload', whole: false, rank: 1});
      else if (token.length === 18 && token[0] === 'I') cands.push({vin: token.slice(1), note: 'inside-payload', whole: false, rank: 1});
      // inside a longer run only where a VIN can plausibly start or end: the run's ends, or right after "VIN"
      if (token.length > 17) for (let i = 0; i + 17 <= token.length; i++) {
        if (i === 0 || i + 17 === token.length || token.slice(Math.max(0, i - 3), i) === 'VIN') cands.push({vin: token.slice(i, i + 17), note: 'inside-payload', whole: false, rank: 2});
      }
    }
    const good = cands.filter(c => isValid(c.vin)).sort((a, b) => a.rank - b.rank)[0];
    if (good) return {vin: good.vin, valid: true, source: 'barcode', note: good.note, whole: good.whole};
    // Read cleanly but the check digit does not match (a misprint, a misread, or a VIN from outside North America).
    // Only a 17-character field is offered then; a piece cut from a longer run is not.
    const plain = cands.filter(c => c.rank <= 1 && VIN_RE.test(c.vin)).sort((a, b) => a.rank - b.rank)[0];
    if (plain) return {vin: plain.vin, valid: false, source: 'barcode', note: plain.note, whole: plain.whole, reason: 'check-digit'};
    return null;
  }

  /* May a read run the lookup by itself (one tap on "Use this VIN")? A wrong VIN looked up with one tap is the failure
     this guards against, so only a barcode qualifies, and only when all of these hold: the whole payload is the VIN;
     the check digit matches; the maker code (positions 1-3) is a known one; the North American position rules hold
     (rulePenalty 0); there is at least one letter; and the same VIN was read in two frames (a photo is one frame).
     Returns '' when it may, else the first reason it may not. Every other read goes into the box to be checked. */
  function lookupBlock(r, frames) {
    if (!r || r.source !== 'barcode') return 'text';
    if (!r.valid) return 'check-digit';
    if (!r.whole) return 'inside-payload';
    if (!makerCodes) return 'no-maker-list';
    if (!makerCodes.has(r.vin.slice(0, 3))) return 'maker';
    if (rulePenalty(r.vin) > 0) return 'rules';
    if (!/[A-Z]/.test(r.vin)) return 'no-letter';
    if (!(frames >= 2)) return 'one-frame';
    return '';
  }

  /* ── Printed text ──
     Text read from a photo or the camera (windshield plate, door sticker, registration card). The text reader may
     split the VIN with spaces, add a stray character, and mix up characters (O/Q/0, I/1, S/5, B/8, Z/2, G/6, D/0,
     L/T/J/1). Readings are tried and the check digit decides. One wrong character still passes the check digit about
     one time in eleven, and J and 1 have the same check value (the check digit cannot tell them apart), so a text read
     never runs the lookup by itself: the reader shows it with the corrected and the J/1 positions marked and the other
     readings that fit, and the person compares it with the plate. `confident` only ranks readings inside the reader
     (at most one letter-to-digit swap, a known maker code, North American rules kept, no close second reading). */
  // What a character the text reader returned may really be (both characters allowed in a VIN). Reading a digit as
  // a look-alike letter is the common mistake (S for 5, G for 6, L or T for 1: 47 of 52 swaps in the synthetic
  // screen, research notes 2026-12-06), so turning a letter into a digit costs 1 and the other way round 1.6.
  const MIXUPS = {S:'5', B:'8', Z:'2', G:'6', D:'0', L:'1', T:'1', J:'1', 5:'S', 8:'B', 2:'Z', 6:'G', 0:'D'};
  // J and 1 have the same check value; where the rules want a digit (positions 9 and 13-17) a J is taken as 1 almost
  // for free, so the check digit is not left to decide between them there.
  const swapCost = (from, to, i) => (from === 'J' && to === '1' && (i === 8 || i >= 12) ? 0.2 : /[0-9]/.test(to) ? 1 : 1.6);
  const MAX_SWAPS = 2;
  // Positions (0-based) where the North American rules allow both J and 1: not 9 (check digit: a digit or X) and not
  // 13-17 (digits). There a J/1 is marked, because the check digit cannot tell them apart.
  const J1_OPEN = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11];
  let makerCodes = null;

  /** Known world manufacturer identifiers (first three VIN characters), as one string of 3-character codes. */
  function useMakerCodes(list) {
    const set = new Set();
    const text = String(list || '');
    for (let i = 0; i + 3 <= text.length; i += 3) set.add(text.slice(i, i + 3));
    makerCodes = set.size ? set : null;
    return set.size;
  }

  // Pieces of one line that may be the VIN: {raw, pos, rank, note, group}. pos[k] is where raw[k] stands in the line,
  // so the text reader's own doubt about that character can be looked up (fromText).
  function lineCandidates(line) {
    const tokens = [];
    for (const m of line.matchAll(/[A-Z0-9]+/g)) tokens.push({t: m[0], pos: [...m[0]].map((ch, k) => m.index + k)});
    const out = [];
    const add = (raw, pos, rank, note, group) => out.push({raw, pos, rank, note, group: group || ''});
    const piece = (t, pos, rank, note) => {
      if (t.length === 17) add(t, pos, rank, note);
      else if (t.length === 18) {
        // one character too many: every deletion that fits the check digit is a reading in its own right
        add(t.slice(1), pos.slice(1), rank + 1, 'extra-character', t);
        add(t.slice(0, 17), pos.slice(0, 17), rank + 1, 'extra-character', t);
        // one stray character inside (a scratch or rivet read as a letter)
        for (let i = 1; i < 17; i++) add(t.slice(0, i) + t.slice(i + 1), pos.slice(0, i).concat(pos.slice(i + 1)), rank + 3, 'extra-character', t);
      } else if (t.length > 18) for (let i = 0; i + 17 <= t.length; i++) add(t.slice(i, i + 17), pos.slice(i, i + 17), rank + 2, 'inside-text');
    };
    tokens.forEach(k => piece(k.t, k.pos, 0, ''));
    // A "VIN" label in front, read as VN / V1N / VLN (I is not in the reader's alphabet), joined to the number or
    // standing alone: the 17 or 18 characters after it count like a VIN on its own.
    tokens.forEach((k, n) => {
      const label = /^V[1L]?N/.exec(k.t);
      if (!label) return;
      const rest = tokens.slice(n + 1);
      const t = k.t.slice(label[0].length) + rest.map(x => x.t).join('');
      if (t.length === 17 || t.length === 18) piece(t, k.pos.slice(label[0].length).concat(...rest.map(x => x.pos)), 0, 'vin-label');
    });
    // A VIN broken by spaces ("1HGCM 82633 A004352"): the whole line closed up, then windows across the gaps.
    if (tokens.length > 1) {
      const joined = tokens.map(x => x.t).join(''), pos = [].concat(...tokens.map(x => x.pos));
      if (joined.length === 17 || joined.length === 18) piece(joined, pos, 0, 'joined');
      else if (joined.length > 18) {
        const starts = [];
        let at = 0;
        for (const x of tokens) { starts.push(at); at += x.t.length; }
        for (let i = 0; i + 17 <= joined.length; i++) if (starts.some(st => st > i && st < i + 17)) add(joined.slice(i, i + 17), pos.slice(i, i + 17), 2, 'joined');
      }
    }
    return out;
  }

  /* Soft rules for North American VINs: position 9 is a digit or X; position 10 (model year) is never U, Z or 0;
     positions 14-17 are digits (13-17 for cars and light trucks). A reading that breaks them costs more. */
  function rulePenalty(vin) {
    let p = 0;
    if (!/[0-9X]/.test(vin[8])) p += 1;
    if (/[UZ0]/.test(vin[9])) p += 0.5;
    if (!/[0-9]/.test(vin[12])) p += 0.3;
    for (let i = 13; i < 17; i++) if (!/[0-9]/.test(vin[i])) p += 0.6;
    return p;
  }

  /** A VIN that keeps the North American rules and starts with a known maker code (when the list is loaded). */
  function plausible(vin) {
    return rulePenalty(vin) === 0 && (!makerCodes || makerCodes.has(vin.slice(0, 3)));
  }

  /** Readings of one 17-character piece that pass the check digit: {vin, swaps, forced}. */
  function readings(raw) {
    const base = [...raw].map(ch => FORCED[ch] || ch);
    const forced = [];
    [...raw].forEach((ch, i) => { if (FORCED[ch]) forced.push(i); });
    const options = [];
    base.forEach((ch, i) => { for (const alt of MIXUPS[ch] || '') options.push([i, alt]); });
    const found = [];
    const visit = (from, picked) => {
      const chars = base.slice();
      for (const [i, alt] of picked) chars[i] = alt;
      const vin = chars.join('');
      if (isValid(vin)) found.push({vin, swaps: picked.map(p => p[0]), swapCost: picked.reduce((sum, p) => sum + swapCost(base[p[0]], p[1], p[0]), 0), forced});
      if (picked.length >= MAX_SWAPS) return;
      for (let k = from; k < options.length; k++) if (!picked.some(p => p[0] === options[k][0])) visit(k + 1, picked.concat([options[k]]));
    };
    visit(0, []);
    return {base: base.join(''), forced, found};
  }

  /* The text reader's own doubt about a J or a 1 it returned. J and 1 have the same check value, so the check digit
     cannot tell them apart; the text reader's confidence in the character (0-100) can. Measured with the shipped engine
     and model on 4,260 rendered VIN pictures (research notes, fix round 2): a J was read as 1 24 times in 5,759 J's
     (monospace fonts, hard pictures), 21 of them at confidence under 97, while 87% of right 1s read at 97 or more; a 1
     read as J (9 in 8,495) was put right by the maker-code check or came with other mistakes. So a 1 under 97 and a J
     under 85 are doubted: J/1 marks on error-free reads of real VINs drop from 50.5% to 7.6%, and 6 of the 7 misreads
     that a J/1 flip would fix still get the true VIN marked and offered. */
  const J1_DOUBT = {'1': 97, J: 85};
  function j1Doubt(sym, ch) {
    if (!sym || typeof sym.conf !== 'number') return true; // no confidence from the text reader: doubt every J/1
    return sym.conf < J1_DOUBT[ch];
  }

  // symbols: optional, one {conf} (the text reader's confidence, 0-100) per non-space character of text, in order, as the
  // text reader returned them. Lines of text become arrays of the symbol (or null) at each position.
  function symbolLines(lines, symbols) {
    const want = lines.reduce((n, line) => n + line.replace(/\s+/g, '').length, 0);
    if (!Array.isArray(symbols) || symbols.length !== want) return null;
    let k = 0;
    return lines.map(line => [...line].map(ch => (/\s/.test(ch) ? null : symbols[k++] || null)));
  }

  function fromText(text, symbols) {
    const lines = String(text == null ? '' : text).toUpperCase().split(/\r?\n/);
    const syms = symbolLines(lines, symbols);
    const pieces = [];
    lines.forEach((line, n) => lineCandidates(line).forEach(c => pieces.push({...c, line: n})));
    if (!pieces.length) return null;
    const found = [], plain = [];
    for (const piece of pieces) {
      const r = readings(piece.raw);
      if (VIN_RE.test(r.base)) plain.push({vin: r.base, raw: piece.raw, rank: piece.rank, forced: r.forced});
      for (const f of r.found) {
        const known = makerCodes ? makerCodes.has(f.vin.slice(0, 3)) : null;
        const penalty = rulePenalty(f.vin);
        found.push({...f, raw: piece.raw, pos: piece.pos, line: piece.line, rank: piece.rank, note: piece.note, group: piece.group, known, penalty,
          plausible: penalty === 0 && known !== false, cost: piece.rank + f.swapCost + penalty + (known === false ? 1.5 : 0)});
      }
    }
    if (!found.length) {
      // Nothing fits the check digit: offer the plainest 17-character reading, clearly marked as not valid.
      plain.sort((a, b) => a.rank - b.rank);
      const p = plain[0];
      if (!p) return null;
      const corrected = p.forced.slice();
      return {vin: p.vin, valid: false, confident: false, source: 'text', reason: 'check-digit', corrected, marked: corrected.slice(),
        swapped: [], raw: p.raw, alternatives: [], likely: [], asRead: '', plausible: false,
        makerKnown: makerCodes ? makerCodes.has(p.vin.slice(0, 3)) : null};
    }
    // A reading with a known maker code that keeps the North American rules comes first, however it ranks otherwise.
    found.sort((a, b) => (b.plausible - a.plausible) || a.cost - b.cost || a.swaps.length - b.swaps.length);
    const best = found[0];
    // other readings: those nearly as good, and every other deletion from the same 18-character word (only the
    // plausible ones are shown to the person)
    const others = new Map();
    for (const f of found) {
      if (f.vin === best.vin || others.has(f.vin)) continue;
      if (f.cost - best.cost < 1 || (best.group && f.group === best.group)) others.set(f.vin, {vin: f.vin, cost: f.cost, likely: f.plausible});
    }
    // confident (ranking only, never shown): one 17-character word with at most one letter-to-digit swap, or an
    // 18-character word with a stray end character and no swap; known maker code; North American rules kept; no close
    // second reading
    const confident = best.swapCost <= (best.rank === 0 ? 1 : best.rank === 1 ? 0 : -1) && best.plausible && best.known !== false && !others.size;
    const corrected = [...new Set(best.forced.concat(best.swaps))].sort((a, b) => a - b);
    // J and 1: where the text reader was not sure of the character (j1Doubt) and the other one also makes a VIN with a
    // known maker code that keeps the rules, the position is marked and that VIN is another reading.
    const j1 = [];
    for (const i of J1_OPEN) {
      const ch = best.vin[i];
      if ((ch !== 'J' && ch !== '1') || corrected.includes(i)) continue;
      const alt = best.vin.slice(0, i) + (ch === 'J' ? '1' : 'J') + best.vin.slice(i + 1);
      if (!isValid(alt) || !plausible(alt)) continue;
      if (!j1Doubt(syms ? syms[best.line][best.pos[i]] : null, ch)) continue;
      j1.push(i);
      // a J read as 1 is the mistake seen in tests, so a J-for-1 alternative comes first
      if (!others.has(alt)) others.set(alt, {vin: alt, cost: best.cost + (ch === '1' ? 0.01 : 0.02), likely: true});
    }
    const marked = [...new Set(corrected.concat(j1))].sort((a, b) => a - b);
    const ordered = [...others.values()].sort((a, b) => (b.likely - a.likely) || a.cost - b.cost);
    const alternatives = ordered.map(o => o.vin);
    const likely = ordered.filter(o => o.likely).map(o => o.vin);
    // the characters as printed (only O, Q and I settled), when that differs: VINs from outside North America often
    // have no check digit, and a "corrected" reading of one is a different VIN
    const base = readings(best.raw).base;
    const asRead = base !== best.vin && VIN_RE.test(base) ? base : '';
    return {vin: best.vin, valid: true, confident, source: 'text', ambiguous: alternatives.length > 0, alternatives, likely, corrected, marked,
      j1, swapped: best.swaps.slice().sort((a, b) => a - b), raw: best.raw, note: best.note, makerKnown: best.known,
      plausible: best.plausible, asRead};
  }

  const hasMakerCodes = () => !!makerCodes;
  const api = {checkDigit, inspect, isValid, fromBarcode, fromText, lookupBlock, useMakerCodes, hasMakerCodes, rulePenalty, VIN_RE};
  root.VinText = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
