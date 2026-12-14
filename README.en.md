# dsh-amd-model-load

**English** · [简体中文](README.md)

Live load badges for **AMD Radeon TokenFactory** free models inside DeepSeek Harness (DSH Desktop).

Every row of the model selector gets a load chip — a status dot plus a percentage, `[●] 20.1%` — and **opening `Plugins → Installed → dsh-amd-model-load` shows that card directly** — all 15 free models grouped by AMD's five categories, sorted from idle to busy inside each group, with no extra click. The same card also appears on the row's "Configure" page. The plugin no longer registers a settings page.

> The data comes from AMD's public load endpoint. **No API key required.**

---

**Contents:** [Quick start](#quick-start) · [Preview](#preview) · [What it does](#what-it-does) · [Installation](#installation) · [Configuration](#configuration) · [Data sources](#data-sources) · [Known limitations](#known-limitations) · [Development](#development) · [License](#license)

## Quick start

DSH Desktop 0.12.1 or newer (which embeds dsh 0.2.1-rc.2; verified on 0.3.0-rc.2) is enough to install the plugin, but the **config entry** (the row's "Configure" button) needs 0.14.0+ (embedded dsh ≥ 0.2.2-rc.1, see [Known limitations](#known-limitations)). Also `pnpm` on your machine.

```sh
git clone https://github.com/ORIOW/dsh-amd-model-load.git
```

Open the active profile's `package.json` (on Desktop usually
`~/Library/Application Support/dsh-desktop/harness/profiles/web/package.json`) and add to `dependencies`:

```json
"dsh-amd-model-load": "link:/absolute/path/to/dsh-amd-model-load"
```

Run `pnpm install` in that same directory, then **restart DSH Desktop**. Afterwards the `dsh-amd-model-load` row under `Plugins → Installed` should show a "Configure" button that opens the load card — that means you are done; see [Verifying the install](#verifying-the-install) for the log check.

## Preview

This is a **text sketch, not a screenshot** — the real UI follows your DSH theme, so colours and spacing vary:

```text
Plugins → Installed → dsh-amd-model-load    ← the package page shows this card directly
  VLM (Vision)                                   ← group title is the upstream capability_label, verbatim
    ● MiMo-V2.6-Flash      FREE   idle    20.1%   ← sorted by activity inside the group, idlest first
    ● MiniCPM-V-4.7-1B     FREE   busy    61.8%
  LLM (Text)
    ● DeepSeek-V4.1-Flash-1017 FREE idle    5.7%
    ● GLM-5.3-Flash        FREE   busy    33.2%
  OCR (Document)
    ● MinerU2.5-Pro        FREE   idle    12.4%

Model selector
  DeepSeek-V4.1-Flash-1017   [●] 5.7%             ← chip added by this plugin, after the host's catalog badge (model.badge), if any
  GLM-5.3-Flash              [●] 33.2%
```

A row always reads "status dot → model id → FREE badge → state text → percentage". Rows without load data drop to 55% opacity and show `—` on the right instead of inventing a number.

## What it does

| Mount point | Effect |
| --- | --- |
| Package page (`plugins.bundle.config`, key = `dsh-amd-model-load`) | Opening `Plugins → Installed → dsh-amd-model-load` renders the five-group card immediately (the host places it in the `data-plugin-config` section below the README document) |
| Plugin-row config page (`plugins.row.config`, key `dsh-amd-model-load#amd-model-load`) | Groups models under `VLM / LLM / Decision / TTS / OCR`; sorts by ascending utilization (idlest first); reproduces AMD's own `FREE` badge styling; shows the last refresh time and flips to stale when the data ages out |
| Credit balance (same card + model-row hover) | A dedicated line under the card header: `今日已用 0.055 / 1.000 pts · 剩余 0.945 · 每日 00:00 重置 · 更新于 20:15`; the model-row hover appends "今日积分剩 0.945 pts". Data comes from `GET /radeon/api/v1/usage` (Bearer key) — the key is the one already configured for the "radeon cloud" provider in DSH (`AMD_API_KEY`), **zero extra setup**; with no key configured the balance UI never appears. Failures keep the last good value and mark it stale |
| Model selector (`conversation.input.model.label`) | Appends a load chip (status dot + percentage, full semantics available to hover and screen readers) to each AMD model's `option` row; **a model AMD no longer serves but that is still configured locally drops the percentage and shows a red hint, "Token Factory 已不提供该模型，请检查 DSH 中的模型配置"**; non-AMD rows, the collapsed trigger and the menu header stay untouched |
| Compatibility | Preserves catalog badges: registers at `priority: -1` and reproduces the host's default "model name + `model.badge`" rendering (badge before the name on `trigger`, after it on `menu` / `option`, localized through `locale`, toned with theme tokens) before appending its own load chip |

Polling cadence: **load every 10 minutes** (AMD's VLM/LLM models only produce tens of tokens per second, so finer polling buys nothing), **catalog every 6 hours**, and **balance every 10 minutes** (after the daily 00:00 reset the next refresh lands within 10 minutes).

## Installation

This is a DSH third-party plugin. Two routes: `link:` mounting (**verified**) and adding it from the plugin page (not verified).

### Option 1 — `link:` mount (verified)

1. Clone this repository anywhere on disk.
2. Edit the active profile's `package.json` (on Desktop usually
   `~/Library/Application Support/dsh-desktop/harness/profiles/web/package.json`) and add to `dependencies`:

   ```json
   "dsh-amd-model-load": "link:/absolute/path/to/dsh-amd-model-load"
   ```

3. Run `pnpm install` in that directory so the symlink exists under `node_modules`.
4. **Restart DSH Desktop** — the host only recomposes plugins at startup, and the profile-change HMR pass does not retry once a dependency is missing.

After that, opening the `dsh-amd-model-load` page under `Plugins → Installed` should show the five-group load card immediately (the row's "Configure" page shows the same card), and the log should contain `[amd-model-load] host loaded` and `catalog ok: 15 models`.

### Option 2 — plugin page

Use `Plugins → Add plugin` with a local path or a repository URL. This route is **not verified yet**; prefer Option 1 if anything misbehaves.

> ⚠️ The plugin is **not published to npm** as of v0.2.0, so entering the package name `dsh-amd-model-load` will not install anything.

### Verifying the install

```sh
tail -f "/Users/dengjiawei/Library/Logs/DSH Desktop/harness.log" | grep amd-model-load
```

Expected sequence:

```
[amd-model-load] host loaded
[amd-model-load] pollers started (load pollMs=600000, timeoutMs=40000; catalog pollMs=21600000)
[amd-model-load] catalog ok: 15 models, source=shared
[amd-model-load] load ok: 13 models, scope=fleet
```

`catalog ok` appears after the first successful catalog fetch; the first `load ok` takes roughly 26 seconds because that is how long AMD's endpoint itself takes.

## Configuration

Every field has a default; you normally do not need to touch them. Overridable via the mount entry's `config`:

| Field | Default | Meaning |
| --- | --- | --- |
| `pollMs` | `600000` | Load polling interval (ms), 10 minutes |
| `timeoutMs` | `40000` | Load request timeout; must exceed AMD's ~26 s response time |
| `staleAfterMs` | `660000` | Mark data stale after this long without a refresh (11 minutes) |
| `loadUrl` | AMD load endpoint | Load API address |
| `catalogPollMs` | `21600000` | Catalog polling interval, 6 hours |
| `catalogUrl` | `bootstrap?section=dedicated` | Preferred catalog endpoint (all 15 entries in one request) |
| `catalogFallbackUrl` | `bootstrap?directory=true` | Fallback catalog endpoint (card list, then per-model detail) |
| `catalogTimeoutMs` | `20000` | Catalog request timeout |
| `balancePollMs` | `600000` | Balance polling interval (ms), 10 minutes; the next refresh lands within 10 minutes of the daily 00:00 reset |
| `balanceUrl` | `radeon/api/v1/usage` | Balance endpoint (API-key surface, Bearer); the key is reused from DSH's `AMD_API_KEY` credential automatically |

## Data sources

Both endpoints live under `https://developer.amd.com.cn`. They need **no key**, but they do require the header `Origin: https://developer.amd.com.cn` — without it you get 403 `Invalid request origin`. The plugin sends it.

- Catalog: `POST /radeon/api/tokenfactory/bootstrap?section=dedicated` → `shared_models[]`, ~0.4 s / 58 KB.
- Load: `GET /radeon/api/tokenfactory/load` → `{ models: { <id>: { state, label, utilization } }, scope: "fleet" }`, **~26 s**.

Models are matched by the full id with the `model_gateway:` prefix stripped. Never match on `display_config.name`: `DeepSeek-V4.1-Flash` reports `DeepSeek-V4.1-Flash-1017`, which never matches a load key. Badges come only from `display_config.badge_label`.

## Known limitations

- **The config entry requires DSH Desktop ≥ 0.14.0 (embedded dsh ≥ 0.2.2-rc.1)**: `plugins.row.config` is a slot that 0.2.2-rc.1 introduced, and `slots.inject` silently waits on undeclared slots (no error, no log) — on older hosts the "Configure" button and the config page never appear, with nothing in the logs. v0.1.1 and earlier registered a settings page instead; this plugin **no longer registers a settings page, the config entry lives under Plugins → Installed → dsh-amd-model-load**.
- **The "no longer offered" verdict is based on the most recent catalog fetch** (once at startup, then every `catalogPollMs`, 6 hours by default): after AMD retires a model the row hint shows up at the next catalog refresh — no reinstall needed. Conversely, a model AMD adds while the app is running can be flagged as retired until the next refresh; restarting clears it. When the catalog falls back to the built-in constants (`source=fallback`) the check is skipped entirely, so no false alarms.
- **The credit balance reflects the most recent fetch** (once at startup, then every `balancePollMs`, 10 minutes by default): failures keep the last good value and mark it stale instead of inventing numbers; with no radeon cloud key configured the balance UI never appears (no requests, no logs). The balance endpoint `/radeon/api/v1/usage` authenticates with the Bearer key referenced by DSH's `AMD_API_KEY` credential — it only ever lives in the host half's memory, never in the browser half, logs, or RPC payloads.
- **Only AMD's Public Free section** is covered (the Dedicated MiniCPM models are intentionally excluded); the current model count is whatever the latest catalog fetch returned (12 measured on 2026-11-23; the 15-entry fixture is for offline tests only).
- It depends on AMD's public endpoints, so an upstream change breaks it. The first load takes ~26 seconds — that is the endpoint, not the plugin.
- If `dsh-reasoning-effort` **0.8.1 or earlier** is installed, the model-list badges will not appear: that version replaced the composer's model selector outright at `priority: -100` and never renders the `conversation.input.model.label` child slot, so even the host's default model labels and catalog badges disappear. **Upstream fixed this in 0.9.0 by wrapping the native component.** The investigation is written up in [M4-UPSTREAM-FINDING.md](M4-UPSTREAM-FINDING.md).
- **DSH 0.3.0-rc.2 compatibility**: the host half registers `/dsh-amd-model-load` through the official `connection.rpc.handle()` (the old hand-written route called `requestRejection`, removed in dsh 0.2.2-rc.2, which caused HTTP 400); the client half injects `locale` and renders the catalog-provided `model.badge` (the fixed `1017` plugin was removed in 0.2.1-rc.2) using `--dsw-alias-*` theme tokens.
- **The collapsed model row (`placement: "trigger"`) is re-rendered very frequently by the host parent during streaming** (measured: ~8/s idle, 105–129/s while streaming). On that path this plugin only does one O(1) cached lookup and writes nothing during render; diagnostics are no longer reported per render either. The churn itself is host behaviour and out of scope here — see [M5-RENDER-CHURN.md](M5-RENDER-CHURN.md).
- While chasing the two issues above a temporary diagnostic layer was carried (`reportDiag`, `probeLedger`, a heartbeat, a diagnostic line on the settings card). **v0.1.1 removed all of it**: the release no longer writes `client-diag` lines into the host log and holds no diagnostic timers. What remains is a single `console.error` when a slot registration fails, prefixed with `[amd-model-load]` and visible only in the browser console.

## Development

No build step, plain ESM. Tests use Node's built-in runner:

```sh
node test/load-source.test.mjs   # 32 cases: normalisation, staleness, poller
node test/catalog.test.mjs       # 50 cases: catalog parsing, grouping, sorting
node test/balance-source.test.mjs # 16 cases: balance normalization, timezone math, credential rotation and degradation
node test/client.test.mjs        # 101 cases: both slots, every render branch
bash test/with-stub.sh           # 22 cases: host half (stubs schemastery, cleans up on exit)
```

> The host suite must run through `bash test/with-stub.sh`: the plugin ships no dependencies, so a bare `node --test test/*.test.mjs` fails with `MODULE_NOT_FOUND` on `@deepseek-ai/schemastery`.

Hit the real endpoints once (~30 s):

```sh
node test/e2e-live.mjs
```

Layout:

```
lib/index.js        host half: two pollers + loopback RPC channel (load / catalog / refresh / diag)
lib/load-source.js  load data source (zero deps, unit-testable standalone)
lib/catalog.js      catalog data source + five-category grouping and sorting (zero deps)
lib/client.js       browser half: plugin-row config page + model-row chip, one shared snapshot store
cordis.patch.yml    bundle patch that inserts the plugin into the profile
test/               four suites + fixtures + with-stub.sh + e2e-live.mjs
```

Per-milestone verification notes and the dead ends we hit live in `M0-VERIFY.md`, `M1-REPORT.md`, `M3-REPORT.md` and `M4-*.md`.

## License

[MIT](LICENSE) © 2026 dengjiawei
