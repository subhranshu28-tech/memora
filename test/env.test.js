import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnvFile } from '../src/env.js';

test('loads keys, quotes and comments without overriding existing values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memora-env-'));
  const file = join(dir, '.env.local');

  try {
    writeFileSync(
      file,
      [
        '# local secrets',
        'MEMORA_PASSWORD=plain-value',
        'OTHER="quoted value"',
        "SINGLE='single value'",
        'TRAILING=value # note',
        'EXISTING=from-file',
        'not a pair',
        '=missing-key',
        'BAD-KEY=nope',
      ].join('\n'),
    );

    const env = { EXISTING: 'from-env' };
    assert.equal(loadEnvFile(file, env), true);
    assert.equal(env.MEMORA_PASSWORD, 'plain-value');
    assert.equal(env.OTHER, 'quoted value');
    assert.equal(env.SINGLE, 'single value');
    assert.equal(env.TRAILING, 'value');
    assert.equal(env.EXISTING, 'from-env');
    assert.equal(env['BAD-KEY'], undefined);
    assert.equal(env['not a pair'], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('returns false when the file does not exist', () => {
  assert.equal(loadEnvFile('/definitely/not/here/.env.local', {}), false);
});
