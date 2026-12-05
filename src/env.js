import { readFileSync } from 'node:fs';

/**
 * Minimal `.env` reader for local secrets. Supports `KEY=value`, `#` comments
 * and single/double quoted values. Existing environment variables win, which
 * matches how dotenv is normally used.
 *
 * Returns true when the file existed and was read.
 */
export function loadEnvFile(file, env = process.env) {
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return false;
  }

  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 1) continue;

    const key = line.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key in env) continue;

    let value = line.slice(separator + 1).trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote)) {
      value = value.slice(1, -1);
    } else {
      const comment = value.indexOf(' #');
      if (comment !== -1) value = value.slice(0, comment).trim();
    }
    env[key] = value;
  }

  return true;
}
