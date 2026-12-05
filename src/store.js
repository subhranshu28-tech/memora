import { randomUUID } from 'node:crypto';
import { schedule, previewIntervals, RATINGS, DEFAULT_EASE } from './scheduler.js';
import { cardsToCsv } from './csv.js';
import { DEFAULT_SETTINGS } from './db.js';

export const DAY_MS = 86_400_000;

export class StoreError extends Error {
  constructor(message, status = 400, code = 'bad_request') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function startOfDay(ts = Date.now()) {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function dayKey(ts) {
  const date = new Date(ts);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(ts, days) {
  const date = new Date(ts);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/* ------------------------------------------------------------------ decks */

export function listDecks(db, now = Date.now()) {
  return db
    .prepare(
      `SELECT d.id, d.name, d.description, d.color, d.created_at, d.updated_at,
              COUNT(c.id) AS total,
              COALESCE(SUM(CASE WHEN c.state != 'new' AND c.due <= ? THEN 1 ELSE 0 END), 0) AS due,
              COALESCE(SUM(CASE WHEN c.state = 'new' THEN 1 ELSE 0 END), 0) AS new
         FROM decks d
         LEFT JOIN cards c ON c.deck_id = d.id
        GROUP BY d.id
        ORDER BY d.created_at ASC`,
    )
    .all(now);
}

export function getDeck(db, id) {
  return db.prepare('SELECT * FROM decks WHERE id = ?').get(id) ?? null;
}

export function requireDeck(db, id) {
  const deck = getDeck(db, id);
  if (!deck) throw new StoreError('Deck not found.', 404, 'not_found');
  return deck;
}

export function createDeck(db, { name, description = '', color = '#6366f1' }, now = Date.now()) {
  const id = randomUUID();
  db.prepare(
    'INSERT INTO decks (id, name, description, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, name, description, color, now, now);
  return getDeck(db, id);
}

export function updateDeck(db, id, fields, now = Date.now()) {
  requireDeck(db, id);
  const deck = { ...getDeck(db, id), ...fields };
  db.prepare('UPDATE decks SET name = ?, description = ?, color = ?, updated_at = ? WHERE id = ?').run(
    deck.name,
    deck.description,
    deck.color,
    now,
    id,
  );
  return getDeck(db, id);
}

export function deleteDeck(db, id) {
  requireDeck(db, id);
  db.prepare('DELETE FROM decks WHERE id = ?').run(id);
}

/* ------------------------------------------------------------------ cards */

export function listCards(db, deckId, { query = '', limit = 500, offset = 0 } = {}) {
  requireDeck(db, deckId);
  const like = `%${query}%`;
  const where = query
    ? 'deck_id = ? AND (front LIKE ? OR back LIKE ? OR tags LIKE ? OR notes LIKE ?)'
    : 'deck_id = ?';
  const params = query ? [deckId, like, like, like, like] : [deckId];
  const total = db.prepare(`SELECT COUNT(*) AS count FROM cards WHERE ${where}`).get(...params).count;
  const cards = db
    .prepare(`SELECT * FROM cards WHERE ${where} ORDER BY created_at ASC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  return { cards, total };
}

export function getCard(db, id) {
  return db.prepare('SELECT * FROM cards WHERE id = ?').get(id) ?? null;
}

export function requireCard(db, id) {
  const card = getCard(db, id);
  if (!card) throw new StoreError('Card not found.', 404, 'not_found');
  return card;
}

export function createCard(db, deckId, { front, back, notes = '', tags = '' }, now = Date.now()) {
  requireDeck(db, deckId);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO cards (id, deck_id, front, back, notes, tags, state, due, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`,
  ).run(id, deckId, front, back, notes, tags, now, now, now);
  return getCard(db, id);
}

export function updateCard(db, id, fields, now = Date.now()) {
  const card = requireCard(db, id);
  const next = { ...card, ...fields };
  if (fields.reset) {
    db.prepare(
      `UPDATE cards SET front = ?, back = ?, notes = ?, tags = ?, state = 'new', learning_step = 0,
              interval_days = 0, ease = ?, due = ?, reps = 0, lapses = 0, introduced_at = NULL,
              last_reviewed_at = NULL, updated_at = ?
        WHERE id = ?`,
    ).run(next.front, next.back, next.notes, next.tags, DEFAULT_EASE, now, now, id);
  } else {
    db.prepare(
      'UPDATE cards SET front = ?, back = ?, notes = ?, tags = ?, updated_at = ? WHERE id = ?',
    ).run(next.front, next.back, next.notes, next.tags, now, id);
  }
  return getCard(db, id);
}

export function deleteCard(db, id) {
  requireCard(db, id);
  db.prepare('DELETE FROM cards WHERE id = ?').run(id);
}

export function countCards(db) {
  return db.prepare('SELECT COUNT(*) AS count FROM cards').get().count;
}

/* --------------------------------------------------------------- settings */

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    const numeric = Number(row.value);
    if (Number.isFinite(numeric)) settings[row.key] = numeric;
  }
  return {
    new_per_day: settings.new_per_day,
    max_reviews_per_day: settings.max_reviews_per_day,
  };
}

export function updateSettings(db, fields) {
  const allowed = ['new_per_day', 'max_reviews_per_day'];
  transaction(db, () => {
    for (const key of allowed) {
      if (fields[key] === undefined) continue;
      const value = Number(fields[key]);
      if (!Number.isInteger(value) || value < 0) {
        throw new StoreError(`${key} must be a non-negative integer.`);
      }
      const max = key === 'new_per_day' ? 500 : 5000;
      db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(key, String(Math.min(max, value)));
    }
  });
  return getSettings(db);
}

/* ------------------------------------------------------------------ queue */

export function getQueue(db, { deckId = null, limit = 60, now = Date.now() } = {}) {
  if (deckId) requireDeck(db, deckId);
  const settings = getSettings(db);
  const today = startOfDay(now);

  const introducedToday = db
    .prepare('SELECT COUNT(*) AS count FROM cards WHERE introduced_at >= ?')
    .get(today).count;
  const reviewsToday = db
    .prepare('SELECT COUNT(*) AS count FROM reviews WHERE reviewed_at >= ?')
    .get(today).count;

  const newBudget = Math.max(0, settings.new_per_day - introducedToday);
  const reviewBudget = Math.max(0, settings.max_reviews_per_day - reviewsToday);
  const budget = Math.min(limit, reviewBudget);

  const scope = deckId ? 'AND c.deck_id = ?' : '';
  const scopeParams = deckId ? [deckId] : [];

  const dueCards = db
    .prepare(
      `SELECT c.*, d.name AS deck_name, d.color AS deck_color
         FROM cards c JOIN decks d ON d.id = c.deck_id
        WHERE c.state != 'new' AND c.due <= ? ${scope}
        ORDER BY CASE WHEN c.state IN ('learning','relearning') THEN 0 ELSE 1 END,
                 c.due ASC
        LIMIT ?`,
    )
    .all(now, ...scopeParams, budget);

  const remaining = Math.max(0, budget - dueCards.length);
  const newCards =
    remaining > 0 && newBudget > 0
      ? db
          .prepare(
            `SELECT c.*, d.name AS deck_name, d.color AS deck_color
               FROM cards c JOIN decks d ON d.id = c.deck_id
              WHERE c.state = 'new' ${scope}
              ORDER BY c.created_at ASC
              LIMIT ?`,
          )
          .all(...scopeParams, Math.min(remaining, newBudget))
      : [];

  const dueTotal = db
    .prepare(`SELECT COUNT(*) AS count FROM cards c WHERE c.state != 'new' AND c.due <= ? ${scope}`)
    .get(now, ...scopeParams).count;
  const newTotal = db
    .prepare(`SELECT COUNT(*) AS count FROM cards c WHERE c.state = 'new' ${scope}`)
    .get(...scopeParams).count;

  const cards = [...dueCards, ...newCards].map((card) => ({
    ...card,
    previews: previewIntervals(card, now),
  }));

  return {
    cards,
    counts: {
      due: dueTotal,
      new: newTotal,
      introducedToday,
      reviewsToday,
      newRemaining: Math.max(0, Math.min(newBudget, newTotal)),
      reviewRemaining: reviewBudget,
    },
    settings,
  };
}

/* ----------------------------------------------------------------- review */

export function reviewCard(db, cardId, rating, { now = Date.now(), durationMs = null } = {}) {
  const card = requireCard(db, cardId);
  if (!Number.isInteger(rating) || rating < RATINGS.AGAIN || rating > RATINGS.EASY) {
    throw new StoreError('rating must be 1, 2, 3 or 4.');
  }
  const next = schedule(card, rating, now);
  const reviewId = randomUUID();
  const duration = Number.isFinite(durationMs)
    ? Math.max(0, Math.min(3_600_000, Math.round(durationMs)))
    : null;

  transaction(db, () => {
    db.prepare(
      `INSERT INTO reviews
         (id, card_id, deck_id, rating, reviewed_at, duration_ms, prev_card,
          prev_due, next_due, prev_interval_days, next_interval_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      reviewId,
      card.id,
      card.deck_id,
      rating,
      now,
      duration,
      JSON.stringify(card),
      card.due,
      next.due,
      card.interval_days,
      next.interval_days,
    );

    db.prepare(
      `UPDATE cards
          SET state = ?, learning_step = ?, interval_days = ?, ease = ?, due = ?,
              reps = ?, lapses = ?, introduced_at = ?, last_reviewed_at = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      next.state,
      next.learning_step,
      next.interval_days,
      next.ease,
      next.due,
      next.reps,
      next.lapses,
      next.introduced_at,
      next.last_reviewed_at,
      now,
      card.id,
    );
  });

  return {
    review: {
      id: reviewId,
      card_id: card.id,
      rating,
      reviewed_at: now,
      prev_due: card.due,
      next_due: next.due,
    },
    card: getCard(db, card.id),
  };
}

export function undoReview(db, reviewId, now = Date.now()) {
  const review = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  if (!review) throw new StoreError('Review not found.', 404, 'not_found');

  const latest = db
    .prepare('SELECT id FROM reviews WHERE card_id = ? ORDER BY reviewed_at DESC, rowid DESC LIMIT 1')
    .get(review.card_id);
  if (!latest || latest.id !== reviewId) {
    throw new StoreError('Only the most recent review can be undone.', 409, 'conflict');
  }

  const prev = JSON.parse(review.prev_card);
  transaction(db, () => {
    db.prepare(
      `UPDATE cards
          SET state = ?, learning_step = ?, interval_days = ?, ease = ?, due = ?,
              reps = ?, lapses = ?, introduced_at = ?, last_reviewed_at = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      prev.state,
      prev.learning_step,
      prev.interval_days,
      prev.ease,
      prev.due,
      prev.reps,
      prev.lapses,
      prev.introduced_at,
      prev.last_reviewed_at,
      now,
      review.card_id,
    );
    db.prepare('DELETE FROM reviews WHERE id = ?').run(reviewId);
  });

  return getCard(db, review.card_id);
}

/* ------------------------------------------------------------------ stats */

export function getStats(db, now = Date.now()) {
  const settings = getSettings(db);
  const today = startOfDay(now);
  const last30 = addDays(today, -29);
  const last90 = addDays(today, -89);

  const totals = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM decks) AS decks,
         (SELECT COUNT(*) FROM cards) AS cards,
         (SELECT COUNT(*) FROM reviews) AS reviews`,
    )
    .get();

  const todayRow = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM reviews WHERE reviewed_at >= ?) AS reviews,
         (SELECT COUNT(*) FROM cards WHERE introduced_at >= ?) AS new_cards`,
    )
    .get(today, today);

  const dueRow = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM cards WHERE state != 'new' AND due <= ?) AS due,
         (SELECT COUNT(*) FROM cards WHERE state = 'new') AS new_total,
         (SELECT MIN(due) FROM cards WHERE state != 'new' AND due > ?) AS next_due`,
    )
    .get(now, now);

  const ratingRows = db
    .prepare(
      `SELECT rating, COUNT(*) AS count FROM reviews WHERE reviewed_at >= ? GROUP BY rating`,
    )
    .all(last30);
  const ratings30 = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const row of ratingRows) ratings30[row.rating] = row.count;
  const rated30 = Object.values(ratings30).reduce((sum, value) => sum + value, 0);
  const retention30 = rated30 === 0 ? null : Math.round(((rated30 - ratings30[1]) / rated30) * 100);

  const dailyRows = db
    .prepare(
      `SELECT strftime('%Y-%m-%d', reviewed_at / 1000, 'unixepoch', 'localtime') AS date,
              COUNT(*) AS count
         FROM reviews WHERE reviewed_at >= ?
        GROUP BY date ORDER BY date ASC`,
    )
    .all(last90);
  const daily = new Map(dailyRows.map((row) => [row.date, row.count]));

  const heatmap = [];
  for (let i = 0; i < 90; i += 1) {
    const date = dayKey(addDays(last90, i));
    heatmap.push({ date, count: daily.get(date) ?? 0 });
  }

  // Streak: consecutive days with at least one review, ending today or yesterday.
  const reviewedDays = new Set(
    db
      .prepare(
        `SELECT DISTINCT strftime('%Y-%m-%d', reviewed_at / 1000, 'unixepoch', 'localtime') AS date
           FROM reviews ORDER BY date DESC LIMIT 400`,
      )
      .all()
      .map((row) => row.date),
  );
  let streak = 0;
  let cursor = today;
  if (!reviewedDays.has(dayKey(today))) cursor = addDays(today, -1);
  while (reviewedDays.has(dayKey(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }

  return {
    totals: {
      decks: totals.decks,
      cards: totals.cards,
      reviews: totals.reviews,
    },
    today: {
      reviews: todayRow.reviews,
      newCards: todayRow.new_cards,
      goal: settings.max_reviews_per_day,
    },
    due: {
      now: dueRow.due,
      newTotal: dueRow.new_total,
      newAvailable: Math.max(0, Math.min(settings.new_per_day - todayRow.new_cards, dueRow.new_total)),
      nextDue: dueRow.next_due,
    },
    streak,
    retention30,
    ratings30,
    heatmap,
    settings,
  };
}

/* ------------------------------------------------------------ import/export */

export function importCards(db, deckId, drafts, now = Date.now()) {
  requireDeck(db, deckId);
  if (!Array.isArray(drafts) || drafts.length === 0) {
    throw new StoreError('No valid cards found to import.');
  }
  return transaction(db, () => {
    const insert = db.prepare(
      `INSERT INTO cards (id, deck_id, front, back, notes, tags, state, due, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`,
    );
    for (const draft of drafts) {
      insert.run(
        randomUUID(),
        deckId,
        draft.front,
        draft.back,
        draft.notes ?? '',
        draft.tags ?? '',
        now,
        now,
        now,
      );
    }
    return drafts.length;
  });
}

export function exportDeck(db, deckId, now = Date.now()) {
  const deck = requireDeck(db, deckId);
  const cards = db
    .prepare('SELECT * FROM cards WHERE deck_id = ? ORDER BY created_at ASC')
    .all(deckId);
  return { deck, csv: cardsToCsv(cards), count: cards.length };
}

export function backup(db) {
  return {
    app: 'memora',
    version: 1,
    exportedAt: new Date().toISOString(),
    decks: db.prepare('SELECT * FROM decks ORDER BY created_at ASC').all(),
    cards: db.prepare('SELECT * FROM cards ORDER BY created_at ASC').all(),
    settings: getSettings(db),
  };
}

export function restore(db, data, now = Date.now()) {
  if (!data || data.app !== 'memora' || !Array.isArray(data.decks) || !Array.isArray(data.cards)) {
    throw new StoreError('This does not look like a Memora backup file.');
  }
  if (data.decks.length > 500 || data.cards.length > 100_000) {
    throw new StoreError('Backup is too large to restore.');
  }

  const deckIds = new Set();
  for (const deck of data.decks) {
    if (typeof deck?.id !== 'string' || typeof deck?.name !== 'string' || !deck.name.trim()) {
      throw new StoreError('Backup contains an invalid deck.');
    }
    if (deckIds.has(deck.id)) throw new StoreError('Backup contains duplicate deck ids.');
    deckIds.add(deck.id);
  }
  const cardIds = new Set();
  for (const card of data.cards) {
    if (
      typeof card?.id !== 'string' ||
      !deckIds.has(card.deck_id) ||
      typeof card.front !== 'string' ||
      typeof card.back !== 'string'
    ) {
      throw new StoreError('Backup contains an invalid card.');
    }
    if (cardIds.has(card.id)) throw new StoreError('Backup contains duplicate card ids.');
    cardIds.add(card.id);
  }

  transaction(db, () => {
    db.prepare('DELETE FROM decks').run();
    const insertDeck = db.prepare(
      'INSERT INTO decks (id, name, description, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const safeColor = (value) =>
      /^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? String(value) : '#6366f1';
    for (const deck of data.decks) {
      insertDeck.run(
        deck.id,
        String(deck.name).slice(0, 80),
        String(deck.description ?? '').slice(0, 400),
        safeColor(deck.color),
        Number(deck.created_at) || now,
        Number(deck.updated_at) || now,
      );
    }
    const insertCard = db.prepare(
      `INSERT INTO cards
         (id, deck_id, front, back, notes, tags, state, learning_step, interval_days, ease,
          due, reps, lapses, introduced_at, last_reviewed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const states = new Set(['new', 'learning', 'review', 'relearning']);
    for (const card of data.cards) {
      insertCard.run(
        card.id,
        card.deck_id,
        String(card.front).slice(0, 4000),
        String(card.back).slice(0, 8000),
        String(card.notes ?? '').slice(0, 4000),
        String(card.tags ?? '').slice(0, 500),
        states.has(card.state) ? card.state : 'new',
        Number(card.learning_step) || 0,
        Number(card.interval_days) || 0,
        Number(card.ease) || DEFAULT_EASE,
        Number(card.due) || now,
        Number(card.reps) || 0,
        Number(card.lapses) || 0,
        card.introduced_at == null ? null : Number(card.introduced_at),
        card.last_reviewed_at == null ? null : Number(card.last_reviewed_at),
        Number(card.created_at) || now,
        Number(card.updated_at) || now,
      );
    }
    if (data.settings) {
      const update = db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      );
      const limits = {
        new_per_day: [0, 500],
        max_reviews_per_day: [0, 5000],
      };
      for (const [key, [min, max]] of Object.entries(limits)) {
        if (data.settings[key] === undefined) continue;
        const value = Number(data.settings[key]);
        if (!Number.isFinite(value)) continue;
        update.run(key, String(Math.min(max, Math.max(min, Math.round(value)))));
      }
    }
  });

  return { decks: data.decks.length, cards: data.cards.length };
}
