import { createServer } from 'node:http';
import { join } from 'node:path';
import { createApp, DEFAULT_DB, PROJECT_ROOT } from './app.js';
import { loadEnvFile } from './env.js';

// Load gitignored local settings before reading process.env below.
loadEnvFile(join(PROJECT_ROOT, '.env.local'));

const port = Number(process.env.PORT ?? 4321);
const host = process.env.HOST ?? '127.0.0.1';
const dbPath = process.env.MEMORA_DB ?? DEFAULT_DB;
const seed = process.env.MEMORA_SEED !== '0';

const app = createApp({ dbPath, seed });
const server = createServer(app.handler);

server.listen(port, host, () => {
  const shown = host === '0.0.0.0' ? 'localhost' : host;
  console.log('');
  console.log('  Memora is running');
  console.log(`  http://${shown}:${port}`);
  console.log(`  database: ${dbPath}`);
  console.log('  press Ctrl+C to stop');
  console.log('');
});

let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n[memora] ${signal} received, shutting down…`);
  const timer = setTimeout(() => process.exit(1), 5000);
  server.close(() => {
    clearTimeout(timer);
    app.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
