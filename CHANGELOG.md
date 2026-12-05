# Changelog

All notable changes to Memora are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.2.0] — 2026-12-05

### Added

- Optional HTTP Basic auth via `MEMORA_PASSWORD`, applied to the UI, API, static assets and service worker, with constant-time password comparison.
- `.env.local` is loaded automatically at startup, so `node src/server.js` and `pnpm public` share the same local password.
- `scripts/serve-public.sh` (`pnpm public`) for a temporary Cloudflare quick tunnel, including the Android/Termux `proot` resolver workaround.
- `deploy/cloudflared.yml.example` for a stable named tunnel on a custom domain.
- "Putting it online" guide covering DigitalPlat names, Cloudflare DNS and tunnel setup.
- Auth regression tests.

## [1.1.0] — 2026-12-05

### Performance

- Added covering indexes for the deck list, study queue, statistics, streaks and review undo.
- Aggregated decks in one pass instead of walking every card per deck.
- Split the study queue by card state so SQLite can use `(state, due)` ordering directly.
- Cached prepared statements per connection.
- Added a stored and indexed local `reviewed_day` column, with an automatic migration and backfill for existing databases.
- Replaced per-row `strftime(..., 'localtime')` statistics scans with a single grouped day query.
- Tuned SQLite: `synchronous=NORMAL`, in-memory temp tables, a 16 MB page cache and `PRAGMA optimize` on shutdown.
- Added Brotli/gzip compression and strong ETags with `304 Not Modified` revalidation for static assets.
- Compressed large API responses (deck lists, CSV export, JSON backup).
- Added `content-visibility: auto` for long card lists.
- Added `scripts/bench.mjs` and `pnpm bench` for repeatable hot-path measurements.

Benchmarked on a 20,000-card / 50,000-review library:

| Operation | Before | After |
| --- | ---: | ---: |
| `listDecks()` | 64.9 ms | 8.2 ms |
| `getQueue()` — all decks | 23.1 ms | 2.5 ms |
| `getQueue()` — one deck | 12.2 ms | 0.31 ms |
| `getStats()` | 167.3 ms | 29.6 ms |
| `listCards()` — search | 11.1 ms | 5.6 ms |
| `reviewCard()` | 1.59 ms | 0.53 ms |

### Added

- Static-asset, compression and migration regression tests.
- Theme-aware README logo, badges and table of contents.
- `CHANGELOG.md`.

### Migration

No manual steps. On first start, 1.1.0 detects databases from 1.0, adds the
`reviewed_day` column to `reviews`, backfills it from `reviewed_at` in local
time, and creates the new indexes.

## [1.0.0] — 2026-12-05

### Added

- Local-first spaced repetition with decks, cards, notes and tags.
- SM-2 descendant scheduler with learning steps, relearning and four ratings.
- Study queue with daily new-card and review limits.
- Streaks, recall rate and a 90-day activity heatmap.
- Review undo, CSV import/export, JSON backup/restore.
- Dark/light themes, keyboard shortcuts, PWA manifest and offline app shell.
- REST API, integration tests, Dockerfile and deployment notes.
