import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createApp } from '../src/app.js';

async function withApp(fn, { seed = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'memora-static-'));
  const app = createApp({ dbPath: join(dir, 'test.db'), seed });
  const server = createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const get = (path, headers = {}, method = 'GET') =>
    new Promise((resolve, reject) => {
      const req = httpRequest(base + path, { method, headers }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      });
      req.on('error', reject);
      req.end();
    });

  try {
    await fn({ base, get });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('static assets carry a strong ETag and revalidate with 304', async () => {
  await withApp(async ({ get }) => {
    const first = await get('/css/styles.css');
    assert.equal(first.status, 200);
    assert.match(first.headers['content-type'], /text\/css/);
    assert.match(first.headers.etag, /^"[0-9a-f]+-[0-9a-f]+"$/);
    assert.equal(first.headers['cache-control'], 'no-cache');
    assert.ok(first.body.length > 1000);

    const second = await get('/css/styles.css', { 'If-None-Match': first.headers.etag });
    assert.equal(second.status, 304);
    assert.equal(second.body.length, 0);
  });
});

test('compressible assets are served as gzip when accepted', async () => {
  await withApp(async ({ get }) => {
    const identity = await get('/css/styles.css');
    const compressed = await get('/css/styles.css', { 'Accept-Encoding': 'gzip' });

    assert.equal(compressed.status, 200);
    assert.equal(compressed.headers['content-encoding'], 'gzip');
    assert.equal(compressed.headers.vary, 'Accept-Encoding');
    assert.notEqual(compressed.headers.etag, identity.headers.etag);
    assert.ok(compressed.body.length < identity.body.length);

    const css = gunzipSync(compressed.body).toString('utf8');
    assert.match(css, /:root/);
    assert.equal(Number(compressed.headers['content-length']), compressed.body.length);
  });
});

test('brotli is preferred when the client accepts it', async () => {
  await withApp(async ({ get }) => {
    const response = await get('/js/app.js', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-encoding'], 'br');
    assert.ok(response.body.length > 0);
  });
});

test('HEAD returns headers without a body', async () => {
  await withApp(async ({ get }) => {
    const response = await get('/css/styles.css', {}, 'HEAD');
    assert.equal(response.status, 200);
    assert.equal(response.body.length, 0);
    assert.ok(Number(response.headers['content-length']) > 1000);
  });
});

test('path traversal outside the public directory is rejected', async () => {
  await withApp(async ({ get }) => {
    const response = await get('/%2e%2e/package.json');
    assert.ok(response.status === 403 || response.status === 404);
    assert.doesNotMatch(response.body.toString('utf8'), /"name":\s*"memora"/);
  });
});

test('small files skip compression', async () => {
  await withApp(async ({ get }) => {
    const response = await get('/manifest.webmanifest', { 'Accept-Encoding': 'gzip' });
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-encoding'], undefined);
  });
});

test('large API payloads are gzipped when accepted', async () => {
  await withApp(
    async ({ get }) => {
      const compressed = await get('/api/backup', { 'Accept-Encoding': 'gzip' });
      assert.equal(compressed.status, 200);
      assert.equal(compressed.headers['content-encoding'], 'gzip');
      assert.equal(compressed.headers.vary, 'Accept-Encoding');

      const backup = JSON.parse(gunzipSync(compressed.body).toString('utf8'));
      assert.equal(backup.app, 'memora');
      assert.ok(backup.decks.length > 0);
    },
    { seed: true },
  );
});
