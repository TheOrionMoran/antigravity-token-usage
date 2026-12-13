# antigravity-token-usage

**English** | [Русский](README.ru.md)

Local MCP App plugin for Google Antigravity that tracks 5-hour and weekly quota usage, model breakdown, daily activity, and top conversations — with live remaining quota percentages directly in the left sidebar.

Antigravity writes exact `input_tokens`, `cache_read_tokens`, `output_tokens`, and `thinking_tokens` counts for every model step into local `transcript.jsonl` files, but doesn't expose historical analytics in the UI. This plugin scans those logs locally and renders a native Aero Glass dashboard inside Antigravity.

## Features

- **Live sidebar quota indicator** — displays remaining 5h and 7d percentages directly in the left sidebar item (e.g. `Токены · 5ч 62% · 7д 85%`) and refreshes automatically via `notifications/tools/list_changed`.
- **5h & Weekly quota cards (Gemini Models)** — tracks remaining quota and reset timers with separate model pools (`Gemini` vs. `Claude / GPT`).
- **3 counting modes** — **Quota** (`input + 5×output + 0.1×cache_read`, default), **All** (`input + output + cache_read`), and **Uncached** (`input + output`).
- **IDE calibration** — match Antigravity's native *View Usage* widget by entering `% left` and reset times (e.g. `6d 15h` / `2h 26m`). Anchored windows exclude pre-reset usage and auto-roll over after reset.
- **Per-model distribution** — segmented bar + breakdown with share %, call counts, average per call, cache ratio, and 5h badge.
- **Daily bar chart & Top conversations** — 7 / 14 / 30-day selector, daily average, hover tooltips, and silent 15-second auto-refresh.

Everything runs locally over stdio. No network requests, no external CDNs, no telemetry.

## Install

Requires Node.js 20+.

```bash
git clone https://github.com/TheOrionMoran/antigravity-token-usage.git
cd antigravity-token-usage
npm install
npm run build:ui
npm run link:plugin
```

`npm run link:plugin` installs the plugin into `~/.gemini/config/plugins/token-usage`:
- **Windows:** creates a lightweight dev-proxy plugin directory pointing `mcp_config.json` directly to your local checkout (Antigravity on Windows skips directory junctions).
- **macOS / Linux:** creates a directory symlink to your local checkout.

After linking, reload the plugin in **Plugins** (or restart Antigravity). The dashboard will be available in:
- the left sidebar (`global` entrypoint with live `%` title)
- chat, via the `get_token_usage` tool

## Calibration with Antigravity IDE

Because Antigravity does not expose a public plugin API for server-side quotas, the plugin estimates quota from local transcripts. To align percentages with Antigravity's **View Usage** widget:

1. Open the **Токены** page from the left sidebar.
2. Click **Калибровать → По % из IDE**.
3. Enter the **Weekly** and **5h** `% left` values and their reset timers (e.g. `6d 15h`, `2h 26m`) from **View Usage (Gemini Models)** and click **Применить**.

Settings are saved locally to `~/.gemini/antigravity/token-usage-settings.json`.

## How it works

1. `server/scanner.mjs` reads `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl`. Each file is cached in memory by `(mtimeMs, size)` so refreshes only re-parse active transcripts.
2. `server/settings.mjs` persists calibrated limits, counting mode (`weighted` / `all` / `uncached`), and anchored reset timestamps (`reset5hAt`, `resetWeeklyAt`).
3. `server/index.mjs` runs a stdio MCP server exposing:
   - `ui://token-usage/app.html` (`text/html;profile=mcp-app`)
   - `get_token_usage` — entrypoint tool for the left sidebar (`global`) and chat
   - `refresh_token_usage` — app-only tool (`visibility: ["app"]`) for UI refresh
   - `save_token_limits` — app-only tool (`visibility: ["app"]`) for limit & window calibration
4. `ui/build.mjs` bundles `ui/app.js` (with `@modelcontextprotocol/ext-apps`) via esbuild and inlines it into `dist/app.html` so it satisfies Antigravity's `default-src 'none'` iframe CSP.

## Development

```bash
npm run build:ui   # rebuild dist/app.html
npm run dev:ui     # watch ui/ and rebuild dist/app.html automatically
npm test           # run node:test suite
npm run dev:scan   # print current token summary to stdout
```

After changing `server/` or rebuilding `dist/app.html`, toggle the plugin in Antigravity's **Plugins** manager (or restart Antigravity) to reload the MCP server and UI bundle.

### Environment overrides

- `ANTIGRAVITY_BRAIN_DIR` — custom path to the `brain/` directory (used by tests)
- `TOKEN_USAGE_APP_HTML` — custom path to `app.html`
- `TOKEN_USAGE_SETTINGS_PATH` — custom path to `token-usage-settings.json`

## License

MIT
