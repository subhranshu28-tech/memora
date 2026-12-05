/* Memora client — a small hand-written SPA with no build step. */

const viewEl = document.getElementById('view');
const toastRoot = document.getElementById('toast-root');
const modalRoot = document.getElementById('modal-root');

const state = {
  decks: [],
  stats: null,
  settings: null,
  route: null,
  session: null,
  theme: document.documentElement.dataset.theme || 'dark',
};

const DECK_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#f472b6', '#60a5fa', '#a78bfa', '#34d399', '#fb7185'];

const LONG_DATE = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const NUM = new Intl.NumberFormat();
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/* ------------------------------------------------------------------ utils */

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPES[char]);
const icon = (name, cls = '') =>
  `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const plural = (count, singular, pluralWord = `${singular}s`) =>
  `${NUM.format(count)} ${count === 1 ? singular : pluralWord}`;

function tint(hex, alpha = 0.16) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!match) return `rgba(124, 140, 255, ${alpha})`;
  const value = parseInt(match[1], 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

function relativeDue(ts, now = Date.now()) {
  const diff = ts - now;
  if (diff <= 0) return 'now';
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d`;
  return SHORT_DATE.format(ts);
}

function tagsOf(card) {
  return String(card.tags || '')
    .split(/[,;]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 6);
}

function cardStateChip(card) {
  if (card.state === 'new') return '<span class="chip chip-new">New</span>';
  const labels = { learning: 'Learning', review: 'Review', relearning: 'Relearning' };
  const classes = { learning: 'chip-learning', review: 'chip-review', relearning: 'chip-learning' };
  return `<span class="chip ${classes[card.state] || 'chip-state'}">${labels[card.state] || 'Card'} · ${esc(relativeDue(card.due))}</span>`;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new Error(data?.error?.message || `Request failed (${res.status}).`);
  }
  return data;
}

function toast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `${icon(type === 'error' ? 'x' : type === 'success' ? 'check' : 'info')}<span>${esc(message)}</span>`;
  toastRoot.append(el);
  const life = type === 'error' ? 5200 : 3200;
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  }, life);
}

/* ---------------------------------------------------------------- theming */

function applyTheme(theme, persist = true) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = state.theme;
  if (persist) {
    try {
      localStorage.setItem('memora-theme', state.theme);
    } catch {
      /* ignore */
    }
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', state.theme === 'light' ? '#f4f6fb' : '#090e1c');
  updateThemeControls();
}

function updateThemeControls() {
  const label = state.theme === 'dark' ? 'Light mode' : 'Dark mode';
  document.querySelectorAll('.theme-btn .theme-label').forEach((el) => {
    el.textContent = label;
  });
  document.querySelectorAll('[data-theme-choice]').forEach((el) => {
    el.setAttribute('aria-pressed', String(el.dataset.themeChoice === state.theme));
  });
}

/* ---------------------------------------------------------------- routing */

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = new URLSearchParams(query || '');

  if (parts.length === 0) return { name: 'home' };
  if (parts[0] === 'decks' && parts[1]) return { name: 'deck', id: parts[1] };
  if (parts[0] === 'decks') return { name: 'decks' };
  if (parts[0] === 'study') return { name: 'study', deckId: params.get('deck') || null };
  if (parts[0] === 'stats') return { name: 'stats' };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'notfound' };
}

