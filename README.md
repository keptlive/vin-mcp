# vin-mcp

[![VIN MCP on Glama](https://glama.ai/mcp/servers/keptlive/vin-mcp/badges/score.svg)](https://glama.ai/mcp/servers/keptlive/vin-mcp) [![Listed on Best MCP](https://bestmcp.it/badge/github/keptlive/vin-mcp.svg)](https://bestmcp.it/developer-tools/vin-mcp/?utm_source=github&utm_medium=readme_badge&utm_campaign=badge)

Read a printed VIN from a label photo over MCP, scan it in the browser, or enter the VIN directly. Decode it on your machine using a monthly NHTSA vPIC SQLite database with **26 documented rule corrections**. Each correction retains the original NHTSA value for comparison.

The local edition runs over stdio or HTTP without an account, API key or tracking. After the database download, set `include_safety: false` to decode specifications offline. Optional safety lookups use NHTSA. For a used-car purchase, the [hosted MCP.vin report](https://mcp.vin/) combines the vehicle specifications with model-year recall campaigns and comparable dealer asking prices from its own listings index.

## Why this project

1. **Improved NHTSA vPIC database** — Reproduces NHTSA's official vPIC decoder locally in SQLite for sub-millisecond offline VIN decoding, with **26 reviewed, evidence-backed rule fixes** ([`data-src/vpic-rule-fixes.jsonl`](data-src/vpic-rule-fixes.jsonl), readable diff in [`docs/vpic-rule-fixes.md`](docs/vpic-rule-fixes.md)). Every fix is transparent: NHTSA's official decoded value is always preserved alongside the corrected value.
2. **Automatic monthly database downloads** — NHTSA publishes standalone vPIC updates every month. A scheduled GitHub Action builds and verifies the new SQLite database with our rule fixes and publishes `vpic.db.xz` to GitHub Releases. On first run (and monthly thereafter), the local server **automatically downloads the latest improved database** in the background (or run `npm run download-db` / `npm run build-db` manually; set `VPIC_AUTO_DOWNLOAD=0` to disable).
3. **Local on-device VIN scanner** — Includes a zero-backend browser VIN scanner (`public/vin-reader/`) combining barcode decoding (ZXing) and printed-text OCR (Tesseract WASM) with WMI maker-code and ISO 3779 check-digit/look-alike verification. Camera frames and photos never leave the browser.

## Quick start

Requires **Node.js 22+** (and Python 3 if building from NHTSA's raw dump).

```bash
git clone https://github.com/keptlive/vin-mcp.git
cd vin-mcp
npm install
```

On first launch, `server.mjs` automatically downloads the latest prebuilt `vpic.db.xz` (~15 MB) from our GitHub Releases into `data/vpic.db` while falling back to NHTSA's live API until the download completes. You can also pre-fetch it anytime:

```bash
npm run download-db
```

### Run as an MCP server (stdio — Claude Desktop, Cursor, VS Code)

```json
{
  "mcpServers": {
    "vin-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/vin-mcp/server.mjs"]
    }
  }
}
```

In VS Code, the block above uses the portable Copilot format for a workspace-root `.mcp.json`. If you use the editor-managed `.vscode/mcp.json` instead, add this entry under `servers`:

```json
{
  "servers": {
    "vin-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/vin-mcp/server.mjs"]
    }
  }
}
```

To check the local install, run `npm run download-db` in the cloned repository. In your MCP client, call `vpic_status` to see the installed release and applied corrections. Then call `decode_vin` with `{"vin":"1HGCM82633A004352","include_safety":false}`. The local database returns a 2003 Honda Accord.

### Run locally with HTTP + Browser VIN Scanner

```bash
npm start
# Scanner & decoder UI: http://127.0.0.1:3200/
# Streamable HTTP MCP:  http://127.0.0.1:3200/mcp
```

## MCP tools

| Tool | Description |
|---|---|
| `read_vin_image` | Read a printed VIN from a label photo using local OCR |
| `validate_vin` | Offline ISO 3779 check digit, WMI manufacturer/region, and model-year validation |
| `decode_vin` | Local improved vPIC decode (+ optional live NHTSA recalls, complaints summary, 5-star ratings; pass `include_safety: false` for 100% offline decode) |
| `batch_decode` | Decode 1–50 VINs in one call |
| `lookup_recalls` | Full NHTSA model-year recall campaigns by VIN or make/model/year (not VIN repair status) |
| `vin_recall_status` | Official manufacturer and NHTSA links to check a VIN's recall repairs (never scrapes makers; unknown is never zero) |
| `vpic_status` | Installed local NHTSA vPIC release date and active reviewed rule fixes |

## Monthly database refresh

- **Fast install (prebuilt from GitHub Releases):**
  ```bash
  npm run download-db
  ```
- **Build directly from NHTSA's monthly standalone vPIC dump:**
  ```bash
  npm run build-db
  # Or pin a specific NHTSA release:
  node scripts/build-vpic.mjs --release 2026_11
  ```
- **Verify all reviewed rule fixes against your local `data/vpic.db`:**
  ```bash
  npm run check-fixes
  ```

## Development & tests

```bash
npm test
```

## Disclaimer & License

Independent open-source project, not affiliated with or endorsed by NHTSA or any vehicle manufacturer. Model-year recall campaigns are not individual VIN repair history.

MIT License — see [`LICENSE`](LICENSE). Third-party scanner licenses are in [`public/vin-reader/licenses/`](public/vin-reader/licenses/).


### Read a VIN from a photo over MCP

Send a close crop of the printed VIN on a windshield plate or door label, as JPEG or PNG (up to 700 KiB and 16 megapixels). This tool uses Python 3, Pillow, Tesseract and its English language data on the server. On Debian or Ubuntu, install `python3-pil tesseract-ocr tesseract-ocr-eng`. The photo is sent to the MCP server you selected. Local stdio keeps it on your machine. The reader uses memory and does not call a vision service.

```js
import { readFile } from 'node:fs/promises';
const photo = await readFile('vin-label.jpg');
const result = await client.callTool({
  name: 'read_vin_image',
  arguments: { image_base64: photo.toString('base64') },
});
const reading = JSON.parse(result.content[0].text);
```

Compare the returned VIN to the plate before calling `decode_vin`. Several readings or an unreadable plate return a null VIN and a request to crop or retry. The tool checks the North American check digit. For a hosted report with model-year recall campaigns and comparable dealer asking prices, connect to [MCP.vin](https://mcp.vin/).
