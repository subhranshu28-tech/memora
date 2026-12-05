<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg">
    <img src="docs/logo-light.svg" alt="Memora — remember what you learn" width="380">
  </picture>
</p>

<p align="center">
  <a href="test"><img alt="Tests" src="https://img.shields.io/badge/tests-36%20passing-22c55e?style=flat-square"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-22c55e?style=flat-square"></a>
  <a href="package.json"><img alt="Node.js 24+" src="https://img.shields.io/badge/node-%E2%89%A524-339933?style=flat-square&logo=nodedotjs&logoColor=white"></a>
  <a href="package.json"><img alt="Zero runtime dependencies" src="https://img.shields.io/badge/runtime%20deps-0-6366f1?style=flat-square"></a>
  <a href="public/manifest.webmanifest"><img alt="Installable PWA" src="https://img.shields.io/badge/PWA-installable-5a67d8?style=flat-square"></a>
  <a href="https://github.com/subhranshu28-tech/memora/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/subhranshu28-tech/memora?style=flat-square&color=f59e0b"></a>
</p>

<p align="center">
  <strong>Spaced repetition that helps you remember what you learn.</strong>
</p>

Memora is a local-first study app. You build decks of cards, answer them from memory, and a deterministic scheduler brings each one back just before you would forget it. Everything — decks, reviews, scheduling state — lives in a single SQLite file on your device. No account, no cloud, no subscription.

Built as a real-world answer to a real-world problem: people spend hours re-reading notes they forget within days, while the techniques that actually work (active recall and spaced repetition) stay locked inside expensive or complicated tools.

## Contents

