/**
 * Local benchmark for the hot data paths. Creates a throwaway database with a
 * realistic library and times the functions that run on every screen load.
 *
 * Run with: pnpm bench
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db.js';
import { dayKey, getQueue, getStats, listCards, listDecks, reviewCard } from '../src/store.js';

const dir = mkdtempSync(join(tmpdir(), 'memora-bench-'));
const db = openDb(join(dir, 'bench.db'), { seed: false });
const now = Date.now();
const DAY = 86_400_000;

const DECKS = 20;
const CARDS = 20_000;
const REVIEWS = 50_000;

db.exec('BEGIN');
try {
  const insertDeck = db.prepare(
    'INSERT INTO decks (id, name, description, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insertCard = db.prepare(
    `INSERT INTO cards
       (id, deck_id, front, back, notes, tags, state, learning_step, interval_days, ease,
        due, reps, lapses, introduced_at, last_reviewed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 2.5, ?, ?, 0, ?, ?, ?, ?)`,
  );
  const deckIds = [];
  for (let index = 0; index < DECKS; index += 1) {
    const id = randomUUID();
    deckIds.push(id);
    insertDeck.run(id, `Deck ${index}`, 'Benchmark deck', '#6366f1', now - index, now - index);
  }

  const cardIds = [];
  for (let index = 0; index < CARDS; index += 1) {
    const id = randomUUID();
    cardIds.push(id);
    const bucket = index % 10;
    const state = bucket < 2 ? 'new' : bucket < 8 ? 'review' : 'learning';
    const due = state === 'new' ? now : now + (bucket - 5) * DAY;
    insertCard.run(
      id,
      deckIds[index % DECKS],
      `Question ${index} about cellular biology`,
      `Answer ${index} with a concise explanation of the concept`,
      'biology, cells',
      state,
      0,
      state === 'new' ? 0 : 12,
      due,
      state === 'new' ? 0 : 5,
      state === 'new' ? null : 5,
      state === 'new' ? null : now - DAY,
      now - index,
      now - index,
    );
  }

  const insertReview = db.prepare(
    `INSERT INTO reviews
       (id, card_id, deck_id, rating, reviewed_at, reviewed_day, duration_ms, prev_card,
        prev_due, next_due, prev_interval_days, next_interval_days)
     VALUES (?, ?, ?, ?, ?, ?, 1200, '{}', ?, ?, 1, 2)`,
  );
  for (let index = 0; index < REVIEWS; index += 1) {
    const cardIndex = index % CARDS;
    const reviewedAt = now - (index % 120) * DAY - (index % 86_400_000);
    insertReview.run(
      randomUUID(),
      cardIds[cardIndex],
      deckIds[cardIndex % DECKS],
      1 + (index % 4),
      reviewedAt,
      dayKey(reviewedAt),
      now - DAY,
      now,
    );
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

db.exec('ANALYZE;');

function bench(label, fn, iterations = 200) {
  for (let index = 0; index < 5; index += 1) fn();
  const start = performance.now();
  for (let index = 0; index < iterations; index += 1) fn();
  const elapsed = performance.now() - start;
  const perOp = elapsed / iterations;
  console.log(
    `${label.padEnd(34)} ${(1000 / perOp).toFixed(1).padStart(8)} ops/s  ${perOp.toFixed(3).padStart(8)} ms/op`,
  );
  return perOp;
}

console.log(
  `\nLibrary: ${DECKS} decks, ${CARDS.toLocaleString()} cards, ${REVIEWS.toLocaleString()} reviews\n`,
);

const deckId = db.prepare('SELECT id FROM decks LIMIT 1').get().id;
bench('listDecks()', () => listDecks(db, now), 500);
bench('getQueue(all)', () => getQueue(db, { now }), 300);
bench('getQueue(deck)', () => getQueue(db, { deckId, now }), 300);
bench('getStats()', () => getStats(db, now), 100);
bench('listCards(search)', () => listCards(db, deckId, { query: 'biology', limit: 100 }), 200);
bench('reviewCard()', () => {
  const card = db.prepare("SELECT id FROM cards WHERE state = 'new' LIMIT 1").get();
  if (card) reviewCard(db, card.id, 3, { now });
}, 500);

db.close();
rmSync(dir, { recursive: true, force: true });