function setNav(route) {
  const map = { home: 'study', study: 'study', decks: 'decks', deck: 'decks', stats: 'stats', settings: 'settings' };
  const active = map[route.name] || '';
  document.querySelectorAll('.nav-link[data-nav]').forEach((link) => {
    if (link.dataset.nav === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

let routeToken = 0;

async function route({ scroll = true } = {}) {
  const token = ++routeToken;
  const current = parseHash();
  state.route = current;
  setNav(current);
  if (scroll) window.scrollTo(0, 0);
  viewEl.innerHTML = loadingView(current);

  try {
    if (current.name === 'home') await renderHome(token);
    else if (current.name === 'decks') await renderDecks(token);
    else if (current.name === 'deck') await renderDeck(token, current.id);
    else if (current.name === 'study') await renderStudy(token, current.deckId);
    else if (current.name === 'stats') await renderStats(token);
    else if (current.name === 'settings') await renderSettings(token);
    else if (token === routeToken) {
      viewEl.innerHTML = notFoundView();
      document.title = 'Not found — Memora';
    }
  } catch (error) {
    if (token !== routeToken) return;
    console.error(error);
    if (current.name === 'study') state.session = null;
    viewEl.innerHTML = errorView(error);
    document.title = 'Error — Memora';
  }
}

async function refreshPreservingScroll() {
  const y = window.scrollY;
  resetSession();
  await route({ scroll: false });
  window.scrollTo(0, y);
}

function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

/* --------------------------------------------------------------- fragments */

function loadingView(current) {
  if (current.name === 'study') {
    return `<div class="study">
      <div class="skeleton" style="height:40px"></div>
      <div class="skeleton" style="height:340px"></div>
      <div class="skeleton" style="height:52px"></div>
    </div>`;
  }
  return `<div class="loading-page">
    <div class="skeleton" style="height:168px"></div>
    <div class="stat-grid">${'<div class="skeleton" style="height:104px"></div>'.repeat(4)}</div>
    <div class="skeleton" style="height:240px"></div>
  </div>`;
}

function errorView(error) {
  return `<div class="empty" style="margin-top:10vh">
    <div class="empty-icon">${icon('info')}</div>
    <h3>Something went wrong</h3>
    <p>${esc(error?.message || 'The page could not be loaded.')}</p>
    <button class="btn btn-primary" data-action="retry">Try again</button>
  </div>`;
}

function notFoundView() {
  return `<div class="empty" style="margin-top:10vh">
    <div class="empty-icon">${icon('search')}</div>
    <h3>Page not found</h3>
    <p>That route does not exist. Head back to your study dashboard.</p>
    <a class="btn btn-primary" href="#/">Go home</a>
  </div>`;
}

function pageHead(title, subtitle, actions = '') {
  return `<div class="page-head">
    <div><h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </div>`;
}

function deckCard(deck) {
  const total = Number(deck.total) || 0;
  const due = Number(deck.due) || 0;
  const fresh = Number(deck.new) || 0;
  const started = Math.max(0, total - fresh);
  const pct = total === 0 ? 0 : Math.round((started / total) * 100);
  const color = deck.color || '#6366f1';
  return `<article class="deck-card" style="--deck-color:${esc(color)}">
    <div class="deck-top">
      <div class="deck-badge" style="background:${tint(color)};color:${esc(color)}">${esc(initials(deck.name))}</div>
      <div style="min-width:0">
        <a class="deck-name" href="#/decks/${encodeURIComponent(deck.id)}">${esc(deck.name)}</a>
        <p class="deck-desc">${esc(deck.description || 'No description yet.')}</p>
      </div>
    </div>
    <div class="deck-stats">
      ${due > 0 ? `<span class="chip chip-due">${NUM.format(due)} due</span>` : ''}
      ${fresh > 0 ? `<span class="chip chip-new">${NUM.format(fresh)} new</span>` : ''}
      <span class="chip">${plural(total, 'card')}</span>
    </div>
    <div class="deck-progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
    <div class="deck-foot">
      <span class="count">${pct}% started</span>
      <div class="deck-actions">
        <a class="btn btn-soft btn-sm" href="#/study?deck=${encodeURIComponent(deck.id)}">${icon('play')} Study</a>
      </div>
    </div>
  </article>`;
}

/* ------------------------------------------------------------------- home */

async function renderHome(token) {
  const [deckResult, stats] = await Promise.all([api('/api/decks'), api('/api/stats')]);
  if (token !== routeToken) return;
  state.decks = deckResult.decks;
  state.stats = stats;

  const due = stats.due.now;
  const fresh = stats.due.newAvailable;
  const ready = due + fresh;
  const goal = Math.max(1, stats.today.goal);
  const pct = Math.min(100, Math.round((stats.today.reviews / goal) * 100));
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  let headline;
  let sub;
  if (ready > 0) {
    headline = `You have <span class="accent">${NUM.format(ready)} cards</span> to recall.`;
    const bits = [];
    if (due > 0) bits.push(`${NUM.format(due)} due`);
    if (fresh > 0) bits.push(`${NUM.format(fresh)} new`);
    sub = `${bits.join(' · ')}. A short session now beats a long one tomorrow.`;
  } else if (stats.due.nextDue) {
    headline = 'Nothing due right now.';
    sub = `Your next card comes back ${relativeDue(stats.due.nextDue)}. Enjoy the gap — it is part of the method.`;
  } else {
    headline = 'Your schedule is clear.';
    sub = 'Add cards to a deck and start building long-term memory.';
  }

  const topDecks = deckResult.decks.slice(0, 3);
  const deckSection = topDecks.length
    ? `<div class="deck-grid">${topDecks.map(deckCard).join('')}</div>`
    : `<div class="empty">
        <div class="empty-icon">${icon('decks')}</div>
        <h3>No decks yet</h3>
        <p>Decks keep related cards together. Create your first one to begin.</p>
        <button class="btn btn-primary" data-action="new-deck">${icon('plus')} New deck</button>
      </div>`;

  viewEl.innerHTML = `
    <section class="hero">
      <div>
        <p class="hero-date">${esc(LONG_DATE.format(new Date()))} · ${greeting}</p>
        <h1>${headline}</h1>
        <p class="hero-sub">${esc(sub)}</p>
        <div class="hero-actions">
          ${ready > 0
            ? `<a class="btn btn-primary btn-lg" href="#/study">${icon('play')} Start studying</a>`
            : `<a class="btn btn-primary btn-lg" href="#/decks">${icon('plus')} Add cards</a>`}
          <a class="btn btn-ghost" href="#/decks">Browse decks</a>
        </div>
      </div>
      <div class="hero-ring" style="--pct:${pct}" role="img" aria-label="${stats.today.reviews} of ${goal} reviews today">
        <div class="hero-ring-inner">
          <strong>${NUM.format(stats.today.reviews)}</strong>
          <span>of ${NUM.format(goal)} today</span>
        </div>
      </div>
    </section>

    <div class="stat-grid">
      <div class="stat">
        <div class="stat-top"><span>Current streak</span>${icon('flame')}</div>
        <strong>${NUM.format(stats.streak)} <small>${stats.streak === 1 ? 'day' : 'days'}</small></strong>
        <span class="stat-note">${stats.streak > 0 ? 'Keep the chain alive.' : 'Review today to start one.'}</span>
      </div>
      <div class="stat">
        <div class="stat-top"><span>Reviews today</span>${icon('target')}</div>
        <strong>${NUM.format(stats.today.reviews)}</strong>
        <span class="stat-note">Daily goal ${NUM.format(stats.today.goal)}</span>
      </div>
      <div class="stat">
        <div class="stat-top"><span>Recall rate</span>${icon('check')}</div>
        <strong>${stats.retention30 === null ? '—' : `${stats.retention30}<small>%</small>`}</strong>
        <span class="stat-note">Last 30 days</span>
      </div>
      <div class="stat">
        <div class="stat-top"><span>Cards</span>${icon('decks')}</div>
        <strong>${NUM.format(stats.totals.cards)}</strong>
        <span class="stat-note">Across ${plural(stats.totals.decks, 'deck')}</span>
      </div>
    </div>

    <section class="section">
      <div class="section-head">
        <h2>Your decks</h2>
        <a href="#/decks">View all ${icon('chevron-right')}</a>
      </div>
      ${deckSection}
    </section>`;

  document.title = 'Study — Memora';
}

/* ------------------------------------------------------------------ decks */

async function renderDecks(token) {
  const { decks } = await api('/api/decks');
  if (token !== routeToken) return;
  state.decks = decks;

  viewEl.innerHTML = `
    ${pageHead('Decks', 'Every deck is a small library of things worth remembering.', `<button class="btn btn-primary" data-action="new-deck">${icon('plus')} New deck</button>`)}
    ${decks.length
      ? `<div class="deck-grid">${decks.map(deckCard).join('')}</div>`
      : `<div class="empty">
          <div class="empty-icon">${icon('decks')}</div>
          <h3>Start your first deck</h3>
          <p>A deck can be a language, a course, a set of definitions — anything you want to keep.</p>
          <button class="btn btn-primary" data-action="new-deck">${icon('plus')} Create a deck</button>
        </div>`}`;

  document.title = 'Decks — Memora';
}

/* ------------------------------------------------------------ deck detail */

async function renderDeck(token, deckId) {
  let deck;
  let cards;
  try {
    const [listResult, cardsResult] = await Promise.all([
      api('/api/decks'),
      api(`/api/decks/${encodeURIComponent(deckId)}/cards?limit=2000`),
    ]);
    deck = listResult.decks.find((item) => item.id === deckId);
    cards = cardsResult.cards;
    if (!deck) throw new Error('Deck not found.');
    state.decks = listResult.decks;
  } catch (error) {
    if (token !== routeToken) return;
    if (error.message.toLowerCase().includes('not found')) {
      viewEl.innerHTML = notFoundView();
      document.title = 'Deck not found — Memora';
      return;
    }
    throw error;
  }
  if (token !== routeToken) return;

  const total = Number(deck.total) || 0;
  const fresh = Number(deck.new) || 0;
  const due = Number(deck.due) || 0;
  const started = Math.max(0, total - fresh);
  const pct = total === 0 ? 0 : Math.round((started / total) * 100);
  const color = deck.color || '#6366f1';

  const rows = cards
    .map((card) => {
      const tags = tagsOf(card)
        .map((tag) => `<span class="tag">${esc(tag)}</span>`)
        .join('');
      const search = [card.front, card.back, card.notes, card.tags].join(' ').toLowerCase();
      return `<div class="card-row" data-card-id="${esc(card.id)}" data-search="${esc(search)}">
        <div class="card-row-main">
          <div class="card-row-front">${esc(card.front)}</div>
          <div class="card-row-back">${esc(card.back)}</div>
          <div class="card-row-meta">
            ${cardStateChip(card)}
            ${tags}
            ${card.notes ? '<span class="tag">Notes</span>' : ''}
          </div>
        </div>
        <div class="card-row-actions">
          <button class="icon-btn" type="button" data-action="edit-card" data-id="${esc(card.id)}" data-deck="${esc(deck.id)}" aria-label="Edit card">${icon('edit')}</button>
          <button class="icon-btn danger" type="button" data-action="delete-card" data-id="${esc(card.id)}" data-deck="${esc(deck.id)}" aria-label="Delete card">${icon('trash')}</button>
        </div>
      </div>`;
    })
    .join('');

  viewEl.innerHTML = `
    <a class="back-link" href="#/decks">${icon('arrow-left')} All decks</a>
    <div class="deck-header">
      <div class="deck-badge" style="background:${tint(color)};color:${esc(color)}">${esc(initials(deck.name))}</div>
      <div class="deck-header-main">
        <h1>${esc(deck.name)}</h1>
        <p>${esc(deck.description || 'No description yet.')}</p>
        <div class="deck-metrics">
          <div class="metric"><strong>${NUM.format(total)}</strong><span>Cards</span></div>
          <div class="metric"><strong>${NUM.format(due)}</strong><span>Due now</span></div>
          <div class="metric"><strong>${NUM.format(fresh)}</strong><span>New</span></div>
          <div class="metric"><strong>${pct}%</strong><span>Started</span></div>
        </div>
      </div>
      <div class="deck-header-actions">
        ${total > 0 ? `<a class="btn btn-primary" href="#/study?deck=${encodeURIComponent(deck.id)}">${icon('play')} Study</a>` : ''}
        <button class="btn btn-ghost" data-action="add-card" data-deck="${esc(deck.id)}">${icon('plus')} Add card</button>
        <button class="icon-btn" data-action="edit-deck" data-id="${esc(deck.id)}" aria-label="Edit deck">${icon('edit')}</button>
        <a class="icon-btn" href="/api/decks/${encodeURIComponent(deck.id)}/export" download aria-label="Export deck as CSV">${icon('download')}</a>
        <button class="icon-btn danger" data-action="delete-deck" data-id="${esc(deck.id)}" aria-label="Delete deck">${icon('trash')}</button>
      </div>
    </div>

    <div class="toolbar">
      <div class="search">
        ${icon('search')}
        <input id="card-search" type="search" placeholder="Search cards…" autocomplete="off" aria-label="Search cards">
      </div>
      <button class="btn btn-ghost btn-sm" data-action="import-deck" data-id="${esc(deck.id)}">${icon('upload')} Import CSV</button>
      <a class="btn btn-ghost btn-sm" href="/api/decks/${encodeURIComponent(deck.id)}/export" download>${icon('download')} Export</a>
    </div>

    ${total === 0
      ? `<div class="empty">
          <div class="empty-icon">${icon('book')}</div>
          <h3>This deck is empty</h3>
          <p>Add your first card, or import a CSV with front, back, notes and tags columns.</p>
          <div class="data-actions">
            <button class="btn btn-primary" data-action="add-card" data-deck="${esc(deck.id)}">${icon('plus')} Add card</button>
            <button class="btn btn-ghost" data-action="import-deck" data-id="${esc(deck.id)}">${icon('upload')} Import CSV</button>
          </div>
        </div>`
      : `<div class="card-list">${rows}</div>
        <div class="list-foot">
          <span id="card-count">${plural(total, 'card')}</span>
          <span>Click a card to edit it</span>
        </div>`}`;

  const search = document.getElementById('card-search');
  if (search) {
    const countEl = document.getElementById('card-count');
    search.addEventListener('input', () => {
      const query = search.value.trim().toLowerCase();
      let visible = 0;
      viewEl.querySelectorAll('.card-row').forEach((row) => {
        const show = !query || (row.dataset.search || '').includes(query);
        row.hidden = !show;
        if (show) visible += 1;
      });
      if (countEl) {
        countEl.textContent = query ? `${NUM.format(visible)} of ${plural(total, 'card')}` : plural(total, 'card');
      }
    });
  }

  document.title = `${deck.name} — Memora`;
}

/* ------------------------------------------------------------------ study */

function resetSession() {
  state.session = null;
}

async function renderStudy(token, deckId) {
  const key = deckId || 'all';
  if (!state.session || state.session.key !== key) {
    state.session = {
      key,
      deckId,
      loading: true,
      queue: [],
      index: 0,
      revealed: false,
      results: { 1: 0, 2: 0, 3: 0, 4: 0 },
      history: [],
      startedAt: Date.now(),
      cardShownAt: Date.now(),
      done: false,
      saving: false,
      empty: null,
    };
    const suffix = deckId ? `?deckId=${encodeURIComponent(deckId)}` : '';
    const data = await api(`/api/study/queue${suffix}`);
    if (token !== routeToken) return;

    const session = state.session;
    session.queue = data.cards;
    session.counts = data.counts;
    session.loading = false;

    if (session.queue.length === 0) {
      let empty = { deckTotal: null, nextDue: null, newTotal: 0, newAvailable: 0, deckName: null };
      try {
        if (deckId) {
          const [deckResult, cardsResult, stats] = await Promise.all([
            api(`/api/decks/${encodeURIComponent(deckId)}`),
            api(`/api/decks/${encodeURIComponent(deckId)}/cards?limit=1`),
            api('/api/stats'),
          ]);
          empty = {
            deckTotal: cardsResult.total,
            nextDue: stats.due.nextDue,
            newTotal: stats.due.newTotal,
            newAvailable: stats.due.newAvailable,
            deckName: deckResult.deck.name,
          };
        } else {
          const stats = await api('/api/stats');
          empty = {
            deckTotal: null,
            nextDue: stats.due.nextDue,
            newTotal: stats.due.newTotal,
            newAvailable: stats.due.newAvailable,
            deckName: null,
          };
        }
      } catch {
        /* Empty state is still useful without extra context. */
      }
      session.empty = empty;
    }
  }

  renderSession();
  document.title = 'Study — Memora';
}

function renderSession() {
  const session = state.session;
  if (!session) return;
  if (session.loading) {
    viewEl.innerHTML = loadingView({ name: 'study' });
    return;
  }
  if (session.queue.length === 0) {
    renderStudyEmpty();
    return;
  }
  if (session.done) {
    renderSummary();
    return;
  }

  const card = session.queue[session.index];
  const total = session.queue.length;
  const progress = Math.round((session.index / total) * 100);
  const deckName = card.deck_name || state.decks.find((deck) => deck.id === session.deckId)?.name || 'All decks';
  const deckColor = card.deck_color || '#6366f1';
  const tags = tagsOf(card)
    .map((tag) => `<span class="tag">${esc(tag)}</span>`)
    .join('');
  const previews = card.previews || {};
  const backLink = session.deckId ? `#/decks/${encodeURIComponent(session.deckId)}` : '#/';
  const longFront = String(card.front || '').length > 140 ? 'long' : '';
  const longBack = String(card.back || '').length > 260 ? 'long' : '';

  const rateLabels = [
    ['1', 'Again', 'rate-again'],
    ['2', 'Hard', 'rate-hard'],
    ['3', 'Good', 'rate-good'],
    ['4', 'Easy', 'rate-easy'],
  ];

  viewEl.innerHTML = `<div class="study">
    <div class="study-top">
      <a class="icon-btn" href="${backLink}" aria-label="End session">${icon('x')}</a>
      <div class="study-progress" role="progressbar" aria-valuenow="${session.index}" aria-valuemin="0" aria-valuemax="${total}">
        <span style="width:${progress}%"></span>
      </div>
      <span class="study-count">${session.index + 1} / ${total}</span>
    </div>

    <div class="study-context">
      <span class="study-deck" style="--deck-color:${esc(deckColor)}"><span class="dot"></span>${esc(deckName)}</span>
      ${session.history.length ? `<button class="undo-btn" type="button" data-action="undo">${icon('undo')} Undo last review <kbd>U</kbd></button>` : ''}
    </div>

    <article class="flashcard" aria-live="polite">
      <div class="flashcard-tags">${tags}</div>
      <div class="flashcard-front ${longFront}">${esc(card.front)}</div>
      ${session.revealed
        ? `<div class="flashcard-divider"></div>
           <div class="flashcard-answer-label">Answer</div>
           <div class="flashcard-back ${longBack}">${esc(card.back)}</div>
           ${card.notes ? `<div class="flashcard-notes">${esc(card.notes)}</div>` : ''}`
        : `<p class="flashcard-hint">${icon('sparkles')} Try to recall the answer before revealing it.</p>`}
    </article>

    <div class="study-actions">
      ${session.revealed
        ? `<div class="rating-grid">
            ${rateLabels
              .map(
                ([key, label, cls]) => `<button class="rate-btn ${cls}" type="button" data-action="rate" data-rating="${key}" aria-label="${label}">
                  <span>${label}</span>
                  <small>${esc(previews[key]?.label || '')}</small>
                  <kbd>${key}</kbd>
                </button>`,
              )
              .join('')}
          </div>`
        : `<button class="reveal-btn" type="button" data-action="reveal">
            ${icon('sparkles')} Show answer <kbd>Space</kbd>
          </button>`}
    </div>
  </div>`;
}

function renderStudyEmpty() {
  const session = state.session;
  const empty = session.empty || {};
  const isDeck = Boolean(session.deckId);
  const deckIsEmpty = isDeck && empty.deckTotal === 0;

  let title = 'Nothing due right now';
  let copy = 'Your cards will come back when they are due. That gap is the point of spaced repetition.';
  if (deckIsEmpty) {
    title = `No cards in ${empty.deckName || 'this deck'} yet`;
    copy = 'Add a card or import a CSV to give this deck something to remember.';
  } else if (empty.nextDue) {
    copy = `Your next card comes back ${relativeDue(empty.nextDue)}. Come back then — not sooner.`;
  } else if (empty.newTotal > 0 && empty.newAvailable === 0) {
    title = 'Daily new-card limit reached';
    copy = 'You have more new cards waiting. Raise the daily limit in Settings or continue tomorrow.';
  } else if (empty.newTotal === 0) {
    title = 'You reviewed everything';
    copy = 'Every card in your library is scheduled for the future. Add more cards whenever you are ready.';
  }

  viewEl.innerHTML = `<div class="summary">
    <div class="summary-icon">${icon(deckIsEmpty ? 'book' : 'check')}</div>
    <h1>${esc(title)}</h1>
    <p>${esc(copy)}</p>
    <div class="summary-actions">
      <a class="btn btn-primary" href="#/">Back home</a>
      ${isDeck
        ? `<a class="btn btn-ghost" href="#/decks/${encodeURIComponent(session.deckId)}">${icon('decks')} Open deck</a>`
        : `<a class="btn btn-ghost" href="#/decks">${icon('decks')} Browse decks</a>`}
      ${deckIsEmpty ? `<button class="btn btn-ghost" data-action="add-card" data-deck="${esc(session.deckId)}">${icon('plus')} Add card</button>` : ''}
    </div>
  </div>`;
}

function renderSummary() {
  const session = state.session;
  const total = session.results[1] + session.results[2] + session.results[3] + session.results[4];
  const minutes = Math.max(1, Math.round((Date.now() - session.startedAt) / 60_000));
  const recall = total === 0 ? 0 : Math.round(((total - session.results[1]) / total) * 100);
  const deckName = session.deckId ? state.decks.find((item) => item.id === session.deckId)?.name : null;

  viewEl.innerHTML = `<div class="summary">
    <div class="summary-icon">${icon('check')}</div>
    <h1>Session complete</h1>
    <p>${esc(deckName ? `${deckName} · ${plural(total, 'review')} in ${minutes} min` : `${plural(total, 'review')} in ${minutes} min`)}</p>
    <div class="summary-stats">
      <div class="summary-stat"><strong>${session.results[1]}</strong><span>Again</span></div>
      <div class="summary-stat"><strong>${session.results[2]}</strong><span>Hard</span></div>
      <div class="summary-stat"><strong>${session.results[3]}</strong><span>Good</span></div>
      <div class="summary-stat"><strong>${session.results[4]}</strong><span>Easy</span></div>
    </div>
    <p class="summary-meta">${recall}% recalled without pressing Again.</p>
    <div class="summary-actions">
      <button class="btn btn-primary" type="button" data-action="study-more">${icon('play')} Study more</button>
      <a class="btn btn-ghost" href="#/">Back home</a>
      ${session.history.length ? `<button class="btn btn-soft" type="button" data-action="undo">${icon('undo')} Undo last</button>` : ''}
    </div>
  </div>`;
}

function revealCard() {
  const session = state.session;
  if (!session || session.loading || session.done || session.revealed) return;
  session.revealed = true;
  renderSession();
}

async function gradeCard(rating) {
  const session = state.session;
  if (!session || session.loading || session.done || !session.revealed || session.saving) return;
  if (![1, 2, 3, 4].includes(rating)) return;

  const card = session.queue[session.index];
  session.saving = true;
  document.querySelectorAll('.rate-btn').forEach((btn) => {
    btn.disabled = true;
  });

  try {
    const response = await api('/api/study/review', {
      method: 'POST',
      body: {
        cardId: card.id,
        rating,
        durationMs: Date.now() - session.cardShownAt,
      },
    });
    session.history.push({ index: session.index, reviewId: response.review.id, rating });
    session.results[rating] += 1;
    session.index += 1;
    session.revealed = false;
    session.saving = false;
    session.cardShownAt = Date.now();
    if (session.index >= session.queue.length) session.done = true;
    renderSession();
  } catch (error) {
    session.saving = false;
    document.querySelectorAll('.rate-btn').forEach((btn) => {
      btn.disabled = false;
    });
    toast(error.message, 'error');
  }
}

async function undoLastReview() {
  const session = state.session;
  if (!session || session.history.length === 0) return;
  const last = session.history[session.history.length - 1];
  try {
    await api(`/api/reviews/${encodeURIComponent(last.reviewId)}`, { method: 'DELETE' });
    session.history.pop();
    session.results[last.rating] = Math.max(0, session.results[last.rating] - 1);
    session.index = last.index;
    session.revealed = false;
    session.done = false;
    session.cardShownAt = Date.now();
    renderSession();
    toast('Last review undone.', 'info');
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ stats */

function heatLevel(count) {
  if (count <= 0) return '';
  if (count < 5) return 'l1';
  if (count < 10) return 'l2';
  if (count < 20) return 'l3';
  return 'l4';
}

async function renderStats(token) {
  const [stats, { decks }] = await Promise.all([api('/api/stats'), api('/api/decks')]);
  if (token !== routeToken) return;
  state.stats = stats;
  state.decks = decks;

  const ratings = stats.ratings30;
  const rated = ratings[1] + ratings[2] + ratings[3] + ratings[4];
  const heatTotal = stats.heatmap.reduce((sum, day) => sum + day.count, 0);
  const segments = [
    { key: 1, label: 'Again', color: 'var(--bad)', count: ratings[1] },
    { key: 2, label: 'Hard', color: 'var(--warn)', count: ratings[2] },
    { key: 3, label: 'Good', color: 'var(--good)', count: ratings[3] },
    { key: 4, label: 'Easy', color: 'var(--easy)', count: ratings[4] },
  ];

  const heatmap = stats.heatmap
    .map(
      (day) =>
        `<span class="heat-cell ${heatLevel(day.count)}" title="${esc(`${day.count} ${day.count === 1 ? 'review' : 'reviews'} on ${SHORT_DATE.format(new Date(`${day.date}T12:00:00`))}`)}"></span>`,
    )
    .join('');

  const ratingBar = rated === 0
    ? '<div class="rating-bar"></div>'
    : `<div class="rating-bar">${segments
        .map((segment) => `<span style="width:${(segment.count / rated) * 100}%;background:${segment.color}"></span>`)
        .join('')}</div>`;

  const deckRows = decks
    .map(
      (deck) => `<tr>
        <td><span class="breakdown-name"><span class="dot" style="background:${esc(deck.color)}"></span>${esc(deck.name)}</span></td>
        <td class="num">${NUM.format(deck.due)}</td>
        <td class="num">${NUM.format(deck.new)}</td>
        <td class="num">${NUM.format(deck.total)}</td>
      </tr>`,
    )
    .join('');

  viewEl.innerHTML = `
    ${pageHead('Statistics', 'The evidence behind your memory, in numbers.')}
    <div class="stat-cards">
      <div class="big-stat">
        <span class="label">${icon('flame')} Current streak</span>
        <strong>${NUM.format(stats.streak)}</strong>
        <span class="sub">${stats.streak === 1 ? 'day in a row' : 'days in a row'}</span>
      </div>
      <div class="big-stat">
        <span class="label">${icon('target')} Reviews today</span>
        <strong>${NUM.format(stats.today.reviews)}</strong>
        <span class="sub">Goal ${NUM.format(stats.today.goal)} · ${NUM.format(stats.today.newCards)} new cards</span>
      </div>
      <div class="big-stat">
        <span class="label">${icon('check')} Recall rate</span>
        <strong>${stats.retention30 === null ? '—' : `${stats.retention30}%`}</strong>
        <span class="sub">Last 30 days · ${plural(rated, 'review')}</span>
      </div>
      <div class="big-stat">
        <span class="label">${icon('decks')} Library</span>
        <strong>${NUM.format(stats.totals.cards)}</strong>
        <span class="sub">${plural(stats.totals.decks, 'deck')} · ${plural(stats.totals.reviews, 'review', 'reviews')} all time</span>
      </div>
    </div>

    <section class="section">
      <div class="section-head">
        <h2>Review activity</h2>
        <span class="muted small">Last 90 days · ${plural(heatTotal, 'review')}</span>
      </div>
      <div class="panel heatmap-panel">
        <div class="heatmap-wrap">
          <div class="heatmap" role="img" aria-label="Review activity over the last 90 days">${heatmap}</div>
        </div>
        <div class="heat-legend">
          <span>Less</span>
          <span class="heat-cell"></span>
          <span class="heat-cell l1"></span>
          <span class="heat-cell l2"></span>
          <span class="heat-cell l3"></span>
          <span class="heat-cell l4"></span>
          <span>More</span>
        </div>
      </div>
    </section>

    <div class="two-col">
      <div class="panel rating-panel">
        <div class="section-head" style="margin-bottom:0">
          <h2>How it felt</h2>
          <span class="muted small">30 days</span>
        </div>
        ${ratingBar}
        <div class="rating-legend">
          ${segments
            .map(
              (segment) => `<div class="rating-legend-item">
                <span class="swatch" style="background:${segment.color}"></span>
                ${segment.label}
                <strong>${NUM.format(segment.count)}</strong>
              </div>`,
            )
            .join('')}
        </div>
        <p class="muted small" style="margin-top:16px">Retention counts every review you did not rate “Again”. Hard answers still count as recalled.</p>
      </div>

      <div class="panel heatmap-panel">
        <div class="section-head" style="margin-bottom:8px">
          <h2>Due by deck</h2>
          <span class="muted small">${plural(stats.due.now, 'card')} due</span>
        </div>
        ${decks.length
          ? `<table class="breakdown-table">
              <thead><tr><th>Deck</th><th style="text-align:right">Due</th><th style="text-align:right">New</th><th>Total</th></tr></thead>
              <tbody>${deckRows}</tbody>
            </table>`
          : '<p class="muted small" style="padding-top:10px">No decks yet.</p>'}
      </div>
    </div>`;

  document.title = 'Statistics — Memora';
}

/* --------------------------------------------------------------- settings */

async function renderSettings(token) {
  const { settings } = await api('/api/settings');
  if (token !== routeToken) return;
  state.settings = settings;

  viewEl.innerHTML = `
    ${pageHead('Settings', 'Tune the pace. Everything is stored on this device.')}
    <div class="settings">
      <section class="panel setting-card">
        <h2>Study limits</h2>
        <p>Limits apply across all decks and reset at local midnight.</p>
        <div class="setting-row">
          <div class="setting-row-label">
            <strong>New cards per day</strong>
            <span>How many cards you have never seen can enter your queue each day.</span>
          </div>
          <input class="number-input" id="new-per-day" type="number" min="0" max="500" step="1" value="${Number(settings.new_per_day)}" aria-label="New cards per day">
        </div>
        <div class="setting-row">
          <div class="setting-row-label">
            <strong>Maximum reviews per day</strong>
            <span>A safety valve for very large backlogs. The default is generous.</span>
          </div>
          <input class="number-input" id="max-reviews" type="number" min="0" max="5000" step="10" value="${Number(settings.max_reviews_per_day)}" aria-label="Maximum reviews per day">
        </div>
        <div class="setting-row">
          <div class="setting-row-label"><strong>Keep it sustainable</strong><span>20 new cards a day is about 100–150 reviews a week once they mature.</span></div>
          <button class="btn btn-primary" type="button" data-action="save-settings">Save limits</button>
        </div>
      </section>

      <section class="panel setting-card">
        <h2>Appearance</h2>
        <p>Memora follows your choice on this device.</p>
        <div class="setting-row">
          <div class="setting-row-label"><strong>Theme</strong><span>Dark is easier at night; light is easier in sunlight.</span></div>
          <div class="segmented" role="group" aria-label="Theme">
            <button type="button" data-theme-choice="dark" aria-pressed="${state.theme === 'dark'}">${icon('moon')} Dark</button>
            <button type="button" data-theme-choice="light" aria-pressed="${state.theme === 'light'}">${icon('sun')} Light</button>
          </div>
        </div>
      </section>

      <section class="panel setting-card">
        <h2>Your data</h2>
        <p>Export a JSON backup before moving devices. Restoring replaces everything currently stored.</p>
        <div class="setting-row">
          <div class="setting-row-label"><strong>Download backup</strong><span>Decks, cards, scheduling progress and settings in one file.</span></div>
          <a class="btn btn-ghost" href="/api/backup" download>${icon('download')} Download</a>
        </div>
        <div class="setting-row">
          <div class="setting-row-label"><strong>Restore backup</strong><span>Choose a Memora JSON backup. This cannot be undone.</span></div>
          <button class="btn btn-ghost" type="button" data-action="restore-backup">${icon('upload')} Restore</button>
        </div>
        <input id="restore-file" type="file" accept="application/json,.json" hidden>
      </section>

      <section class="panel setting-card">
        <h2>Keyboard shortcuts</h2>
        <p>Study without reaching for the mouse.</p>
        <div class="shortcut-list">
          <div><span>Show answer</span><kbd>Space</kbd></div>
          <div><span>Again</span><kbd>1</kbd></div>
          <div><span>Hard</span><kbd>2</kbd></div>
          <div><span>Good</span><kbd>3</kbd></div>
          <div><span>Easy</span><kbd>4</kbd></div>
          <div><span>Undo last review</span><kbd>U</kbd></div>
        </div>
      </section>

      <section class="panel setting-card">
        <h2>About</h2>
        <p>A local-first spaced repetition app for things worth keeping.</p>
        <div class="about-line"><span>Version</span><strong>1.0.0</strong></div>
        <div class="about-line"><span>Storage</span><strong>SQLite on this device</strong></div>
        <div class="about-line"><span>Scheduling</span><strong>SM-2 with learning steps</strong></div>
        <div class="about-line"><span>Network</span><strong>None — fully offline</strong></div>
      </section>
    </div>`;

  const restoreInput = document.getElementById('restore-file');
  if (restoreInput) restoreInput.addEventListener('change', handleRestoreFile);
  updateThemeControls();
  document.title = 'Settings — Memora';
}

/* ----------------------------------------------------------------- modals */

let modalSequence = 0;

function closeModal() {
  const dialog = modalRoot.querySelector('dialog');
  if (dialog?.open) dialog.close();
}

function openModal({
  title,
  subtitle = '',
  body = '',
  submitLabel = 'Save',
  cancelLabel = 'Cancel',
  danger = false,
  hideSubmit = false,
  footLeft = '',
  onSubmit = null,
  onMount = null,
}) {
  closeModal();
  modalSequence += 1;
  const id = `memora-modal-${modalSequence}`;

  modalRoot.innerHTML = `<dialog class="modal" id="${id}" aria-labelledby="${id}-title">
    <form class="modal-card" novalidate>
      <div class="modal-head">
        <div class="modal-head-main">
          <h2 id="${id}-title">${esc(title)}</h2>
          ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
        </div>
        <button class="modal-close" type="button" data-modal-close aria-label="Close">${icon('x')}</button>
      </div>
      <div class="modal-body">
        ${body}
        <div class="modal-error" role="alert"></div>
      </div>
      <div class="modal-foot">
        ${footLeft}
        <button class="btn btn-ghost" type="button" data-modal-close>${esc(cancelLabel)}</button>
        ${hideSubmit ? '' : `<button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="submit">${esc(submitLabel)}</button>`}
      </div>
    </form>
  </dialog>`;

  const dialog = modalRoot.querySelector('dialog');
  const form = dialog.querySelector('form');
  const errorBox = dialog.querySelector('.modal-error');

  const setError = (message) => {
    errorBox.textContent = message;
    errorBox.classList.add('visible');
  };

  dialog.querySelectorAll('[data-modal-close]').forEach((button) => {
    button.addEventListener('click', () => dialog.close());
  });

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  dialog.addEventListener('close', () => {
    if (modalRoot.firstElementChild === dialog) modalRoot.innerHTML = '';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!onSubmit) {
      dialog.close();
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await onSubmit(new FormData(form), { dialog, form, setError });
      dialog.close();
    } catch (error) {
      setError(error.message || 'Something went wrong.');
      if (submit) submit.disabled = false;
    }
  });

  dialog.showModal();
  if (onMount) onMount(dialog, form);
  const firstField = form.querySelector('input:not([type="hidden"]), textarea, select');
  firstField?.focus();
  return dialog;
}

function confirmModal({ title, message, confirmLabel = 'Confirm', danger = true }) {
  return new Promise((resolve) => {
    let settled = false;
    const dialog = openModal({
      title,
      body: `<p class="muted" style="font-size:.92rem;line-height:1.6">${esc(message)}</p>`,
      submitLabel: confirmLabel,
      danger,
      onSubmit: async () => {
        settled = true;
        resolve(true);
      },
    });
    dialog.addEventListener('close', () => {
      if (!settled) resolve(false);
    });
  });
}

/* ------------------------------------------------------------ deck modals */

function deckById(id) {
  return state.decks.find((deck) => deck.id === id) || null;
}

function openDeckModal(deck = null) {
  let selected = deck?.color || DECK_COLORS[0];
  const swatches = DECK_COLORS.map(
    (color) =>
      `<button class="color-swatch" type="button" data-color-choice="${color}" style="background:${color}" aria-pressed="${color === selected}" aria-label="Color ${color}"></button>`,
  ).join('');

  openModal({
    title: deck ? 'Edit deck' : 'New deck',
    subtitle: deck ? 'Update the name, description or color.' : 'Group related cards into a deck.',
    body: `
      <div class="field">
        <label for="deck-name">Name</label>
        <input id="deck-name" name="name" required maxlength="80" value="${esc(deck?.name || '')}" placeholder="e.g. Biology — Cell Structure">
      </div>
      <div class="field">
        <label for="deck-description">Description</label>
        <textarea id="deck-description" name="description" maxlength="400" placeholder="What is this deck for?">${esc(deck?.description || '')}</textarea>
      </div>
      <div class="field">
        <label>Color</label>
        <div class="color-row">${swatches}</div>
        <input type="hidden" name="color" value="${selected}">
      </div>`,
    submitLabel: deck ? 'Save deck' : 'Create deck',
    onMount(dialog, form) {
      const hidden = form.querySelector('input[name="color"]');
      form.querySelectorAll('[data-color-choice]').forEach((button) => {
        button.addEventListener('click', () => {
          selected = button.dataset.colorChoice;
          hidden.value = selected;
          form.querySelectorAll('[data-color-choice]').forEach((item) => {
            item.setAttribute('aria-pressed', String(item.dataset.colorChoice === selected));
          });
        });
      });
    },
    onSubmit: async (formData) => {
      const payload = {
        name: String(formData.get('name') || '').trim(),
        description: String(formData.get('description') || '').trim(),
        color: String(formData.get('color') || ''),
      };
      if (!payload.name) throw new Error('Give the deck a name.');
      if (deck) {
        await api(`/api/decks/${encodeURIComponent(deck.id)}`, { method: 'PATCH', body: payload });
        toast('Deck updated.', 'success');
        await refreshPreservingScroll();
      } else {
        const result = await api('/api/decks', { method: 'POST', body: payload });
        toast('Deck created.', 'success');
        location.hash = `#/decks/${encodeURIComponent(result.deck.id)}`;
      }
    },
  });
}

function openCardModal(deckId, card = null) {
  openModal({
    title: card ? 'Edit card' : 'Add a card',
    subtitle: card ? 'Fix a typo or improve the answer.' : 'Keep the front short and the answer precise.',
    body: `
      <div class="field">
        <label for="card-front">Front</label>
        <textarea id="card-front" name="front" required maxlength="4000" placeholder="The question, term or prompt">${esc(card?.front || '')}</textarea>
      </div>
      <div class="field">
        <label for="card-back">Back</label>
        <textarea id="card-back" name="back" required maxlength="8000" placeholder="The answer or explanation">${esc(card?.back || '')}</textarea>
      </div>
      <div class="field">
        <label for="card-notes">Notes <span class="muted">(optional)</span></label>
        <textarea id="card-notes" name="notes" maxlength="4000" placeholder="A mnemonic, example or extra context">${esc(card?.notes || '')}</textarea>
      </div>
      <div class="field">
        <label for="card-tags">Tags <span class="muted">(optional)</span></label>
        <input id="card-tags" name="tags" maxlength="500" value="${esc(card?.tags || '')}" placeholder="comma, separated, tags">
      </div>
      ${card && card.reps > 0
        ? `<label class="check-row"><input type="checkbox" name="reset" value="1"> Reset scheduling progress for this card</label>`
        : ''}`,
    submitLabel: card ? 'Save card' : 'Add card',
    onSubmit: async (formData) => {
      const payload = {
        front: String(formData.get('front') || '').trim(),
        back: String(formData.get('back') || '').trim(),
        notes: String(formData.get('notes') || '').trim(),
        tags: String(formData.get('tags') || '').trim(),
      };
      if (!payload.front || !payload.back) throw new Error('Both the front and the back are required.');
      if (card) {
        if (formData.get('reset')) payload.reset = true;
        await api(`/api/cards/${encodeURIComponent(card.id)}`, { method: 'PATCH', body: payload });
        toast('Card saved.', 'success');
      } else {
        await api(`/api/decks/${encodeURIComponent(deckId)}/cards`, { method: 'POST', body: payload });
        toast('Card added.', 'success');
      }
      await refreshPreservingScroll();
    },
  });
}

function openImportModal(deck) {
  openModal({
    title: 'Import cards',
    subtitle: `Add cards to ${deck.name} from a CSV file.`,
    body: `
      <div class="field">
        <label for="import-file">CSV file <span class="muted">(optional)</span></label>
        <input id="import-file" type="file" accept=".csv,.txt,text/csv,text/plain">
        <span class="hint">Choose a file or paste the rows below.</span>
      </div>
      <div class="field">
        <label for="import-csv">CSV rows</label>
        <textarea id="import-csv" name="csv" required rows="8" placeholder="front,back,notes,tags&#10;What is ATP?,The cell&#39;s energy currency,Produced by mitochondria,biology"></textarea>
        <span class="hint">A header row is optional. Use front/back, or question/answer. Quoted fields are supported.</span>
      </div>
      <p class="import-preview" id="import-preview"></p>`,
    submitLabel: 'Import cards',
    onMount(dialog, form) {
      const fileInput = form.querySelector('#import-file');
      const textarea = form.querySelector('#import-csv');
      const preview = form.querySelector('#import-preview');
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        textarea.value = await file.text();
        preview.textContent = `${file.name} loaded — review the rows before importing.`;
      });
      textarea.addEventListener('input', () => {
        const rows = textarea.value.split(/\r?\n/).filter((line) => line.trim()).length;
        preview.textContent = rows ? `${Math.max(0, rows - 1)} row(s) besides the header.` : '';
      });
    },
    onSubmit: async (formData) => {
      const csv = String(formData.get('csv') || '');
      if (!csv.trim()) throw new Error('Paste some CSV or choose a file first.');
      const result = await api(`/api/decks/${encodeURIComponent(deck.id)}/import`, {
        method: 'POST',
        body: { csv },
      });
      toast(`${plural(result.imported, 'card')} imported.`, 'success');
      await refreshPreservingScroll();
    },
  });
}

/* ------------------------------------------------------------------ actions */

async function saveSettings() {
  const newPerDay = Number(document.getElementById('new-per-day')?.value);
  const maxReviews = Number(document.getElementById('max-reviews')?.value);
  if (!Number.isFinite(newPerDay) || newPerDay < 0) throw new Error('New cards per day must be zero or more.');
  if (!Number.isFinite(maxReviews) || maxReviews < 0) throw new Error('Maximum reviews must be zero or more.');
  const { settings } = await api('/api/settings', {
    method: 'PATCH',
    body: { new_per_day: Math.round(newPerDay), max_reviews_per_day: Math.round(maxReviews) },
  });
  state.settings = settings;
  toast('Study limits saved.', 'success');
}

async function handleRestoreFile(event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    toast('That file is not valid JSON.', 'error');
    return;
  }
  if (data?.app !== 'memora' || !Array.isArray(data.decks) || !Array.isArray(data.cards)) {
    toast('That does not look like a Memora backup.', 'error');
    return;
  }
  const confirmed = await confirmModal({
    title: 'Replace everything?',
    message: `This will replace all current decks and cards with the backup (${plural(data.decks.length, 'deck')}, ${plural(data.cards.length, 'card')}). This cannot be undone.`,
    confirmLabel: 'Restore backup',
  });
  if (!confirmed) return;
  try {
    await api('/api/restore', { method: 'POST', body: { data } });
    toast('Backup restored.', 'success');
    state.session = null;
    navigate('#/');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function startStudy(deckId) {
  location.hash = deckId ? `#/study?deck=${encodeURIComponent(deckId)}` : '#/study';
}

/* ------------------------------------------------------------------ events */

document.addEventListener('click', async (event) => {
  const themeChoice = event.target.closest('[data-theme-choice]');
  if (themeChoice) {
    applyTheme(themeChoice.dataset.themeChoice);
    return;
  }

  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const id = target.dataset.id;

  try {
    switch (action) {
      case 'theme-toggle':
        applyTheme(state.theme === 'dark' ? 'light' : 'dark');
        break;

      case 'retry':
        await route();
        break;

      case 'new-deck':
        openDeckModal();
        break;

      case 'edit-deck': {
        const deck = deckById(id);
        if (deck) openDeckModal(deck);
        else {
          const { deck: fresh } = await api(`/api/decks/${encodeURIComponent(id)}`);
          openDeckModal(fresh);
        }
        break;
      }

      case 'delete-deck': {
        const deck = deckById(id);
        const confirmed = await confirmModal({
          title: 'Delete this deck?',
          message: `“${deck?.name || 'This deck'}” and all of its cards and review history will be permanently deleted.`,
          confirmLabel: 'Delete deck',
        });
        if (!confirmed) break;
        await api(`/api/decks/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('Deck deleted.', 'success');
        navigate('#/decks');
        break;
      }

      case 'add-card':
        openCardModal(target.dataset.deck || state.route?.id);
        break;

      case 'edit-card': {
        const { card } = await api(`/api/cards/${encodeURIComponent(id)}`);
        openCardModal(target.dataset.deck || card.deck_id, card);
        break;
      }

      case 'delete-card': {
        const confirmed = await confirmModal({
          title: 'Delete this card?',
          message: 'The card and its review history will be removed from this deck.',
          confirmLabel: 'Delete card',
        });
        if (!confirmed) break;
        await api(`/api/cards/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('Card deleted.', 'success');
        await refreshPreservingScroll();
        break;
      }

      case 'import-deck': {
        const deck = deckById(id);
        if (deck) openImportModal(deck);
        else {
          const { deck: fresh } = await api(`/api/decks/${encodeURIComponent(id)}`);
          openImportModal(fresh);
        }
        break;
      }

      case 'start-study':
        startStudy(target.dataset.deck || null);
        break;

      case 'reveal':
        revealCard();
        break;

      case 'rate':
        await gradeCard(Number(target.dataset.rating));
        break;

      case 'undo':
        await undoLastReview();
        break;

      case 'study-more':
        resetSession();
        await route();
        break;

      case 'save-settings':
        await saveSettings();
        break;

      case 'restore-backup': {
        const input = document.getElementById('restore-file');
        if (input) input.click();
        break;
      }

      default:
        break;
    }
  } catch (error) {
    console.error(error);
    toast(error.message || 'Something went wrong.', 'error');
  }
});

document.addEventListener('keydown', async (event) => {
  if (modalRoot.querySelector('dialog[open]')) return;
  if (event.target.matches('input, textarea, select, [contenteditable="true"]')) return;
  const session = state.session;
  if (!session || state.route?.name !== 'study' || session.loading || session.queue.length === 0) return;

  if (event.code === 'Space' || event.key === 'Enter') {
    if (!session.revealed && !session.done) {
      event.preventDefault();
      revealCard();
    }
    return;
  }

  if (session.revealed && !session.done && ['1', '2', '3', '4'].includes(event.key)) {
    event.preventDefault();
    await gradeCard(Number(event.key));
    return;
  }

  if (event.key.toLowerCase() === 'u' && session.history.length > 0) {
    event.preventDefault();
    await undoLastReview();
  }
});

window.addEventListener('hashchange', () => {
  resetSession();
  route();
});

/* -------------------------------------------------------------------- boot */

applyTheme(state.theme, false);
updateThemeControls();
route();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* Offline caching is optional; the app still works from the server. */
    });
  });
}
