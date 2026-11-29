#!/usr/bin/env node
/**
 * Decode the VINs of the price service's dealer listings with mcp.vin's local vPIC decoder, so the price service can
 * match a decoded vehicle to listings by the same decoded make, model and series instead of the dealer's own model
 * text ("Silverado" + series 1500 is the dealer's "Silverado 1500"; vPIC "Supra" is the dealer's "GR Supra").
 *
 * Run by the market.db build on the storage server (mcp-vin-inventory market/build_market.py) after it has written the
 * comps table, from /opt/vin-mcp-builder/scripts/ with that directory's node_modules. Local only: no network call.
 *
 * Listings are decoded by VIN descriptor: positions 1-8 and 10-11 (decoded as the first 11 characters; the check digit
 * and serial number do not change what vPIC decodes for most makers), or positions 1-8 and 10-14 (decoded as the first
 * 14) when vPIC reads further: a WMI whose third character is 9 (a small maker: its code continues in positions 12-14)
 * and, chosen by the market.db build after a first run, a descriptor whose 11-character decode is blank (Isuzu-built
 * chassis cabs, 54D and JAL, among others). MEASURED in docs/model-names.md ("Price comparison: listing decodes").
 * 1.7 million listings share about 55,000 descriptors, so the cache holds one row per descriptor and the vPIC release
 * that decoded it. A run decodes the descriptors that are new or were decoded by an older release, most listed first,
 * until --max-seconds.
 *
 * Usage: node scripts/market-decode.mjs --market <market.db being built> --cache <descriptor cache .db>
 *          (--vpic <vpic.db> | --manifest <publish dir>/vpic.json) [--max-seconds 600]
 * Prints one JSON line: {release, descriptors, decoded, failed, left, seconds, long_descriptors: true}. Exit 0 also when
 * time ran out. `long_descriptors` tells the build that this decoder reads 13-character descriptors (positions 1-8 and
 * 10-14) by 14 characters; an older decoder does not say so, and the build then keeps every descriptor short.
 */
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { decodeLocal } from '../lib/vpic-local.mjs';
import { parseDecodedResult } from '../lib/vpic-parse.mjs';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
/** A listing VIN's descriptor: positions 1-8 and 10-11, or 1-8 and 10-14 for a WMI with 9 as its third character. */
export const descriptorOf = vin => (VIN_RE.test(vin || '') ? (vin[2] === '9' ? longDescriptorOf(vin) : vin.slice(0, 8) + vin.slice(9, 11)) : null);
/** Positions 1-8 and 10-14: for a WMI with 9 as third character, and for a descriptor whose short decode is blank. */
export const longDescriptorOf = vin => (VIN_RE.test(vin || '') ? vin.slice(0, 8) + vin.slice(9, 14) : null);
/** How many VIN characters a descriptor is decoded by: 14 for a long (13-character) one, else 11. */
export const decodeLength = vd => (String(vd || '').length === 13 ? 14 : 11);

/** Cache table: one decode per VIN descriptor and the release that made it. */
export function openCache(file) {
  const db = new Database(file);
  db.pragma('journal_mode = DELETE');
  db.exec(`CREATE TABLE IF NOT EXISTS decodes (
    vd TEXT PRIMARY KEY, release TEXT NOT NULL, ok INTEGER NOT NULL,
    year INTEGER, make TEXT, model TEXT, series TEXT, series2 TEXT, trim TEXT, trim2 TEXT,
    body TEXT, cab TEXT, drive TEXT, fuel TEXT, vtype TEXT, decoded_at TEXT NOT NULL) WITHOUT ROWID`);
  return db;
}

