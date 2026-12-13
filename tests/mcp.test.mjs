import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHttpApp } from '../server.mjs';
import { validateVin } from '../lib/validate.mjs';
import { VPIC_DB_FILE } from '../lib/vpic-local.mjs';
import { clearCache, vpicStatus } from '../lib/nhtsa-client.mjs';
import { downloadVpicDb } from '../lib/download-vpic.mjs';

const FORD = '1FTEX1EP4FFD06976';
const ACCORD = '1HGCM82673A000000';

test('vpicStatus reports applied fixes from current and legacy database releases', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vin-mcp-status-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const column of ['reason', 'summary']) {
    const dbFile = path.join(dir, column + '.db');
    const db = new Database(dbFile);
    try {
      db.exec("CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('release', 'sample')");
      db.exec(`CREATE TABLE rule_fix_entry (fix_id TEXT, status TEXT, ${column} TEXT)`);
      db.prepare('INSERT INTO rule_fix_entry VALUES (?, ?, ?)').run('rf-001', 'applied', 'Reviewed correction');
    } finally {
      db.close();
    }
    const status = vpicStatus({ dbFile });
    assert.equal(status.installed, true);
    assert.equal(status.release, 'sample');
    assert.equal(status.rule_fixes_applied, 1);
    assert.deepEqual(status.rule_fixes, [{ id: 'rf-001', status: 'applied', summary: 'Reviewed correction' }]);
  }
});

test('validateVin verifies ISO 3779 checksum, region, WMI and illegal chars offline', () => {
  const ok = validateVin(ACCORD);
  assert.equal(ok.valid, true);
  assert.equal(ok.checksum.valid, true);
  assert.equal(ok.wmi.country, 'United States');
  assert.equal(ok.wmi.manufacturer, 'Honda');
  const bad = validateVin('1HGCM82633A000000');
  assert.equal(bad.valid, false);
  assert.equal(bad.checksum.valid, false);
  assert.equal(validateVin('1HGCM82673A00000I').valid, false);
});

