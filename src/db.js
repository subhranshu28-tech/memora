import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const DEFAULT_SETTINGS = Object.freeze({
  new_per_day: 20,
  max_reviews_per_day: 200,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS decks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#6366f1',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','learning','review','relearning')),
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

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  deck_id TEXT NOT NULL,
  rating INTEGER NOT NULL,
  reviewed_at INTEGER NOT NULL,
  reviewed_day TEXT,
  duration_ms INTEGER,
  prev_card TEXT NOT NULL,
  prev_due INTEGER NOT NULL,
  next_due INTEGER NOT NULL,
  prev_interval_days REAL NOT NULL,
  next_interval_days REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Covering indexes for the deck list, study queue and statistics screens.
CREATE INDEX IF NOT EXISTS idx_cards_deck_state_due ON cards(deck_id, state, due);
CREATE INDEX IF NOT EXISTS idx_cards_state_due ON cards(state, due);
CREATE INDEX IF NOT EXISTS idx_cards_due ON cards(due);
CREATE INDEX IF NOT EXISTS idx_cards_introduced ON cards(introduced_at);
CREATE INDEX IF NOT EXISTS idx_decks_created ON decks(created_at);
CREATE INDEX IF NOT EXISTS idx_reviews_date_rating ON reviews(reviewed_at, rating);
CREATE INDEX IF NOT EXISTS idx_reviews_card_date ON reviews(card_id, reviewed_at DESC);

-- Superseded by the composite indexes above.
DROP INDEX IF EXISTS idx_cards_deck;
DROP INDEX IF EXISTS idx_cards_state;
DROP INDEX IF EXISTS idx_reviews_card;
DROP INDEX IF EXISTS idx_reviews_date;
`;

const STATEMENTS = new WeakMap();

/**
 * Cache prepared statements per connection. Preparing the same SQL on every
 * request shows up clearly on the queue and statistics endpoints.
 */
export function cached(db, sql) {
  let statements = STATEMENTS.get(db);
  if (!statements) {
    statements = new Map();
    STATEMENTS.set(db, statements);
  }
  let statement = statements.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    statements.set(sql, statement);
  }
  return statement;
}

/** Add the review-day column and index to databases created before v1.1. */
function ensureReviewDay(db) {
  const columns = db.prepare('PRAGMA table_info(reviews)').all();
  if (!columns.some((column) => column.name === 'reviewed_day')) {
    db.exec('ALTER TABLE reviews ADD COLUMN reviewed_day TEXT;');
    db.exec(
      `UPDATE reviews
          SET reviewed_day = strftime('%Y-%m-%d', reviewed_at / 1000, 'unixepoch', 'localtime')
        WHERE reviewed_day IS NULL`,
    );
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_reviews_day_rating ON reviews(reviewed_day, rating);');
}

/** Open a database, create the schema, apply defaults and optionally seed. */
export function openDb(file, { seed = true } = {}) {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA cache_size = -16000;');
  if (file !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SCHEMA);
  ensureReviewDay(db);

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    cached(db, 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
      key,
      String(value),
    );
  }

  if (seed) seedIfEmpty(db);
  return db;
}

const SAMPLE_DECKS = [
  {
    name: 'Everyday Science',
    description: 'Small explanations for things you see every day.',
    color: '#6366f1',
    cards: [
      ['Why is the sky blue?', 'Air molecules scatter shorter wavelengths of sunlight more strongly than longer ones. Blue light scatters most, so the sky looks blue (Rayleigh scattering).'],
      ['What is the powerhouse of the cell?', 'The mitochondria — they produce ATP, the cell’s main energy currency, through cellular respiration.'],
      ['What gas do plants absorb during photosynthesis?', 'Carbon dioxide (CO₂). They use sunlight and water to turn it into sugars, releasing oxygen.'],
      ['What is the speed of light in a vacuum?', 'About 299,792 kilometres per second — roughly 186,282 miles per second.'],
      ['Why does ice float on water?', 'Ice is less dense than liquid water. Its crystal lattice holds the molecules further apart than in the liquid state.'],
      ['What is the difference between weather and climate?', 'Weather is the short-term state of the atmosphere. Climate is the long-term average pattern over years or decades.'],
      ['What causes tides?', 'Mostly the Moon’s gravity, with a smaller contribution from the Sun. Earth’s rotation produces two high tides a day.'],
      ['What is DNA?', 'Deoxyribonucleic acid — the molecule that carries the genetic instructions used to build and run living organisms.'],
    ],
  },
  {
    name: 'Spanish Essentials',
    description: 'The first phrases you actually need on a trip.',
    color: '#14b8a6',
    cards: [
      ['Hello, how are you?', 'Hola, ¿cómo estás?'],
      ['Thank you very much', 'Muchas gracias'],
      ['Where is the bathroom?', '¿Dónde está el baño?'],
      ['I would like a coffee, please', 'Quisiera un café, por favor'],
      ['How much does it cost?', '¿Cuánto cuesta?'],
      ['I don’t understand', 'No entiendo'],
      ['Good morning', 'Buenos días'],
      ['See you later', 'Hasta luego'],
    ],
  },
  {
    name: 'Study Skills',
    description: 'The evidence-based habits behind every good study session.',
    color: '#f59e0b',
    cards: [
      ['What is spaced repetition?', 'Reviewing information at increasing intervals over time. Each successful recall strengthens memory and pushes the next review further out.'],
      ['What is active recall?', 'Retrieving an answer from memory instead of re-reading it. The effort of retrieval is what builds durable memory.'],
      ['What is interleaving?', 'Mixing different topics or problem types in one study session, which improves discrimination and transfer compared with blocked practice.'],
      ['What is the testing effect?', 'The finding that taking a test on material improves long-term retention more than spending the same time reviewing it.'],
      ['Why should you sleep after studying?', 'Sleep consolidates memories — the brain replays and stabilises what you learned, especially during deep and REM sleep.'],
      ['What is a leech card?', 'A card you keep failing. It usually means the card is too complex or ambiguous and should be split, rewritten, or suspended.'],
    ],
  },
];

/** Insert a small sample library the first time the database is created. */
export function seedIfEmpty(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM decks').get();
  if (count > 0) return false;

  const now = Date.now();
  let clock = now;
  db.exec('BEGIN');
  try {
    for (const deck of SAMPLE_DECKS) {
      const deckId = randomUUID();
      clock += 1;
      db.prepare(
        'INSERT INTO decks (id, name, description, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(deckId, deck.name, deck.description, deck.color, clock, clock);
      const insert = db.prepare(`
        INSERT INTO cards (id, deck_id, front, back, notes, tags, state, due, created_at, updated_at)
        VALUES (?, ?, ?, ?, '', '', 'new', ?, ?, ?)
      `);
      for (const [front, back] of deck.cards) {
        clock += 1;
        insert.run(randomUUID(), deckId, front, back, clock, clock, clock);
      }
    }
    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
