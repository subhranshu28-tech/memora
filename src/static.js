import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip, constants as zlibConstants } from 'node:zlib';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8',
};

const COMPRESSIBLE = new Set([
  '.html',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.webmanifest',
  '.csv',
  '.txt',
  '.svg',
]);

// Revalidate the mutable app shell so deploys are picked up immediately.
const NO_CACHE = new Set(['.html', '.js', '.mjs', '.css', '.webmanifest']);
const MIN_COMPRESS = 1024;

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/** filePath -> { mtimeMs, size, variants: Map<encoding, Promise<Buffer>> } */
const encodedCache = new Map();

function selectEncoding(req, ext, size) {
  if (!COMPRESSIBLE.has(ext) || size < MIN_COMPRESS) return null;
  const accept = String(req.headers['accept-encoding'] || '');
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return null;
}

async function getCompressed(filePath, info, encoding) {
  let entry = encodedCache.get(filePath);
  if (!entry || entry.mtimeMs !== info.mtimeMs || entry.size !== info.size) {
    entry = { mtimeMs: info.mtimeMs, size: info.size, variants: new Map() };
    encodedCache.set(filePath, entry);
  }
  let variant = entry.variants.get(encoding);
  if (!variant) {
    variant = (async () => {
      const source = await readFile(filePath);
      if (encoding === 'br') {
        return brotli(source, {
          params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
        });
      }
      return gzipAsync(source, { level: 9 });
    })();
    // A failed compression is evicted so a later request retries it.
    variant.catch(() => entry.variants.delete(encoding));
    entry.variants.set(encoding, variant);
  }
  return variant;
}

function etagFor(info, encoding) {
  const base = `${Math.floor(info.mtimeMs).toString(16)}-${info.size.toString(16)}`;
  return `"${base}${encoding ? `-${encoding}` : ''}"`;
}

function ifNoneMatch(req, etag) {
  const header = req.headers['if-none-match'];
  if (!header) return false;
  if (header.trim() === '*') return true;
  return header
    .split(',')
    .map((value) => value.trim().replace(/^W\//, ''))
    .includes(etag);
}

/**
 * Create a static-file handler for a public directory with SPA fallback.
 * Text assets are compressed on first use and served with a strong ETag, so
 * repeat visits only cost a 304 revalidation.
 */
export function createStaticHandler(publicDir) {
  const root = resolve(publicDir);
  const indexFile = join(root, 'index.html');
  const serviceWorker = join(root, 'sw.js');

  return async function serveStatic(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }

    if (pathname === '/' || pathname === '') pathname = '/index.html';

    let filePath = normalize(join(root, pathname));
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let info = null;
    try {
      info = await stat(filePath);
    } catch {
      info = null;
    }

    if (!info || !info.isFile()) {
      // Client-side route: serve the app shell.
      if (!extname(pathname)) {
        filePath = indexFile;
        try {
          info = await stat(filePath);
        } catch {
          info = null;
        }
      }
    }

    if (!info || !info.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = extname(filePath).toLowerCase();
    const encoding = selectEncoding(req, ext, info.size);
    const etag = etagFor(info, encoding);
    const headers = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      ETag: etag,
      'Last-Modified': info.mtime.toUTCString(),
      'Cache-Control':
        NO_CACHE.has(ext) || filePath === serviceWorker
          ? 'no-cache'
          : 'public, max-age=86400',
    };

    if (COMPRESSIBLE.has(ext)) headers.Vary = 'Accept-Encoding';
    if (filePath === serviceWorker) headers['Service-Worker-Allowed'] = '/';

    if (ifNoneMatch(req, etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }

    if (!encoding) {
      headers['Content-Length'] = info.size;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = createReadStream(filePath);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
      return;
    }

    let body;
    try {
      body = await getCompressed(filePath, info, encoding);
    } catch {
      // Compression failed (rare): serve the original bytes instead.
      headers.ETag = etagFor(info, null);
      headers['Content-Length'] = info.size;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = createReadStream(filePath);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
      return;
    }

    headers['Content-Encoding'] = encoding;
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
