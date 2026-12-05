import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS,
  MINUTE_MS,
  RATINGS,
  formatInterval,
  previewIntervals,
  schedule,
} from '../src/scheduler.js';

const NOW = Date.UTC(2026, 0, 15, 10, 0, 0);

function newCard(overrides = {}) {
  return {
    state: 'new',
    learning_step: 0,
    interval_days: 0,
    ease: 2.5,
    reps: 0,
    lapses: 0,
    introduced_at: null,
    last_reviewed_at: null,
    ...overrides,
  };
}

test('new card: Good starts a one-minute learning step', () => {
  const next = schedule(newCard(), RATINGS.GOOD, NOW);
  assert.equal(next.state, 'learning');
  assert.equal(next.learning_step, 0);
  assert.equal(next.reps, 1);
  assert.equal(next.due, NOW + MINUTE_MS);
  assert.equal(next.introduced_at, NOW);
});

test('new card: Hard waits five minutes, Again one minute', () => {
  assert.equal(schedule(newCard(), RATINGS.HARD, NOW).due, NOW + 5 * MINUTE_MS);
  assert.equal(schedule(newCard(), RATINGS.AGAIN, NOW).due, NOW + MINUTE_MS);
});

test('new card: Easy graduates immediately to four days', () => {
  const next = schedule(newCard(), RATINGS.EASY, NOW);
  assert.equal(next.state, 'review');
  assert.equal(next.interval_days, 4);
  assert.equal(next.due, NOW + 4 * DAY_MS);
  assert.equal(next.introduced_at, NOW);
});

test('learning: Good advances through steps then graduates', () => {
  const first = schedule(newCard(), RATINGS.GOOD, NOW);
  const second = schedule(first, RATINGS.GOOD, NOW + MINUTE_MS);
  assert.equal(second.state, 'learning');
  assert.equal(second.learning_step, 1);
  assert.equal(second.due, NOW + MINUTE_MS + 10 * MINUTE_MS);

  const graduated = schedule(second, RATINGS.GOOD, NOW + 11 * MINUTE_MS);
  assert.equal(graduated.state, 'review');
  assert.equal(graduated.interval_days, 1);
  assert.equal(graduated.due, NOW + 11 * MINUTE_MS + DAY_MS);
});

test('review: Good multiplies the interval by ease', () => {
  const card = newCard({ state: 'review', interval_days: 2.5, ease: 2.5, reps: 3 });
  const next = schedule(card, RATINGS.GOOD, NOW);
  assert.equal(next.interval_days, 6.25);
  assert.equal(next.due, NOW + 6.25 * DAY_MS);
  assert.equal(next.ease, 2.5);
});

test('review: Hard shrinks ease and only grows the interval slightly', () => {
  const card = newCard({ state: 'review', interval_days: 10, ease: 2.5, reps: 3 });
  const next = schedule(card, RATINGS.HARD, NOW);
  assert.equal(next.interval_days, 12);
  assert.equal(next.ease, 2.35);
});

test('review: Easy grows interval and ease', () => {
  const card = newCard({ state: 'review', interval_days: 10, ease: 2.5, reps: 3 });
  const next = schedule(card, RATINGS.EASY, NOW);
  assert.equal(next.interval_days, 32.5);
  assert.equal(next.ease, 2.65);
});

test('review: Again enters relearning, counts a lapse and drops ease', () => {
  const card = newCard({ state: 'review', interval_days: 20, ease: 2.5, reps: 5, lapses: 1 });
  const next = schedule(card, RATINGS.AGAIN, NOW);
  assert.equal(next.state, 'relearning');
  assert.equal(next.lapses, 2);
  assert.equal(next.ease, 2.3);
  assert.equal(next.due, NOW + 10 * MINUTE_MS);
});

test('relearning: Good returns to review at one day', () => {
  const card = newCard({
    state: 'relearning',
    learning_step: 0,
    interval_days: 40,
    ease: 2.2,
    reps: 6,
    lapses: 1,
  });
  const next = schedule(card, RATINGS.GOOD, NOW);
  assert.equal(next.state, 'review');
  assert.equal(next.interval_days, 1);
  assert.equal(next.due, NOW + DAY_MS);
});

test('ease never falls below 1.3', () => {
  const card = newCard({ state: 'review', interval_days: 10, ease: 1.3 });
  const next = schedule(card, RATINGS.AGAIN, NOW);
  assert.equal(next.ease, 1.3);
});

test('ease never rises above 3.0 and intervals cap at 365 days', () => {
  const card = newCard({ state: 'review', interval_days: 300, ease: 3.0 });
  const next = schedule(card, RATINGS.EASY, NOW);
  assert.equal(next.ease, 3.0);
  assert.equal(next.interval_days, 365);
  assert.equal(next.due, NOW + 365 * DAY_MS);
});

test('invalid ratings are rejected', () => {
  assert.throws(() => schedule(newCard(), 0, NOW), /rating/);
  assert.throws(() => schedule(newCard(), 5, NOW), /rating/);
  assert.throws(() => schedule(newCard(), 2.5, NOW), /rating/);
});

test('previews cover all four ratings with readable labels', () => {
  const previews = previewIntervals(newCard(), NOW);
  assert.deepEqual(Object.keys(previews), ['1', '2', '3', '4']);
  assert.equal(previews[1].label, '1 min');
  assert.equal(previews[3].label, '1 min');
  assert.equal(previews[4].label, '4 d');
});

test('formatInterval handles minute to year ranges', () => {
  assert.equal(formatInterval(30_000), '<1 min');
  assert.equal(formatInterval(MINUTE_MS), '1 min');
  assert.equal(formatInterval(60 * MINUTE_MS), '1 h');
  assert.equal(formatInterval(3 * DAY_MS), '3 d');
  assert.equal(formatInterval(60 * DAY_MS), '2.0 mo');
  assert.equal(formatInterval(800 * DAY_MS), '2.2 y');
});
