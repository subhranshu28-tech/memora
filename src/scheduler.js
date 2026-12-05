/**
 * Memora scheduling engine.
 *
 * A small, deterministic SM-2 descendant with explicit learning steps.
 * Every function receives `now` so behaviour is fully testable.
 *
 * Ratings: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy.
 */

export const RATINGS = Object.freeze({
  AGAIN: 1,
  HARD: 2,
  GOOD: 3,
  EASY: 4,
});

export const LEARNING_STEPS_MIN = Object.freeze([1, 10]);
export const RELEARNING_STEPS_MIN = Object.freeze([10]);
export const GRADUATING_INTERVAL_DAYS = 1;
export const EASY_GRADUATING_INTERVAL_DAYS = 4;
export const MIN_EASE = 1.3;
export const MAX_EASE = 3.0;
export const MAX_INTERVAL_DAYS = 365;
export const DEFAULT_EASE = 2.5;

export const DAY_MS = 86_400_000;
export const MINUTE_MS = 60_000;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function assertRating(rating) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 4) {
    throw new Error(`rating must be an integer between 1 and 4, got ${rating}`);
  }
}

/**
 * Compute the next scheduling state for a card.
 *
 * @param {object} card  current card row (state, learning_step, interval_days, ease, ...)
 * @param {number} rating  1..4
 * @param {number} now  epoch milliseconds
 * @returns {object} fields to merge into the card row
 */
export function schedule(card, rating, now = Date.now()) {
  assertRating(rating);

  const current = {
    state: card.state ?? 'new',
    learning_step: card.learning_step ?? 0,
    interval_days: card.interval_days ?? 0,
    ease: card.ease ?? DEFAULT_EASE,
    lapses: card.lapses ?? 0,
    reps: card.reps ?? 0,
    introduced_at: card.introduced_at ?? null,
    last_reviewed_at: card.last_reviewed_at ?? null,
  };

  const base = {
    reps: current.reps + 1,
    lapses: current.lapses,
    ease: current.ease,
    interval_days: current.interval_days,
    learning_step: current.learning_step,
    state: current.state,
    introduced_at: current.introduced_at ?? now,
    last_reviewed_at: now,
  };

  const inMinutes = (minutes) => now + minutes * MINUTE_MS;
  const inDays = (days) => now + days * DAY_MS;

  if (current.state === 'new') {
    if (rating === RATINGS.EASY) {
      return {
        ...base,
        state: 'review',
        learning_step: 0,
        interval_days: EASY_GRADUATING_INTERVAL_DAYS,
        due: inDays(EASY_GRADUATING_INTERVAL_DAYS),
      };
    }
    if (rating === RATINGS.GOOD) {
      return { ...base, state: 'learning', learning_step: 0, due: inMinutes(LEARNING_STEPS_MIN[0]) };
    }
    if (rating === RATINGS.HARD) {
      return { ...base, state: 'learning', learning_step: 0, due: inMinutes(5) };
    }
    return { ...base, state: 'learning', learning_step: 0, due: inMinutes(LEARNING_STEPS_MIN[0]) };
  }

  if (current.state === 'learning' || current.state === 'relearning') {
    const steps = current.state === 'learning' ? LEARNING_STEPS_MIN : RELEARNING_STEPS_MIN;
    const step = clamp(current.learning_step, 0, steps.length - 1);

    if (rating === RATINGS.AGAIN) {
      return { ...base, state: current.state, learning_step: 0, due: inMinutes(steps[0]) };
    }
    if (rating === RATINGS.HARD) {
      return {
        ...base,
        state: current.state,
        learning_step: step,
        due: inMinutes(Math.max(5, steps[step])),
      };
    }
    if (rating === RATINGS.EASY) {
      const days = EASY_GRADUATING_INTERVAL_DAYS;
      return {
        ...base,
        state: 'review',
        learning_step: 0,
        interval_days: days,
        ease: clamp(current.ease + 0.05, MIN_EASE, MAX_EASE),
        due: inDays(days),
      };
    }
    // Good: advance one learning step, or graduate.
    if (step < steps.length - 1) {
      return {
        ...base,
        state: current.state,
        learning_step: step + 1,
        due: inMinutes(steps[step + 1]),
      };
    }
    const days = GRADUATING_INTERVAL_DAYS;
    return {
      ...base,
      state: 'review',
      learning_step: 0,
      interval_days: days,
      due: inDays(days),
    };
  }

  // Review state.
  if (rating === RATINGS.AGAIN) {
    return {
      ...base,
      state: 'relearning',
      learning_step: 0,
      lapses: current.lapses + 1,
      ease: clamp(current.ease - 0.2, MIN_EASE, MAX_EASE),
      interval_days: Math.max(1, current.interval_days),
      due: inMinutes(RELEARNING_STEPS_MIN[0]),
    };
  }

  let interval;
  if (rating === RATINGS.HARD) {
    interval = Math.max(1, current.interval_days * 1.2);
    base.ease = clamp(current.ease - 0.15, MIN_EASE, MAX_EASE);
  } else if (rating === RATINGS.GOOD) {
    interval = Math.max(1, current.interval_days * current.ease);
  } else {
    interval = Math.max(1, current.interval_days * current.ease * 1.3);
    base.ease = clamp(current.ease + 0.15, MIN_EASE, MAX_EASE);
  }

  interval = Math.min(MAX_INTERVAL_DAYS, interval);
  // Keep the value readable while preserving sub-day precision.
  interval = Math.round(interval * 100) / 100;

  return {
    ...base,
    state: 'review',
    learning_step: 0,
    interval_days: interval,
    due: inDays(interval),
  };
}

/** Human-friendly duration for interval previews. */
export function formatInterval(ms) {
  if (!Number.isFinite(ms) || ms < 60_000) return '<1 min';
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)} h`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)} d`;
  const months = days / 30;
  if (months < 12) return `${months.toFixed(months < 10 ? 1 : 0)} mo`;
  return `${(days / 365).toFixed(1)} y`;
}

/** Interval previews for the four rating buttons. */
export function previewIntervals(card, now = Date.now()) {
  const previews = {};
  for (const rating of Object.values(RATINGS)) {
    const next = schedule(card, rating, now);
    previews[rating] = {
      due: next.due,
      label: formatInterval(Math.max(0, next.due - now)),
    };
  }
  return previews;
}
