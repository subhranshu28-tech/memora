import { gzipSync } from 'node:zlib';
import { parseCardsCsv } from './csv.js';
import {
  StoreError,
  backup,
  createCard,
  createDeck,
  deleteCard,
  deleteDeck,
  exportDeck,
  getCard,
  getQueue,
  getSettings,
  getStats,
  listCards,
  listDecks,
  requireDeck,
  restore,
  reviewCard,
  undoReview,
  updateCard,
  updateDeck,
  updateSettings,
  importCards,
  getDeck,
} from './store.js';

const JSON_LIMIT = 2 * 1024 * 1024;

class HttpError extends StoreError {}

/** Send a body, gzipping large responses when the client accepts it. */
function send(res, status, payload, contentType, headers = {}) {
  let body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const finalHeaders = {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    ...headers,
  };
  const accept = String(res.req?.headers['accept-encoding'] || '');
  if (body.length >= 1024 && /\bgzip\b/.test(accept)) {
    body = gzipSync(body);
    finalHeaders['Content-Encoding'] = 'gzip';
    finalHeaders.Vary = 'Accept-Encoding';
  }
  finalHeaders['Content-Length'] = body.length;
  res.writeHead(status, finalHeaders);
  res.end(body);
}

function json(res, status, body, headers = {}) {
  send(res, status, JSON.stringify(body), 'application/json; charset=utf-8', headers);
}

function text(res, status, body, headers = {}) {
  send(res, status, body, 'text/plain; charset=utf-8', headers);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > JSON_LIMIT) throw new HttpError('Request body is too large.', 413, 'too_large');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('not an object');
    }
    return body;
  } catch {
    throw new HttpError('Request body must be valid JSON.', 400, 'invalid_json');
  }
}

function str(value, field, { min = 0, max = 255, required = false, trim = true } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(`${field} is required.`);
    return undefined;
  }
  if (typeof value !== 'string') throw new HttpError(`${field} must be text.`);
  const result = trim ? value.trim() : value;
  if (result.length < min) throw new HttpError(`${field} is too short.`);
  if (result.length > max) throw new HttpError(`${field} must be at most ${max} characters.`);
  return result;
}

function color(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new HttpError('color must be a hex color such as #6366f1.');
  }
  return value.toLowerCase();
}

function clampInt(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function slug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'deck';
}

function deckPayload(body, partial = false) {
  const payload = {};
  const name = str(body.name, 'Name', { required: !partial, min: 1, max: 80 });
  if (name !== undefined) payload.name = name;
  const description = str(body.description, 'Description', { max: 400 });
  if (description !== undefined) payload.description = description;
  const deckColor = color(body.color);
  if (deckColor !== undefined) payload.color = deckColor;
  return payload;
}

function cardPayload(body) {
  const front = str(body.front, 'Front', { required: true, min: 1, max: 4000 });
  const back = str(body.back, 'Back', { required: true, min: 1, max: 8000 });
  return {
    front,
    back,
    notes: str(body.notes, 'Notes', { max: 4000 }) ?? '',
    tags: str(body.tags, 'Tags', { max: 500 }) ?? '',
  };
}

/**
 * Handle /api/* requests. Returns true when the route was handled.
 */