- [The problem](#the-problem)
- [What it does](#what-it-does)
- [Quick start](#quick-start)
  - [Use it from another device](#use-it-from-another-device-on-your-network)
  - [Environment variables](#environment-variables)
  - [Docker](#docker)
- [How scheduling works](#how-scheduling-works)
- [The interface](#the-interface)
- [API](#api)
- [CSV format](#csv-format)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Performance](#performance)
- [Putting it online](#putting-it-online)
- [Deployment notes](#deployment-notes)
- [Privacy and security](#privacy-and-security)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Architecture

```
┌────────────────────────────────────────────────────────────┐
│  Browser (no build step)                                   │
│  public/  — HTML, CSS, vanilla ES modules, PWA service     │
│             worker, offline app shell                      │
└──────────────────────────┬─────────────────────────────────┘
                           │  JSON over HTTP
┌──────────────────────────▼─────────────────────────────────┐
│  Node.js server (zero runtime dependencies)                │
│  src/api.js      REST routes + validation                  │
│  src/store.js    queries, queue, stats, backup/restore     │
│  src/scheduler.js SM-2 descendant with learning steps      │
│  src/csv.js      robust CSV import/export                  │
└──────────────────────────┬─────────────────────────────────┘
                           │  node:sqlite (built into Node)
┌──────────────────────────▼─────────────────────────────────┐
│  data/memora.db   decks · cards · reviews · settings        │
└────────────────────────────────────────────────────────────┘
```

## The problem

- Re-reading feels productive but produces weak, short-lived memory.
- Active recall (testing yourself) and spaced repetition are among the best-supported study techniques in cognitive science.
- Existing tools often require an account, a subscription, a sync service, or a desktop install — and many are intimidating for a first-time user.
- Students, language learners and professionals need something that works on the phone they already have, offline, without sending their notes anywhere.

Memora is deliberately small: one process, one database, one screen at a time.

## What it does

- **Decks and cards** with front, back, notes and tags.
- **Active recall sessions** — reveal the answer only after trying to remember it.
- **Four-grade scheduling** — Again / Hard / Good / Easy, each with a visible interval preview.
- **Learning steps** — new cards move through 1 min → 10 min → 1 day instead of jumping straight into long intervals.
- **Lapse handling** — a forgotten review card enters relearning and starts again at one day.
- **Daily limits** — configurable new cards per day and maximum reviews per day.
- **Streaks, recall rate and a 90-day heatmap** — evidence that the habit is working.
- **Undo** the last review, even after a session ends.
- **CSV import/export** with quoted fields, commas, embedded newlines and multiple delimiters.
- **JSON backup/restore** for moving devices.
- **Dark and light themes**, responsive layout, keyboard shortcuts, PWA manifest and offline app shell.
- **No runtime dependencies** — the server uses only Node's standard library, including `node:sqlite`.

## Quick start

Requirements: **Node.js 24 or newer** (for the built-in `node:sqlite` module) and **pnpm**.

```bash
git clone https://github.com/subhranshu28-tech/memora.git
cd memora
pnpm install
pnpm start
```

Open <http://localhost:4321>.

The first run seeds three small demo decks (Everyday Science, Spanish Essentials, Study Skills) so the app is usable immediately. Delete them whenever you like.

### Use it from another device on your network

The server binds to `127.0.0.1` by default. To reach it from a phone or another computer:

```bash
pnpm start:lan          # same as HOST=0.0.0.0 pnpm start
# then open http://<your-computer-ip>:4321
```

Only do this on a trusted network. Memora has no login.

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4321` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` for LAN) |
| `MEMORA_DB` | `data/memora.db` | SQLite database path |
| `MEMORA_SEED` | `1` | Set to `0` to skip demo decks |
| `MEMORA_PASSWORD` | *(unset)* | Enable HTTP Basic auth for the whole app |

Memora reads `.env.local` from the project root at startup (existing environment variables win):
```bash
cp .env.example .env.local
# edit MEMORA_PASSWORD, then:
node src/server.js
```

### Reset the demo data

```bash
rm -rf data
pnpm start
```

### Docker

```bash
docker build -t memora .
docker run --rm -p 4321:4321 -v memora-data:/data memora
```

The image sets `HOST=0.0.0.0` and stores the database at `/data/memora.db`.

## How scheduling works

Every review produces a rating:

| Rating | Meaning | New card | Review card |
| --- | --- | --- | --- |
| **Again** (1) | I could not recall it | restart learning (1 min) | relearning (10 min), lapse +1, ease −0.20 |
| **Hard** (2) | Recalled, but with effort | learning step (5 min) | interval × 1.2, ease −0.15 |
| **Good** (3) | Recalled correctly | next learning step | interval × ease |
| **Easy** (4) | Instant, effortless | graduate at 4 days | interval × ease × 1.3, ease +0.15 |

Additional rules:

- New cards walk through **1 minute → 10 minutes → 1 day** with Good.
- Ease is clamped to **1.3–3.0**; intervals are capped at **365 days**.
- A lapsed card goes back to **1 day** after relearning, not to its old interval.
- Daily limits are evaluated in the server's local timezone and reset at local midnight.
- The queue prioritises due learning/relearning cards, then due reviews, then new cards.

The scheduler is a small, deterministic function (`src/scheduler.js`) that receives `now` explicitly, so every transition is unit-tested.

## The interface

- **Study** — today's ring, due/new counts, streak, recall rate and deck shortcuts.
- **Decks** — deck cards with due/new/total counts and progress.
- **Deck detail** — search, add/edit/delete cards, reset a card's schedule, import/export CSV.
- **Study session** — progress bar, reveal, four rating buttons with interval previews, undo, summary.
- **Statistics** — 90-day activity heatmap, 30-day rating breakdown, recall rate, due by deck.
- **Settings** — daily limits, theme, backup/restore, keyboard reference.

Keyboard shortcuts during a session:

| Key | Action |
| --- | --- |
| `Space` / `Enter` | Show answer |
| `1` | Again |
| `2` | Hard |
| `3` | Good |
| `4` | Easy |
| `U` | Undo last review |

## API

All endpoints return JSON unless noted. Errors use `{ "error": { "code", "message" } }`.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness check |
| `GET` | `/api/decks` | Decks with `total`, `due`, `new` |
| `POST` | `/api/decks` | Create a deck |
| `GET` | `/api/decks/:id` | One deck |
| `PATCH` | `/api/decks/:id` | Update name/description/color |
| `DELETE` | `/api/decks/:id` | Delete deck, cards and reviews |
| `GET` | `/api/decks/:id/cards?q=&limit=&offset=` | List/search cards |
| `POST` | `/api/decks/:id/cards` | Add a card |
| `POST` | `/api/decks/:id/import` | Import CSV body `{ csv }` |
| `GET` | `/api/decks/:id/export` | Download deck as CSV |
| `GET` | `/api/cards/:id` | One card |
| `PATCH` | `/api/cards/:id` | Update content; `{ reset: true }` resets scheduling |
| `DELETE` | `/api/cards/:id` | Delete a card |
| `GET` | `/api/study/queue?deckId=&limit=` | Due + new cards with interval previews |
| `POST` | `/api/study/review` | `{ cardId, rating, durationMs? }` |
| `DELETE` | `/api/reviews/:id` | Undo a review (latest only) |
| `GET` | `/api/stats` | Totals, streak, retention, heatmap |
| `GET` | `/api/settings` | Daily limits |
| `PATCH` | `/api/settings` | Update daily limits |
| `GET` | `/api/backup` | Download full JSON backup |
| `POST` | `/api/restore` | Replace data from `{ data }` |

Example:

```bash
curl -s http://localhost:4321/api/decks | jq
```

## CSV format

```csv
front,back,notes,tags
"What is ATP?","The cell's energy currency","Produced by mitochondria","biology, cells"
Hola,Hello,,greeting
```

- Headers are optional. Recognised aliases include `front`/`question`/`term`/`word` and `back`/`answer`/`definition`/`translation`.
- Without a header, columns are read as `front, back, notes, tags`.
- Commas, semicolons and tabs are detected automatically.
- Quoted fields may contain delimiters, escaped quotes (`""`) and newlines.
- Rows missing a front or back are skipped.

## Project structure

```
memora/
├── public/
│   ├── index.html            app shell + icon sprite
│   ├── css/styles.css        design system and responsive layout
│   ├── js/app.js             router, views, session, modals, API client
│   ├── js/theme.js           no-flash theme boot
│   ├── sw.js                 offline app-shell service worker
│   ├── manifest.webmanifest  installable PWA metadata
│   └── icons/                source SVG icons
├── src/
│   ├── server.js             entry point and graceful shutdown
│   ├── app.js                request handler, CSP, static + API wiring
│   ├── api.js                REST routes and validation
│   ├── store.js              data access, queue, stats, backup
│   ├── scheduler.js          scheduling algorithm
│   ├── csv.js                CSV parser/serialiser
│   ├── db.js                 schema, defaults, demo decks
│   └── static.js             safe static file server with SPA fallback
├── test/                     scheduler, CSV, API, static, auth and migration tests
├── scripts/ui-smoke.mjs      boots the client in linkedom against a server
├── scripts/bench.mjs         large-library benchmark for the hot data paths
├── scripts/serve-public.sh   local server + temporary Cloudflare tunnel
├── deploy/                   Cloudflare Tunnel config example
├── docs/                     readme logo assets
├── data/                     SQLite database (gitignored)
└── Dockerfile
```

## Testing

```bash
pnpm test        # 51 unit + integration tests (node:test)
pnpm check       # syntax-check the server and client bundles
pnpm smoke       # full UI boot + study flow against a running server
pnpm bench       # hot-path timings on a 20k-card / 50k-review library
pnpm public      # temporary public URL via a Cloudflare quick tunnel
```

`pnpm test` covers every scheduler transition, CSV edge cases, and the HTTP API end to end: CRUD, validation, daily limits, queueing, review/undo, stats, settings, import/export and backup/restore. It also checks static ETags, gzip/brotli negotiation, 304 responses, path traversal, HTTP Basic auth and the v1.0 → v1.1 database migration.

The UI smoke test uses [linkedom](https://github.com/WebReflection/linkedom) as a lightweight DOM. Start the server first, then run `pnpm smoke`.

## Performance

The hot paths are benchmarked against **20,000 cards and 50,000 reviews** with `pnpm bench` (Node 26, Android/Linux). Times are per call; lower is better.

| Operation | Before | After | Gain |
| --- | ---: | ---: | ---: |
| `listDecks()` | 64.9 ms | 8.2 ms | **7.9×** |
| `getQueue()` — all decks | 23.1 ms | 2.5 ms | **9.2×** |
| `getQueue()` — one deck | 12.2 ms | 0.31 ms | **39×** |
| `getStats()` | 167.3 ms | 29.6 ms | **5.7×** |
| `listCards()` — search | 11.1 ms | 5.6 ms | **2×** |
| `reviewCard()` — write | 1.59 ms | 0.53 ms | **3×** |

What changed:

- **Covering indexes** for the deck list, queue, streak and undo lookups; redundant single-column indexes removed.
- **One-pass deck aggregation** instead of walking every card once per deck.
- **Queue queries split by state**, so SQLite walks `(state, due)` in order instead of sorting every due card on each session start.
- **Prepared-statement cache** per connection — no SQL compilation on repeat requests.
- **Stored local day key** (`reviewed_day`) on reviews, with an automatic backfill migration. Statistics aggregate ~400 day rows instead of running `strftime(..., 'localtime')` over every review twice.
- **SQLite tuning**: WAL, `synchronous=NORMAL`, in-memory temp store, 16 MB page cache, and `PRAGMA optimize` on shutdown.
- **HTTP compression**: Brotli/gzip for static assets and large API payloads. The first-load shell drops from ~108 KB to ~24 KB.
- **ETag revalidation**: repeat visits get `304 Not Modified` instead of retransferring the CSS, JS and HTML.
- **Long-list rendering**: `content-visibility: auto` lets the browser skip off-screen card rows in large decks.

The database migration is automatic: Memora 1.1 opens a 1.0 database, adds `reviewed_day`, backfills it, and creates the new indexes on first start.

## Putting it online

Memora is single-user and ships without accounts, so **set a password before exposing it**:

```bash
cp .env.example .env.local   # then set a long MEMORA_PASSWORD
node src/server.js
```

`pnpm public` and the examples below read `.env.local` automatically when `MEMORA_PASSWORD` is not already set. The file is gitignored.

Every route — UI, API, icons, service worker — then sits behind HTTP Basic auth. Browsers remember the credentials after the first prompt. Use a password manager and a long passphrase.

### 1. Get a free name from DigitalPlat

[DigitalPlat Domains](https://domain.digitalplat.org/) gives free public names such as `<name>.qzz.io`, `<name>.dpdns.org`, `<name>.us.kg`, `<name>.xx.kg` and `<name>.qd.je`.

1. Create an account at <https://dash.domain.digitalplat.org/auth/register>.
2. Claim an available name in one of the zones.
3. Choose **external nameservers** and paste the pair Cloudflare assigns in the next step.

DigitalPlat registers the name and delegates DNS — it does **not** run your Node process. You still need a machine (or tunnel) to serve Memora.

### 2. Put the name on Cloudflare (free)

1. Create a free Cloudflare account, then **Add a site** using the exact name you registered.
2. Copy the two Cloudflare nameservers into the DigitalPlat dashboard.
3. Wait for the zone to show **Active** (usually minutes).

Cloudflare gives you DNS, TLS, and the tunnel endpoint without opening any inbound ports.

### 3. Connect the machine with a named tunnel

Install [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/), start Memora, then:

```bash
cloudflared tunnel login
cloudflared tunnel create memora
cloudflared tunnel route dns memora memora.qzz.io
cp deploy/cloudflared.yml.example ~/.cloudflared/config.yml
# set the tunnel id, credentials path and hostname in config.yml
cloudflared tunnel run memora
```

Run Memora under `systemd` or another supervisor so it restarts with the tunnel. The public site is HTTPS end to end.

On Android/Termux, Go's DNS resolver cannot see Android's resolver, so run `cloudflared` through `proot`:

```bash
proot -b "$PREFIX/etc/resolv.conf:/etc/resolv.conf" \
  cloudflared tunnel run memora
```

Keep the device awake with `termux-wake-lock` and exclude Termux from battery optimisation. A phone is fine for a personal library; for always-on use, a small VPS is steadier.

### 4. Or get a temporary URL first

```bash
MEMORA_PASSWORD='…' CLOUDFLARED_BIN=/path/to/cloudflared pnpm public
```

This starts Memora and a Cloudflare quick tunnel and prints a `https://….trycloudflare.com` URL. The URL is random and changes on restart — use the named tunnel above for the real domain.

### 5. Other hosts

Any host that runs Node 24+ and keeps a persistent disk works. Mount a volume at `/data` so `MEMORA_DB=/data/memora.db` survives restarts: SQLite must not live on an ephemeral filesystem. Set `MEMORA_PASSWORD`, and terminate TLS at the host or a reverse proxy.

## Deployment notes

Memora is a single Node process with no build step. A small VPS or a home server is enough.

Example `systemd` unit:

```ini
[Unit]
Description=Memora
After=network.target

[Service]
Type=simple
User=memora
WorkingDirectory=/opt/memora
ExecStart=/usr/bin/node src/server.js
Environment=HOST=127.0.0.1 PORT=4321 MEMORA_DB=/var/lib/memora/memora.db
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Put it behind a reverse proxy (Caddy, nginx) if it needs to be reachable outside the machine. Set `MEMORA_PASSWORD` (or add auth at the proxy) before exposing it; Memora is intentionally single-user and has no accounts.

Back up `data/memora.db` (plus `-wal`/`-shm` while running, or use the in-app JSON export).

## Privacy and security

- No analytics, no third-party requests, no telemetry. The CSP only allows same-origin resources.
- Request bodies are size-limited; SQL uses prepared statements; static paths are traversal-checked.
- The server binds to `127.0.0.1` by default.
- `MEMORA_PASSWORD` puts every route behind HTTP Basic auth. Without it, anyone who can reach the port can read and edit the library.
- Card content is stored unencrypted in SQLite. Use full-disk encryption if the device is shared.

## Roadmap

- Optional cloze deletion cards.
- Image/audio attachments.
- Deck sharing via signed CSV/JSON files.
- A true FSRS scheduler as an opt-in alternative.
- Multi-device sync with end-to-end encryption (kept optional and self-hosted).

## Contributing

Contributions are welcome. The project intentionally stays small and dependency-free, so please open an issue before larger changes.

```bash
pnpm install
pnpm test
pnpm check
pnpm dev          # restart the server on file changes
```

Guidelines:

- Keep runtime dependencies at zero; prefer Node's standard library.
- Add a test for every scheduler or API behaviour change.
- Keep the client build-free: plain HTML, CSS and ES modules.
- Match the existing formatting and naming.

## License

MIT. See [LICENSE](LICENSE).
