import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db.js';
import { handleApi } from './api.js';
import { createStaticHandler } from './static.js';

const here = dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = join(here, '..');
export const DEFAULT_DB = join(PROJECT_ROOT, 'data', 'memora.db');
export const PUBLIC_DIR = join(PROJECT_ROOT, 'public');

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** Pull the password out of an HTTP Basic `Authorization` header. */
function basicPassword(header) {
  if (typeof header !== 'string' || !header.startsWith('Basic ')) return null;
  let decoded;
  try {
    decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  } catch {
    return null;
  }
  const separator = decoded.indexOf(':');
  return separator === -1 ? null : decoded.slice(separator + 1);
}

/** Compare digests so response timing does not depend on the password. */
function authorized(req, expected) {
  const provided = basicPassword(req.headers.authorization);
  if (provided === null) return false;
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(provided).digest();
  return timingSafeEqual(a, b);
}

/**
 * Build the database, router and request handler. Exported so tests can run
 * the whole app against a temporary database.
 *
 * Set `password` (or `MEMORA_PASSWORD`) to put the whole app behind HTTP Basic
 * auth. Memora is single-user and has no accounts, so this is the simplest way
 * to keep a publicly reachable instance private.
 */
export function createApp({
  dbPath = DEFAULT_DB,
  seed = true,
  publicDir = PUBLIC_DIR,
  password = process.env.MEMORA_PASSWORD,
} = {}) {
  const db = openDb(dbPath, { seed });
  const serveStatic = createStaticHandler(publicDir);
  const authRequired = Boolean(password);

  const handler = async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', CSP);

    if (authRequired && !authorized(req, password)) {
      res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Memora", charset="UTF-8"',
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end('Authentication required.');
      return;
    }

    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        await handleApi(req, res, { db });
        return;
      }
      await serveStatic(req, res);
    } catch (error) {
      console.error('[memora] Unhandled request error:', error);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      }
      res.end(JSON.stringify({ error: { code: 'internal_error', message: 'Something went wrong.' } }));
    }
  };

  return {
    db,
    handler,
    close() {
      try {
        db.exec('PRAGMA optimize;');
      } finally {
        db.close();
      }
    },
  };
}