export async function handleApi(req, res, { db }) {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== 'api') return false;

  const method = req.method ?? 'GET';

  try {
    // Health check
    if (parts.length === 2 && parts[1] === 'health' && method === 'GET') {
      json(res, 200, { ok: true, app: 'memora', time: Date.now() });
      return true;
    }

    // Decks
    if (parts.length === 2 && parts[1] === 'decks') {
      if (method === 'GET') {
        json(res, 200, { decks: listDecks(db) });
        return true;
      }
      if (method === 'POST') {
        const body = await readJson(req);
        const deck = createDeck(db, deckPayload(body));
        json(res, 201, { deck });
        return true;
      }
      throw new HttpError('Method not allowed.', 405, 'method_not_allowed');
    }

    if (parts.length >= 3 && parts[1] === 'decks') {
      const deckId = parts[2];

      if (parts.length === 3) {
        if (method === 'GET') {
          const deck = getDeck(db, deckId);
          if (!deck) throw new HttpError('Deck not found.', 404, 'not_found');
          json(res, 200, { deck });
          return true;
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJson(req);
          json(res, 200, { deck: updateDeck(db, deckId, deckPayload(body, true)) });
          return true;
        }
        if (method === 'DELETE') {
          deleteDeck(db, deckId);
          json(res, 200, { ok: true });
          return true;
        }
        throw new HttpError('Method not allowed.', 405, 'method_not_allowed');
      }

      if (parts.length === 4 && parts[3] === 'cards') {
        requireDeck(db, deckId);
        if (method === 'GET') {
          const query = url.searchParams.get('q') ?? '';
          const limit = clampInt(url.searchParams.get('limit'), 500, 1, 2000);
          const offset = clampInt(url.searchParams.get('offset'), 0, 0, 1_000_000);
          json(res, 200, listCards(db, deckId, { query, limit, offset }));
          return true;
        }
        if (method === 'POST') {
          const body = await readJson(req);
          const card = createCard(db, deckId, cardPayload(body));
          json(res, 201, { card });
          return true;
        }
        throw new HttpError('Method not allowed.', 405, 'method_not_allowed');
      }

      if (parts.length === 4 && parts[3] === 'import' && method === 'POST') {
        requireDeck(db, deckId);
        const body = await readJson(req);
        const csv = str(body.csv, 'CSV', { required: true, max: JSON_LIMIT });
        const drafts = parseCardsCsv(csv)
          .slice(0, 5000)
          .map((draft) => ({
            front: draft.front.slice(0, 4000),
            back: draft.back.slice(0, 8000),
            notes: (draft.notes ?? '').slice(0, 4000),
            tags: (draft.tags ?? '').slice(0, 500),
          }));
        if (drafts.length === 0) {
          throw new HttpError('No cards with both a front and a back were found.');
        }
        const imported = importCards(db, deckId, drafts);
        json(res, 201, { imported });
        return true;
      }

      if (parts.length === 4 && parts[3] === 'export' && method === 'GET') {
        const { deck, csv, count } = exportDeck(db, deckId);
        send(res, 200, csv, 'text/csv; charset=utf-8', {
          'Content-Disposition': `attachment; filename="memora-${slug(deck.name)}.csv"`,
          'X-Card-Count': String(count),
        });
        return true;
      }
    }

    // Single cards
    if (parts.length === 3 && parts[1] === 'cards') {
      const cardId = parts[2];
      if (method === 'GET') {
        const card = getCard(db, cardId);
        if (!card) throw new HttpError('Card not found.', 404, 'not_found');
        json(res, 200, { card });
        return true;
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJson(req);
        const fields = {};
        if (body.front !== undefined) fields.front = str(body.front, 'Front', { min: 1, max: 4000 });
        if (body.back !== undefined) fields.back = str(body.back, 'Back', { min: 1, max: 8000 });
        if (body.notes !== undefined) fields.notes = str(body.notes, 'Notes', { max: 4000 });
        if (body.tags !== undefined) fields.tags = str(body.tags, 'Tags', { max: 500 });
        if (body.reset === true) fields.reset = true;
        if (Object.keys(fields).length === 0) {
          throw new HttpError('Nothing to update.');
        }
        json(res, 200, { card: updateCard(db, cardId, fields) });
        return true;
      }
      if (method === 'DELETE') {
        deleteCard(db, cardId);
        json(res, 200, { ok: true });
        return true;
      }
      throw new HttpError('Method not allowed.', 405, 'method_not_allowed');
    }

    // Study
    if (parts.length === 3 && parts[1] === 'study' && parts[2] === 'queue' && method === 'GET') {
      const deckId = url.searchParams.get('deckId') || null;
      const limit = clampInt(url.searchParams.get('limit'), 60, 1, 200);
      json(res, 200, getQueue(db, { deckId, limit }));
      return true;
    }

    if (parts.length === 3 && parts[1] === 'study' && parts[2] === 'review' && method === 'POST') {
      const body = await readJson(req);
      const cardId = str(body.cardId, 'Card id', { required: true, max: 80 });
      const rating = Number(body.rating);
      const result = reviewCard(db, cardId, rating, {
        durationMs: body.durationMs === undefined ? null : Number(body.durationMs),
      });
      json(res, 200, result);
      return true;
    }

    if (parts.length === 3 && parts[1] === 'reviews' && method === 'DELETE') {
      json(res, 200, { card: undoReview(db, parts[2]) });
      return true;
    }

    // Stats and settings
    if (parts.length === 2 && parts[1] === 'stats' && method === 'GET') {
      json(res, 200, getStats(db));
      return true;
    }
    if (parts.length === 2 && parts[1] === 'settings') {
      if (method === 'GET') {
        json(res, 200, { settings: getSettings(db) });
        return true;
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJson(req);
        json(res, 200, { settings: updateSettings(db, body) });
        return true;
      }
      throw new HttpError('Method not allowed.', 405, 'method_not_allowed');
    }

    // Backup and restore
    if (parts.length === 2 && parts[1] === 'backup' && method === 'GET') {
      const payload = JSON.stringify(backup(db), null, 2);
      const date = new Date().toISOString().slice(0, 10);
      send(res, 200, payload, 'application/json; charset=utf-8', {
        'Content-Disposition': `attachment; filename="memora-backup-${date}.json"`,
      });
      return true;
    }
    if (parts.length === 2 && parts[1] === 'restore' && method === 'POST') {
      const body = await readJson(req);
      const result = restore(db, body.data ?? body);
      json(res, 200, { ok: true, ...result });
      return true;
    }

    throw new HttpError('Not found.', 404, 'not_found');
  } catch (error) {
    const status = error instanceof StoreError ? error.status : 500;
    if (status >= 500) console.error('[memora] API error:', error);
    json(res, status, {
      error: {
        code: error.code ?? 'internal_error',
        message: status >= 500 ? 'Something went wrong on the server.' : error.message,
      },
    });
    return true;
  }
}

export { text };
