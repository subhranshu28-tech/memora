import { createServer } from 'node:http';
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

/**
 * Build the database, router and request handler. Exported so tests can run
 * the whole app against a temporary database.
 */
export function createApp({ dbPath = DEFAULT_DB, seed = true, publicDir = PUBLIC_DIR } = {}) {
  const db = openDb(dbPath, { seed });
  const serveStatic = createStaticHandler(publicDir);

  const handler = async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', CSP);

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
