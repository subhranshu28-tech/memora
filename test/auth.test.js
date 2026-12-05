import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

const PASSWORD = 'correct horse battery staple';

async function withApp(fn, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'memora-auth-'));
  const app = createApp({
    dbPath: join(dir, 'test.db'),
    seed: false,
    password: PASSWORD,
    ...options,
  });
  const server = createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const get = (path, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(base + path, { headers }, (res) => {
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
    await fn({ get });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const basic = (user, password) =>
  `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;

test('requests without credentials get a Basic auth challenge', async () => {
  await withApp(async ({ get }) => {
    for (const path of ['/', '/css/styles.css', '/api/decks']) {
      const response = await get(path);
      assert.equal(response.status, 401, path);
      assert.match(response.headers['www-authenticate'], /^Basic realm="Memora"/);
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.doesNotMatch(response.body.toString('utf8'), /Everyday Science/);
    }
  });
});

test('the correct password unlocks static and API routes', async () => {
  await withApp(async ({ get }) => {
    const headers = { Authorization: basic('memora', PASSWORD) };

    const home = await get('/', headers);
    assert.equal(home.status, 200);
    assert.match(home.body.toString('utf8'), /Memora/);

    const api = await get('/api/decks', headers);
    assert.equal(api.status, 200);
    assert.ok(Array.isArray(JSON.parse(api.body.toString('utf8')).decks));
  });
});

test('the username is ignored and only the password is checked', async () => {
  await withApp(async ({ get }) => {
    const response = await get('/api/decks', {
      Authorization: basic('anything', PASSWORD),
    });
    assert.equal(response.status, 200);
  });
});

test('a wrong or malformed password is rejected', async () => {
  await withApp(async ({ get }) => {
    const wrong = await get('/api/decks', {
      Authorization: basic('memora', 'wrong password'),
    });
    assert.equal(wrong.status, 401);

    const malformed = await get('/api/decks', { Authorization: 'Basic !!!not-base64!!!' });
    assert.equal(malformed.status, 401);
  });
});

test('no password leaves the app open for local use', async () => {
  await withApp(
    async ({ get }) => {
      const response = await get('/api/decks');
      assert.equal(response.status, 200);
    },
    { password: '' },
  );
});
