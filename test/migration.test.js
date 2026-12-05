import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { dayKey, getStats } from '../src/store.js';

const OLD_SCHEMA = `
CREATE TABLE decks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#6366f1',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'new',
  learning_step INTEGER NOT NULL DEFAULT 0,
  interval_days REAL NOT NULL DEFAULT 0,
  ease REAL NOT NULL DEFAULT 2.5,
  due INTEGER NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  introduced_at INTEGER,
  last_reviewed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  rating INTEGER NOT NULL,
  reviewed_at INTEGER NOT NULL,
  duration_ms INTEGER,
  prev_card TEXT NOT NULL,
  prev_due INTEGER NOT NULL,
  next_due INTEGER NOT NULL,
  prev_interval_days REAL NOT NULL,
  next_interval_days REAL NOT NULL
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

test('opens a pre-1.1 database and backfills review days', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memora-migrate-'));
  const file = join(dir, 'old.db');
  const now = Date.now();

  try {
    const old = new DatabaseSync(file);
    old.exec(OLD_SCHEMA);
    old
      .prepare('INSERT INTO decks (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('deck-1', 'Legacy', now, now);
    old
      .prepare(
        `INSERT INTO cards (id, deck_id, front, back, state, due, created_at, updated_at)
         VALUES ('card-1', 'deck-1', 'Q', 'A', 'review', ?, ?, ?)`,
      )
      .run(now, now, now);
    old
      .prepare(
        `INSERT INTO reviews
           (id, card_id, deck_id, rating, reviewed_at, prev_card, prev_due, next_due,
            prev_interval_days, next_interval_days)
         VALUES ('review-1', 'card-1', 'deck-1', 3, ?, '{}', ?, ?, 1, 2)`,
      )
      .run(now, now, now);
    old.close();

    const db = openDb(file, { seed: false });
    try {
      const columns = db.prepare('PRAGMA table_info(reviews)').all().map((row) => row.name);
      assert.ok(columns.includes('reviewed_day'));

      const row = db.prepare('SELECT reviewed_day FROM reviews WHERE id = ?').get('review-1');
      assert.equal(row.reviewed_day, dayKey(now));

      const stats = getStats(db, now);
      assert.equal(stats.totals.reviews, 1);
      assert.equal(stats.today.reviews, 1);
      assert.equal(stats.retention30, 100);
      assert.equal(stats.heatmap.at(-1).count, 1);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