test('local HTTP MCP server lists all 7 tools and executes validate, decode, batch, recalls, status', async t => {
  clearCache();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const s = String(url);
    if (s.startsWith('http://127.0.0.1:')) return realFetch(url, opts);
    if (s.includes('DecodeVinValues/')) {
      return Response.json({
        Results: [{
          VIN: ACCORD, Make: 'HONDA', MakeID: '474', Model: 'Accord', ModelID: '1861', ModelYear: '2003',
          Trim: 'EX-V6', BodyClass: 'Coupe', Doors: '2', VehicleType: 'PASSENGER CAR',
          EngineCylinders: '6', DisplacementL: '3.0', EngineHP: '240', FuelTypePrimary: 'Gasoline',
          TransmissionStyle: 'Automatic', TransmissionSpeeds: '5', DriveType: 'FWD/Front-Wheel Drive',
          PlantCity: 'MARYSVILLE', PlantState: 'OHIO', PlantCountry: 'UNITED STATES (USA)', ErrorCode: '0',
        }],
      });
    }
    if (s.includes('recallsByVehicle')) {
      return Response.json({
        results: [{
          NHTSACampaignNumber: '19V182000', Component: 'AIR BAGS', Summary: 'Air bag inflator may rupture.',
          Consequence: 'Injury risk.', Remedy: 'Dealer will replace inflator.', ReportReceivedDate: '06/03/2019',
        }],
      });
    }
    if (s.includes('complaintsByVehicle')) {
      return Response.json({
        results: [{ odiNumber: 12345, dateComplaintFiled: '01/15/2024', components: 'AIR BAGS', summary: 'Warning light', crash: 'NO', fire: 'NO', numberOfInjuries: 0, numberOfDeaths: 0 }],
      });
    }
    if (s.includes('SafetyRatings/modelyear')) return Response.json({ Results: [{ VehicleId: 99, VehicleDescription: '2003 Honda Accord 2 DR' }] });
    if (s.includes('SafetyRatings/VehicleId')) return Response.json({ Results: [{ OverallRating: '5', OverallFrontCrashRating: '5', OverallSideCrashRating: '4', RolloverRating: '4' }] });
    return realFetch(url, opts);
  };

  const app = createHttpApp({ dbFile: existsSync(VPIC_DB_FILE) ? VPIC_DB_FILE : '/nonexistent/vpic.db' });
  const srv = http.createServer(app);
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;

  t.after(async () => {
    globalThis.fetch = realFetch;
    await new Promise(resolve => srv.close(resolve));
  });

  // Health & static scanner assets
  const health = await (await realFetch(`${base}/health`)).json();
  assert.equal(health.status, 'ok');
  assert.equal((await realFetch(`${base}/`)).status, 200);
  assert.equal((await realFetch(`${base}/vin-scan.js`)).status, 200);
  assert.equal((await realFetch(`${base}/vin-reader/reader.js`)).status, 200);

  // REST endpoint
  const rest = await (await realFetch(`${base}/api/vin/${ACCORD}?offline=1`)).json();
  assert.equal(rest.valid, true);
  assert.equal(rest.vehicle.make, 'HONDA');
  assert.equal(rest.recall_status.reason, 'manufacturer_link_only');

  // MCP Streamable HTTP
  const client = new Client({ name: 'local-test', version: '1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`));
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(x => x.name).sort(), ['batch_decode', 'decode_vin', 'lookup_recalls', 'read_vin_image', 'validate_vin', 'vin_recall_status', 'vpic_status']);

    const val = JSON.parse((await client.callTool({ name: 'validate_vin', arguments: { vin: ACCORD } })).content[0].text);
    assert.equal(val.valid, true);

    const dec = JSON.parse((await client.callTool({ name: 'decode_vin', arguments: { vin: ACCORD, include_safety: true } })).content[0].text);
    assert.equal(dec.vehicle.make, 'HONDA');
    assert.equal(dec.recalls.count, 1);
    assert.equal(dec.complaints.count, 1);
    assert.equal(dec.safety_ratings.rated, true);
    assert.equal(dec.recall_status.open_count, null);

    const offline = JSON.parse((await client.callTool({ name: 'decode_vin', arguments: { vin: ACCORD, include_safety: false } })).content[0].text);
    assert.equal(offline.vehicle.make, 'HONDA');
    assert.equal(offline.recalls, undefined);

    const batch = JSON.parse((await client.callTool({ name: 'batch_decode', arguments: { vins: [ACCORD, FORD] } })).content[0].text);
    assert.equal(batch.length, 2);

    const rs = JSON.parse((await client.callTool({ name: 'vin_recall_status', arguments: { vin: FORD } })).content[0].text);
    assert.equal(rs.maker, 'Ford');
    assert.equal(rs.vin_prefilled, true);
    assert.equal(rs.open_count, null);

    const st = JSON.parse((await client.callTool({ name: 'vpic_status', arguments: {} })).content[0].text);
    assert.equal(typeof st.installed, 'boolean');
  } finally {
    await transport.terminateSession().catch(() => {});
    await client.close();
  }
});

test('downloadVpicDb downloads and decompresses vpic.db.xz atomically', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vin-mcp-dl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sample = path.join(dir, 'sample.bin');
  const sampleXz = path.join(dir, 'sample.bin.xz');
  const payload = Buffer.from('SQLite format 3\0test-vpic-payload');
  writeFileSync(sample, payload);
  execFileSync('python3', ['-c', 'import lzma, sys; open(sys.argv[2],"wb").write(lzma.compress(open(sys.argv[1],"rb").read()))', sample, sampleXz]);
  const xzBytes = readFileSync(sampleXz);

  const srv = http.createServer((req, res) => {
    if (req.url === '/vpic.db.xz') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(xzBytes);
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));

  const outDb = path.join(dir, 'data', 'vpic.db');
  const res = await downloadVpicDb({
    url: `http://127.0.0.1:${srv.address().port}/vpic.db.xz`,
    outFile: outDb,
    log: () => {},
  });
  assert.equal(res.updated, true);
  assert.deepEqual(readFileSync(outDb), payload);
});
