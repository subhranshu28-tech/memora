/**
 * DOM smoke test: boots the real client bundle inside linkedom, against a
 * running Memora server. Run with: node scripts/ui-smoke.mjs http://127.0.0.1:4321
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseHTML } from 'linkedom';

const base = process.argv[2] || 'http://127.0.0.1:4321';
const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'public', 'index.html'), 'utf8');
const { window } = parseHTML(html);
const { document } = window;

const locationShim = { hash: '#/', protocol: 'http:', origin: base, href: `${base}/` };
const nativeFetch = globalThis.fetch;
const errors = [];

globalThis.window = window;
globalThis.document = document;
globalThis.location = locationShim;
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
};
globalThis.fetch = async (input, init) => {
  const url = new URL(input, base);
  const response = await nativeFetch(url, init);
  console.log('fetch', init?.method || 'GET', url.pathname, response.status);
  return response;
};

process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection:', error);
});
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

try {
  window.location = locationShim;
} catch {
  /* linkedom may expose a read-only location; the global shim is enough. */
}
window.scrollTo = () => {};
window.addEventListener('error', (event) => errors.push(event.message));

document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href^="#"]');
  if (link) {
    locationShim.hash = link.getAttribute('href');
    window.dispatchEvent(new window.Event('hashchange'));
  }
});

async function waitFor(predicate, label, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}. View text: ${document.querySelector('#view')?.textContent?.slice(0, 500)}`);
}

const view = () => document.querySelector('#view');
const text = () => view()?.textContent || '';
const click = (selector) => {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  element.click();
};

await import(`../public/js/app.js?smoke=${Date.now()}`);
await waitFor(() => /To recall|caught up|schedule is clear/i.test(text()), 'home screen');
console.log('home:', text().replace(/\s+/g, ' ').slice(0, 180));

const startHref = document.querySelector('a[href="#/study"]')?.getAttribute('href');
if (!startHref) throw new Error('No study link rendered');
locationShim.hash = startHref;
window.dispatchEvent(new window.Event('hashchange'));
await waitFor(() => text().includes('Show answer'), 'study card');
console.log('study:', text().replace(/\s+/g, ' ').slice(0, 180));

click('[data-action="reveal"]');
await waitFor(() => text().includes('Answer'), 'revealed answer');
const backText = document.querySelector('.flashcard-back')?.textContent || '';
if (!backText.trim()) throw new Error('Answer is empty after reveal');

const before = document.querySelector('.study-count')?.textContent;
click('[data-action="rate"][data-rating="3"]');
await waitFor(() => document.querySelector('.study-count')?.textContent !== before, 'next card or summary');
console.log('after rating:', text().replace(/\s+/g, ' ').slice(0, 180));

// Undo should return to the previous card without losing the review.
click('[data-action="undo"]');
await waitFor(
  () => document.querySelector('.study-count')?.textContent?.trim() === '1 / 20',
  'undo to the first card',
);
if (document.body.textContent.includes('Answer')) throw new Error('Undo left the answer revealed.');
console.log('undo: back to card 1');

locationShim.hash = '#/decks';
window.dispatchEvent(new window.Event('hashchange'));
await waitFor(() => text().includes('Everyday Science'), 'decks screen');
console.log('decks:', text().replace(/\s+/g, ' ').slice(0, 140));

const deckLink = [...document.querySelectorAll('.deck-card .deck-name')].find((link) =>
  link.textContent.includes('Everyday Science'),
);
if (!deckLink) throw new Error('Everyday Science deck link not rendered');
deckLink.click();
await waitFor(() => text().includes('Add card') && text().includes('Why is the sky blue?'), 'deck detail');
console.log('deck detail:', text().replace(/\s+/g, ' ').slice(0, 140));

const search = document.querySelector('#card-search');
search.value = 'sky';
search.dispatchEvent(new window.Event('input'));
const visible = [...document.querySelectorAll('.card-row')].filter((row) => !row.hidden);
if (visible.length !== 1) throw new Error(`Search should show 1 card, showed ${visible.length}`);
console.log('search: 1 matching card');

locationShim.hash = '#/stats';
window.dispatchEvent(new window.Event('hashchange'));
await waitFor(() => text().includes('Review activity'), 'stats screen');
console.log('stats:', text().replace(/\s+/g, ' ').slice(0, 140));

locationShim.hash = '#/settings';
window.dispatchEvent(new window.Event('hashchange'));
await waitFor(() => text().includes('Study limits'), 'settings screen');
console.log('settings:', text().replace(/\s+/g, ' ').slice(0, 140));

const themeBefore = document.documentElement.dataset.theme;
document.querySelector('.theme-btn').click();
if (document.documentElement.dataset.theme === themeBefore) throw new Error('Theme toggle did nothing');
console.log('theme:', themeBefore, '→', document.documentElement.dataset.theme);

if (errors.length) {
  console.error('Page errors:', errors);
  process.exit(1);
}
console.log('\nUI smoke test passed.');