/** One listing VIN's decode by its first `length` characters as a cache row (ok = 0 when vPIC gives no make, model or year). */
export function decodeRow(vin, vpicFile, length = 11) {
  const local = decodeLocal(vin.slice(0, length), { file: vpicFile });
  if (!local?.available) return { release: local?.release ?? null, ok: 0 };
  const p = parseDecodedResult(local.values || {}), raw = local.values || {};
  const v = p.vehicle;
  const t = x => (x == null || String(x).trim() === '' ? null : String(x).trim());
  return {
    release: local.release, ok: v.year && v.make && v.model ? 1 : 0, year: v.year ?? null, make: t(v.make), model: t(v.model),
    series: t(raw.Series), series2: t(raw.Series2), trim: t(v.trim), trim2: t(raw.Trim2), body: t(v.body_class),
    cab: t(raw.BodyCabType), drive: t(p.transmission?.drive_type), fuel: t(p.engine?.fuel_type), vtype: t(v.vehicle_type),
  };
}

export function vpicFromManifest(manifest) {
  const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (!m.file || !/^vpic\.[0-9a-f]{12}\.db$/.test(m.file)) throw new Error(`manifest ${manifest} names no vpic file`);
  return path.join(path.dirname(manifest), m.file);
}

export function run({ market, cache, vpic, maxSeconds = 600, now = () => Date.now() }) {
  const t0 = now();
  const probe = decodeLocal('1HGCM82633A', { file: vpic });
  if (!probe?.available || !probe.release) throw new Error(`vPIC copy ${vpic} is not readable: ${probe?.reason || 'unknown'}`);
  const release = probe.release;
  const mdb = new Database(market, { readonly: true, fileMustExist: true });
  const listed = mdb.prepare(`SELECT vd, min(vin) AS vin, count(*) AS n FROM comps WHERE vd IS NOT NULL GROUP BY vd ORDER BY n DESC`).all();
  mdb.close();
  const cdb = openCache(cache);
  const have = new Map(cdb.prepare('SELECT vd, release FROM decodes').all().map(r => [r.vd, r.release]));
  // New descriptors first, then those an older release decoded; within each, the most listed first.
  const todo = [...listed.filter(r => !have.has(r.vd)), ...listed.filter(r => have.has(r.vd) && have.get(r.vd) !== release)];
  const put = cdb.prepare(`INSERT OR REPLACE INTO decodes VALUES (@vd, @release, @ok, @year, @make, @model, @series, @series2, @trim, @trim2,
    @body, @cab, @drive, @fuel, @vtype, @decoded_at)`);
  const blank = { year: null, make: null, model: null, series: null, series2: null, trim: null, trim2: null, body: null, cab: null, drive: null, fuel: null, vtype: null };
  let decoded = 0, failed = 0, i = 0;
  const stamp = new Date(t0).toISOString();
  while (i < todo.length && (now() - t0) / 1000 < maxSeconds) {
    const batch = todo.slice(i, i + 500);
    i += batch.length;
    cdb.transaction(() => {
      for (const r of batch) {
        const row = { ...blank, ...decodeRow(r.vin, vpic, decodeLength(r.vd)), vd: r.vd, decoded_at: stamp };
        row.release ??= release;
        put.run(row);
        decoded++;
        if (!row.ok) failed++;
      }
    })();
  }
  cdb.close();
  return { release, descriptors: listed.length, decoded, failed, left: todo.length - i, seconds: Math.round((now() - t0) / 1000), long_descriptors: true };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const args = process.argv.slice(2);
  const arg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  try {
    const vpic = arg('--vpic') || (arg('--manifest') ? vpicFromManifest(arg('--manifest')) : null);
    if (!arg('--market') || !arg('--cache') || !vpic) throw new Error('usage: --market <db> --cache <db> (--vpic <db> | --manifest <vpic.json>) [--max-seconds N]');
    const out = run({ market: arg('--market'), cache: arg('--cache'), vpic, maxSeconds: Number(arg('--max-seconds') || 600) });
    console.log(JSON.stringify(out));
  } catch (err) {
    console.error(`market-decode: ${err.message}`);
    process.exit(1);
  }
}
