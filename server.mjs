#!/usr/bin/env node
/**
 * Local VIN MCP Server + On-Device Browser VIN Scanner
 *
 * Modes:
 *   node server.mjs                       -> MCP over stdio (default for Claude Desktop, Cursor, etc.)
 *   node server.mjs --http [--port 3200]  -> Local HTTP server (Streamable HTTP /mcp + REST + VIN scanner UI)
 */
import { readVinImage, imageDescription, imageSchema } from './lib/vin-image.mjs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as z from 'zod/v4';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { validateVin, normalizeVin } from './lib/validate.mjs';
import { decodeVin, batchDecode, getRecalls, getComplaintsSummary, getSafetyRatings, vpicStatus } from './lib/nhtsa-client.mjs';
import { recallStatusFor, InputError } from './lib/recall-links.mjs';
import { ensureVpicDbInBackground } from './lib/download-vpic.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const VERSION = '2.1.0';

function jsonText(obj, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }], ...(isError ? { isError: true } : {}) };
}

/** Create a configured MCP server instance with the local VIN tools. */
export function createMcpServer({ dbFile, allowLive = true } = {}) {
  const server = new McpServer(
    { name: 'vin-mcp', version: VERSION },
    {
      instructions:
        'Local-first VIN decoder backed by NHTSA\'s monthly vPIC database with reviewed rule fixes. ' +
        'Use read_vin_image for a printed VIN photo, validate_vin offline, decode_vin (set include_safety: false for instant offline-only decode), ' +
        'batch_decode for up to 50 VINs, lookup_recalls for NHTSA model-year campaigns, vin_recall_status ' +
        'for official manufacturer & NHTSA recall lookup links, and vpic_status for local DB release & rule fixes. ' +
        'Model-year campaigns are not VIN repair status; unknown is never zero.',
    }
  );

  server.registerTool('read_vin_image', {
    description: imageDescription, inputSchema: imageSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, readVinImage);

  server.registerTool(
    'validate_vin',
    {
      description: 'Validate VIN format, WMI manufacturer/region, model year, and ISO 3779 check digit completely offline.',
      inputSchema: { vin: z.string().describe('17-character VIN') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ vin }) => jsonText(validateVin(vin))
  );

  server.registerTool(
    'decode_vin',
    {
      description:
        'Decode a 17-char VIN locally using our improved NHTSA vPIC database (reviewed rule fixes applied, official NHTSA values preserved beside any fix; falls back to NHTSA vPIC API if DB not installed). Optionally includes NHTSA model-year recalls, complaints summary, crash-test ratings, and official manufacturer/NHTSA recall links (set include_safety: false for instant offline decode).',
      inputSchema: {
        vin: z.string().describe('17-character Vehicle Identification Number'),
        include_safety: z.optional(z.boolean()).describe('Fetch live NHTSA model-year recalls, complaints summary, and safety ratings (default true; false = 100% offline)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ vin, include_safety = true }) => {
      const decoded = await decodeVin(vin, { dbFile, allowLive });
      if (!decoded.valid || !decoded.vehicle) return jsonText(decoded);
      const recall_status = recallStatusFor(decoded.vin, decoded.vehicle.make);
      if (!include_safety || !allowLive || !decoded.vehicle.make || !decoded.vehicle.model || !decoded.vehicle.year) {
        return jsonText({ ...decoded, recall_status });
      }
      const { make, model, year } = decoded.vehicle;
      const [recalls, complaints, safety_ratings] = await Promise.all([
        getRecalls(make, model, year, { trimText: true }),
        getComplaintsSummary(make, model, year),
        getSafetyRatings(make, model, year),
      ]);
      return jsonText({ ...decoded, recalls, complaints, safety_ratings, recall_status });
    }
  );

  server.registerTool(
    'batch_decode',
    {
      description: 'Decode 1Ã¢â‚¬â€œ50 VINs in one call using the local improved NHTSA vPIC database.',
      inputSchema: { vins: z.array(z.string()).min(1).max(50).describe('1Ã¢â‚¬â€œ50 valid VINs') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ vins }) => {
      if (!vins.length || vins.length > 50 || vins.some(v => !validateVin(v).valid)) {
        return jsonText({ error: 'Provide 1Ã¢â‚¬â€œ50 valid VINs (format and checksum)' }, true);
      }
      return jsonText(await batchDecode(vins, { dbFile, allowLive }));
    }
  );

  server.registerTool(
    'lookup_recalls',
    {
      description: 'Look up full NHTSA model-year recall campaigns by VIN or make, model, and year. Model-year campaigns are not VIN repair status.',
      inputSchema: {
        vin: z.optional(z.string()).describe('17-char VIN'),
        make: z.optional(z.string()).describe('Make (e.g. Honda)'),
        model: z.optional(z.string()).describe('Model (e.g. Accord)'),
        year: z.optional(z.number().int()).describe('Model year (e.g. 2018)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ vin, make, model, year }) => {
      if (vin) {
        if (!validateVin(vin).valid) return jsonText({ error: 'Provide a valid 17-character VIN' }, true);
        const decoded = await decodeVin(vin, { dbFile, allowLive });
        if (!decoded.vehicle?.make || !decoded.vehicle?.model || !decoded.vehicle?.year) {
          return jsonText({ error: 'Could not decode make/model/year for this VIN' }, true);
        }
        make = decoded.vehicle.make;
        model = decoded.vehicle.model;
        year = decoded.vehicle.year;
      }
      if (!make || !model || !year) return jsonText({ error: 'Provide a VIN or make, model, and year' }, true);
      return jsonText(await getRecalls(make, model, year));
    }
  );

  server.registerTool(
    'vin_recall_status',
    {
      description: 'Official manufacturer and NHTSA links to check one VIN\'s recall repair status. Does not scrape manufacturers; open_count and completed_count are always null (unknown, never zero).',
      inputSchema: { vin: z.string().describe('17-character VIN') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ vin }) => {
      try { return jsonText(recallStatusFor(vin)); }
      catch (err) { return jsonText({ error: err instanceof InputError ? err.message : 'Invalid VIN' }, true); }
    }
  );

  server.registerTool(
    'vpic_status',
    {
      description: 'Inspect the installed local NHTSA vPIC database release, build timestamp, and active reviewed rule fixes.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => jsonText(vpicStatus({ dbFile }))
  );

  return server;
}

/** Create the local Express HTTP app (MCP Streamable HTTP + REST API + Browser VIN Scanner UI). */
export function createHttpApp({ dbFile, allowLive = true } = {}) {
  const app = express();
  app.use('/mcp', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '100kb' }));

  const sessions = new Map();
  const SESSION_TTL = 30 * 60_000;
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [id, s] of sessions) {
      if (now > s.expires) {
        sessions.delete(id);
        void s.server.close().catch(() => {});
      }
    }
  }, 60_000);
  cleanup.unref();

  app.post('/mcp', async (req, res) => {
    const sid = req.headers['mcp-session-id'];
    let session;
    let isNew = false;
    if (sid) {
      session = sessions.get(sid);
      if (!session) return res.status(404).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Session not found or expired' } });
      session.expires = Date.now() + SESSION_TTL;
    } else {
      const mcp = createMcpServer({ dbFile, allowLive });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID() });
      await mcp.connect(transport);
      transport.onclose = () => {
        const id = [...sessions.entries()].find(([, v]) => v.transport === transport)?.[0];
        if (id) sessions.delete(id);
      };
      session = { server: mcp, transport, expires: Date.now() + SESSION_TTL };
      isNew = true;
    }
    let registered = false;
    try {
      await session.transport.handleRequest(req, res, req.body);
      const newSid = res.getHeader('mcp-session-id');
      if (newSid && !sessions.has(newSid)) {
        sessions.set(newSid, session);
        registered = true;
      }
    } finally {
      if (isNew && !registered) void session.server.close().catch(() => {});
    }
  });

  app.get('/mcp', (_req, res) => {
    res.setHeader('Allow', 'POST, DELETE');
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' } });
  });

  app.delete('/mcp', async (req, res) => {
    const sid = req.headers['mcp-session-id'];
    const session = sid && sessions.get(sid);
    if (session) {
      sessions.delete(sid);
      try { await session.transport.handleRequest(req, res); }
      finally { void session.server.close().catch(() => {}); }
    } else {
      res.status(404).json({ error: 'Session not found' });
    }
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', name: 'vin-mcp', version: VERSION, vpic: vpicStatus({ dbFile }) });
  });

  app.get('/api/vin/:vin', async (req, res) => {
    const vin = normalizeVin(req.params.vin);
    if (!validateVin(vin).valid) return res.status(400).json({ error: 'Provide a valid 17-character VIN (format and checksum)' });
    try {
      const includeSafety = req.query.safety !== '0' && req.query.offline !== '1';
      const decoded = await decodeVin(vin, { dbFile, allowLive });
      if (!decoded.vehicle) return res.json(decoded);
      const recall_status = recallStatusFor(vin, decoded.vehicle.make);
      if (!includeSafety || !allowLive) return res.json({ ...decoded, recall_status });
      const { make, model, year } = decoded.vehicle;
      const [recalls, complaints, safety_ratings] = await Promise.all([
        getRecalls(make, model, year, { trimText: true }),
        getComplaintsSummary(make, model, year),
        getSafetyRatings(make, model, year),
      ]);
      res.json({ ...decoded, recalls, complaints, safety_ratings, recall_status });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Decode failed' });
    }
  });

  app.use(express.static(path.join(__dirname, 'public')));
  return app;
}

// Run when executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // Automatically download our improved monthly NHTSA vPIC DB on first run (and refresh monthly) in the background.
  ensureVpicDbInBackground();
  const args = process.argv.slice(2);
  if (args.includes('--http')) {
    const portIdx = args.indexOf('--port');
    const port = portIdx > -1 ? Number(args[portIdx + 1]) : Number(process.env.PORT || 3200);
    const host = process.env.HOST || '127.0.0.1';
    const app = createHttpApp();
    app.listen(port, host, () => {
      console.error(`vin-mcp v${VERSION} listening on http://${host}:${port}`);
      console.error(`  VIN Scanner UI: http://${host}:${port}/`);
      console.error(`  MCP endpoint:   http://${host}:${port}/mcp`);
      console.error(`  Local vPIC DB:  ${vpicStatus().installed ? `installed (${vpicStatus().release}, ${vpicStatus().rule_fixes_applied} rule fixes)` : 'not installed (using live NHTSA API fallback)'}`);
    });
  } else {
    const server = createMcpServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
  }
}
