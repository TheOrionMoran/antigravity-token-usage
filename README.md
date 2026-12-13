# antigravity-token-usage

Local MCP App plugin for Google Antigravity that tracks daily, weekly, and per-model token usage directly in the sidebar and side pane.

Antigravity already writes exact `input_tokens`, `cache_read_tokens`, and `output_tokens` counts for every model step into local `transcript.jsonl` files, but doesn't expose a historical breakdown in the UI. This plugin scans those logs locally and renders a dashboard inside Antigravity.

## What it shows

- **Today / This week (Mon–Sun) / Last 7d / Last 30d** totals and call counts
- **All vs. Uncached** toggle (`input + output + cache_read` vs. `input + output`) with cache hit rate
- **Daily stacked bar chart** (7 / 14 / 30 days) split by input, output, and cache reads
- **Per-model** and **top conversations** breakdown
- Automatic light/dark theme sync with Antigravity

Everything runs locally over stdio. No network requests, no external CDNs, no telemetry.

## Install

Requires Node.js 20+.

```bash
git clone https://github.com/OrionMoran/antigravity-token-usage.git
cd antigravity-token-usage
npm install
npm run build:ui
npm run link:plugin
```

`npm run link:plugin` creates a junction (Windows) or symlink (macOS/Linux) at `~/.gemini/config/plugins/token-usage` pointing to your local checkout.

After linking, reload or restart Antigravity. The dashboard will be available in:
- the left sidebar (`global` view)
- the side pane `+` menu (`aux_pane`)
- chat, via the `get_token_usage` tool

## How it works

1. `server/scanner.mjs` reads `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl`. Each file is cached in memory by `(mtimeMs, size)` so refreshes only re-parse active transcripts.
2. `server/index.mjs` runs a stdio MCP server exposing:
   - `ui://token-usage/app.html` (`text/html;profile=mcp-app`)
   - `get_token_usage` — entrypoint tool for sidebar/pane/chat
   - `refresh_token_usage` — app-only tool (`visibility: ["app"]`) used by the UI
3. `ui/build.mjs` bundles `ui/app.js` (with `@modelcontextprotocol/ext-apps`) via esbuild and inlines it into `dist/app.html` so it satisfies Antigravity's `default-src 'none'` iframe CSP.

## Development

```bash
npm run build:ui   # rebuild dist/app.html (reopen the tab in Antigravity to see changes)
npm test           # run node:test suite
npm run dev:scan   # print current token summary to stdout
```

Changes under `server/` require restarting the `token-usage_stats` server from Antigravity's MCP Servers settings (or restarting the app).

### Environment overrides

- `ANTIGRAVITY_BRAIN_DIR` — custom path to the `brain/` directory (used by tests)
- `TOKEN_USAGE_APP_HTML` — custom path to `app.html`

## License

MIT
