import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

async function withApp(fn, { seed = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'memora-test-'));
  const app = createApp({ dbPath: join(dir, 'test.db'), seed });
  const server = createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const request = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* keep text */
    }
    return { status: response.status, headers: response.headers, body: parsed, text };
  };

  try {
    await fn({ base, request });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function makeDeck(request, name = 'Spanish') {
  const res = await request('/api/decks', { method: 'POST', body: { name, color: '#14b8a6' } });
  assert.equal(res.status, 201);
  return res.body.deck;
}

async function addCard(request, deckId, front = 'Hola', back = 'Hello') {
  const res = await request(`/api/decks/${deckId}/cards`, {
    method: 'POST',
    body: { front, back },
  });
  assert.equal(res.status, 201);
  return res.body.card;
}

test('health endpoint responds', async () => {
  await withApp(async ({ request }) => {
    const res = await request('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.app, 'memora');
  });
});

test('serves the app shell and falls back for client routes', async () => {
  await withApp(async ({ request }) => {
    const root = await request('/');
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type'), /text\/html/);
    assert.match(root.text, /Memora/);

    const route = await request('/decks');
    assert.equal(route.status, 200);
    assert.match(route.text, /js\/app\.js/);

    const missing = await request('/nope.js');
    assert.equal(missing.status, 404);
  });
});

test('deck and card lifecycle', async () => {
  await withApp(async ({ request }) => {
    const decks = await request('/api/decks');
    assert.deepEqual(decks.body.decks, []);

    const deck = await makeDeck(request, 'Biology');
    assert.equal(deck.name, 'Biology');
    assert.equal(deck.color, '#14b8a6');

    const updated = await request(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      body: { name: 'Cell Biology', description: 'The small stuff.' },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.deck.name, 'Cell Biology');

    const card = await addCard(request, deck.id, 'What is a cell?', 'The basic unit of life.');
    const cards = await request(`/api/decks/${deck.id}/cards`);
    assert.equal(cards.status, 200);
    assert.equal(cards.body.total, 1);
    assert.equal(cards.body.cards[0].state, 'new');

    const patched = await request(`/api/cards/${card.id}`, {
      method: 'PATCH',
      body: { tags: 'biology, basics' },
    });
    assert.equal(patched.body.card.tags, 'biology, basics');

    const deletedCard = await request(`/api/cards/${card.id}`, { method: 'DELETE' });
    assert.equal(deletedCard.status, 200);

    const deletedDeck = await request(`/api/decks/${deck.id}`, { method: 'DELETE' });
    assert.equal(deletedDeck.status, 200);

    const empty = await request('/api/decks');
    assert.equal(empty.body.decks.length, 0);
  });
});

test('validates input', async () => {
  await withApp(async ({ request }) => {
    const noName = await request('/api/decks', { method: 'POST', body: {} });
    assert.equal(noName.status, 400);

    const badColor = await request('/api/decks', {
      method: 'POST',
      body: { name: 'Bad', color: 'red' },
    });
    assert.equal(badColor.status, 400);

    const deck = await makeDeck(request);
    const noBack = await request(`/api/decks/${deck.id}/cards`, {
      method: 'POST',
      body: { front: 'Only front' },
    });
    assert.equal(noBack.status, 400);

    const missing = await request('/api/decks/does-not-exist');
    assert.equal(missing.status, 404);
  });
});

test('queue introduces new cards within the daily limit and undo restores state', async () => {
  await withApp(async ({ request }) => {
    const deck = await makeDeck(request);
    const card = await addCard(request, deck.id, 'Uno', 'One');

    const queue = await request('/api/study/queue');
    assert.equal(queue.status, 200);
    assert.equal(queue.body.cards.length, 1);
    assert.equal(queue.body.cards[0].id, card.id);
    assert.ok(queue.body.cards[0].previews[1]);
    assert.ok(queue.body.cards[0].previews[4]);

    const review = await request('/api/study/review', {
      method: 'POST',
      body: { cardId: card.id, rating: 3, durationMs: 1200 },
    });
    assert.equal(review.status, 200);
    assert.equal(review.body.review.rating, 3);
    assert.equal(review.body.card.state, 'learning');
    assert.equal(review.body.card.reps, 1);
    assert.ok(review.body.card.introduced_at);

    const undone = await request(`/api/reviews/${review.body.review.id}`, { method: 'DELETE' });
    assert.equal(undone.status, 200);
    assert.equal(undone.body.card.state, 'new');
    assert.equal(undone.body.card.reps, 0);
    assert.equal(undone.body.card.introduced_at, null);

    const queueAgain = await request('/api/study/queue');
    assert.equal(queueAgain.body.cards.length, 1);
  });
});

test('daily new-card limit is respected', async () => {
  await withApp(async ({ request }) => {
    const deck = await makeDeck(request);
    await addCard(request, deck.id, 'Uno', 'One');
    await addCard(request, deck.id, 'Dos', 'Two');

    const settings = await request('/api/settings', {
      method: 'PATCH',
      body: { new_per_day: 1 },
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.body.settings.new_per_day, 1);

    const queue = await request('/api/study/queue');
    assert.equal(queue.body.cards.length, 1);
    assert.equal(queue.body.counts.new, 2);
    assert.equal(queue.body.counts.newRemaining, 1);
  });
});

test('queue returns a full default batch, not a single card', async () => {
  await withApp(async ({ request }) => {
    const deck = await makeDeck(request);
    for (let index = 0; index < 25; index += 1) {
      await addCard(request, deck.id, `Question ${index}`, `Answer ${index}`);
    }

    const queue = await request('/api/study/queue');
    assert.equal(queue.status, 200);
    assert.equal(queue.body.cards.length, 20);
    assert.equal(queue.body.counts.new, 25);

    const limited = await request('/api/study/queue?limit=5');
    assert.equal(limited.body.cards.length, 5);
  });
});

test('only the latest review for a card can be undone', async () => {
  await withApp(async ({ request }) => {
    const deck = await makeDeck(request);
    const card = await addCard(request, deck.id);

    const first = await request('/api/study/review', {
      method: 'POST',
      body: { cardId: card.id, rating: 3 },
    });
    const second = await request('/api/study/review', {
      method: 'POST',
      body: { cardId: card.id, rating: 3 },
    });

    const staleUndo = await request(`/api/reviews/${first.body.review.id}`, { method: 'DELETE' });
    assert.equal(staleUndo.status, 409);

    const latestUndo = await request(`/api/reviews/${second.body.review.id}`, { method: 'DELETE' });
    assert.equal(latestUndo.status, 200);
  });
});

test('imports and exports CSV', async () => {
  await withApp(async ({ request }) => {
    const deck = await makeDeck(request);
    const csv = 'front,back,notes,tags\n"One, two",Two,note,numbers\nThree,3,,';

    const imported = await request(`/api/decks/${deck.id}/import`, {
      method: 'POST',
      body: { csv },
    });
    assert.equal(imported.status, 201);
    assert.equal(imported.body.imported, 2);

    const exported = await request(`/api/decks/${deck.id}/export`);
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get('content-type'), /text\/csv/);
    assert.match(exported.text, /^front,back,notes,tags/);
    assert.match(exported.text, /"One, two"/);
    assert.match(exported.text, /Three,3/);
  });
});

test('stats reflect reviews, new cards and a 90-day heatmap', async () => {
  await withApp(async ({ request }) => {
    const deck = await makeDeck(request);
    const card = await addCard(request, deck.id);
    await addCard(request, deck.id, 'Dos', 'Two');

    await request('/api/study/review', {
      method: 'POST',
      body: { cardId: card.id, rating: 3 },
    });

    const stats = await request('/api/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.body.totals.cards, 2);
    assert.equal(stats.body.totals.decks, 1);
    assert.equal(stats.body.totals.reviews, 1);
    assert.equal(stats.body.today.reviews, 1);
    assert.equal(stats.body.today.newCards, 1);
    assert.equal(stats.body.ratings30['3'], 1);
    assert.equal(stats.body.retention30, 100);
    assert.equal(stats.body.streak, 1);
    assert.equal(stats.body.heatmap.length, 90);
    assert.equal(stats.body.heatmap.at(-1).count, 1);
  });
});

test('settings are validated and persisted', async () => {
  await withApp(async ({ request }) => {
    const bad = await request('/api/settings', {
      method: 'PATCH',
      body: { new_per_day: -1 },
    });
    assert.equal(bad.status, 400);

    const updated = await request('/api/settings', {
      method: 'PATCH',
      body: { new_per_day: 12, max_reviews_per_day: 321 },
    });
    assert.equal(updated.body.settings.new_per_day, 12);
    assert.equal(updated.body.settings.max_reviews_per_day, 321);

    const fetched = await request('/api/settings');
    assert.equal(fetched.body.settings.new_per_day, 12);
  });
});

test('backup and restore round-trip the library', async () => {
  await withApp(async ({ request }) => {
    const deck = await makeDeck(request, 'Keep me');
    await addCard(request, deck.id, 'Question', 'Answer');

    const backup = await request('/api/backup');
    assert.equal(backup.status, 200);
    assert.equal(backup.body.app, 'memora');
    assert.equal(backup.body.decks.length, 1);
    assert.equal(backup.body.cards.length, 1);

    await request(`/api/decks/${deck.id}`, { method: 'DELETE' });
    assert.equal((await request('/api/decks')).body.decks.length, 0);

    const restored = await request('/api/restore', {
      method: 'POST',
      body: { data: backup.body },
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.decks, 1);
    assert.equal(restored.body.cards, 1);
    assert.equal((await request('/api/decks')).body.decks[0].name, 'Keep me');
  });
});

test('restore rejects unrelated JSON', async () => {
  await withApp(async ({ request }) => {
    const res = await request('/api/restore', {
      method: 'POST',
      body: { data: { hello: 'world' } },
    });
    assert.equal(res.status, 400);
  });
});

test('unknown API routes return JSON 404', async () => {
  await withApp(async ({ request }) => {
    const res = await request('/api/unknown');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });
});
