/**
 * The timer as a pure state machine: (state, event, config, now) → new state
 * plus the things to do in RemNote. It imports nothing, so it can be tested
 * without RemNote.
 */

export type TimeoutAction = 'warn' | 'reveal' | 'reveal-forgot';

export interface Config {
  /** False while the timer is switched off. */
  enabled: boolean;
  /** Time allowed on the question side. */
  questionMs: number;
  action: TimeoutAction;
  /** 'reveal-forgot' only: how long the answer stays up before the card is rated. */
  answerMs: number;
  /** 'reveal-forgot' only: suspend after this many unattended cards in a row. */
  maxUnattended: number;
}

export type Countdown =
  | { totalMs: number; paused: false; endsAt: number }
  | { totalMs: number; paused: true; remainingMs: number };

export type Phase =
  /** Switched off by the user. */
  | { kind: 'off' }
  /** Nothing to time: not in the queue, not a flashcard, or looking back at an old card. */
  | { kind: 'idle' }
  /** Question side showing, countdown running or paused. */
  | { kind: 'question'; cardId: string; countdown: Countdown }
  /** 'warn' mode: out of time, waiting for the user to reveal. */
  | { kind: 'timeup'; cardId: string }
  /** 'reveal-forgot' mode: the timer revealed the answer and is counting down to rating it. */
  | { kind: 'answer'; cardId: string; countdown: Countdown }
  /** Answer showing, nothing scheduled. */
  | { kind: 'revealed'; cardId: string; byTimer: boolean }
  /** The timer asked RemNote to rate the card and is waiting for the next one. */
  | { kind: 'rating'; cardId: string }
  /** Too many unattended cards in a row; waiting for any sign of the user. */
  | { kind: 'suspended'; cardId: string };

export interface State {
  phase: Phase;
  /** Cards in a row that the timer both revealed and rated. */
  unattended: number;
  /** Until this time, a "card completed" event is the timer's own rating, not the user's. */
  ownRatingUntil: number;
}

export type TimerEvent =
  /** What the queue is showing right now. Safe to send repeatedly. */
  | { type: 'card'; cardId: string | undefined; revealed: boolean; lookback: boolean }
  /** RemNote reports that an answer was revealed. */
  | { type: 'revealed'; cardId?: string }
  /** RemNote reports that a card was rated or otherwise completed. */
  | { type: 'completed' }
  /** The user left the queue. */
  | { type: 'exit' }
  /** A countdown reached zero. */
  | { type: 'deadline' }
  /** The user clicked the timer or ran the pause command. */
  | { type: 'toggle-pause' }
  /** RemNote did not reveal the answer when asked. */
  | { type: 'reveal-failed'; cardId: string }
  /** RemNote did not rate the card when asked. */
  | { type: 'rate-failed'; cardId: string };

export type Effect =
  | { type: 'show-answer'; cardId: string }
  | { type: 'rate-forgot'; cardId: string }
  | { type: 'toast'; message: string };

export interface Result {
  state: State;
  effects: Effect[];
}

export const INITIAL_STATE: State = { phase: { kind: 'idle' }, unattended: 0, ownRatingUntil: 0 };

export const MESSAGES = {
  suspended: (n: number) =>
    `Card Timer stopped after ${n} unattended cards in a row. Click the timer to carry on.`,
  revealFailed: "Card Timer couldn't reveal the answer, so it will only warn on this card.",
  rateFailed:
    "Card Timer couldn't rate this card. If this keeps happening, raise the plugin's permission level (see its README).",
};

/** How long after asking for a rating a "completed" event still counts as ours. */
const OWN_RATING_WINDOW_MS = 5000;
/** A timeout may fire a few milliseconds early; treat that as on time. */
const EARLY_TOLERANCE_MS = 50;

export function step(prev: State, event: TimerEvent, config: Config, now: number): Result {
  if (!config.enabled) {
    return prev.phase.kind === 'off'
      ? same(prev)
      : next({ phase: { kind: 'off' }, unattended: 0, ownRatingUntil: 0 });
  }
  // Just switched back on: start from a clean slate.
  const state: State = prev.phase.kind === 'off' ? INITIAL_STATE : prev;
  const phase = state.phase;

  switch (event.type) {
    case 'card': {
      if (event.cardId === undefined || event.lookback) {
        return phase.kind === 'idle' ? same(state) : next({ ...state, phase: { kind: 'idle' } });
      }
      if ('cardId' in phase && phase.cardId === event.cardId) {
        const onQuestion = phase.kind === 'question' || phase.kind === 'timeup';
        const onAnswer =
          phase.kind === 'answer' || phase.kind === 'revealed' || phase.kind === 'rating';
        // Already tracking this card in a matching state: nothing to do.
        if ((onQuestion && !event.revealed) || (onAnswer && event.revealed)) return same(state);
        if (phase.kind === 'suspended' && !event.revealed && shouldSuspend(state, config)) {
          return same(state);
        }
        // The answer is up but we never revealed it, so the user did.
        if ((onQuestion || phase.kind === 'suspended') && event.revealed) {
          return next(revealedByUser(state, event.cardId));
        }
        // Otherwise the same card is being shown again from the top: fall through.
      }
      return startCard(state, event.cardId, event.revealed, config, now);
    }

    case 'revealed': {
      if (phase.kind !== 'question' && phase.kind !== 'timeup' && phase.kind !== 'suspended') {
        return same(state); // our own reveal echoing back, or nothing being timed
      }
      if (event.cardId !== undefined && event.cardId !== phase.cardId) return same(state);
      return next(revealedByUser(state, phase.cardId));
    }

    case 'completed': {
      if (now <= state.ownRatingUntil) return next({ ...state, ownRatingUntil: 0 });
      return state.unattended === 0 ? same(state) : next({ ...state, unattended: 0 });
    }

    case 'exit':
      return next(INITIAL_STATE);

    case 'deadline': {
      if (phase.kind === 'question' && isDue(phase.countdown, now)) {
        const { cardId } = phase;
        if (config.action === 'warn') return next({ ...state, phase: { kind: 'timeup', cardId } });
        const reveal: Effect = { type: 'show-answer', cardId };
        if (config.action === 'reveal') {
          return next({ ...state, phase: { kind: 'revealed', cardId, byTimer: true } }, [reveal]);
        }
        const countdown = running(config.answerMs, now);
        return next({ ...state, phase: { kind: 'answer', cardId, countdown } }, [reveal]);
      }
      if (phase.kind === 'answer' && isDue(phase.countdown, now)) {
        const { cardId } = phase;
        if (config.action !== 'reveal-forgot') {
          // The setting changed while the answer was up: leave the rating to the user.
          return next({ ...state, phase: { kind: 'revealed', cardId, byTimer: true } });
        }
        return next(
          {
            phase: { kind: 'rating', cardId },
            unattended: state.unattended + 1,
            ownRatingUntil: now + OWN_RATING_WINDOW_MS,
          },
          [{ type: 'rate-forgot', cardId }]
        );
      }
      return same(state);
    }

    case 'toggle-pause': {
      const present: State = { ...state, unattended: 0 };
      if (phase.kind === 'question' || phase.kind === 'answer') {
        return next({ ...present, phase: { ...phase, countdown: toggle(phase.countdown, now) } });
      }
      if (phase.kind === 'suspended') {
        const countdown = running(config.questionMs, now);
        return next({ ...present, phase: { kind: 'question', cardId: phase.cardId, countdown } });
      }
      return state.unattended === 0 ? same(state) : next(present);
    }

    case 'reveal-failed': {
      const waiting = phase.kind === 'answer' || (phase.kind === 'revealed' && phase.byTimer);
      if (!waiting || phase.cardId !== event.cardId) return same(state);
      return next({ ...state, phase: { kind: 'timeup', cardId: event.cardId } }, [
        { type: 'toast', message: MESSAGES.revealFailed },
      ]);
    }

    case 'rate-failed': {
      if (phase.kind !== 'rating' || phase.cardId !== event.cardId) return same(state);
      return next(
        {
          phase: { kind: 'revealed', cardId: event.cardId, byTimer: true },
          unattended: Math.max(0, state.unattended - 1),
          ownRatingUntil: 0,
        },
        [{ type: 'toast', message: MESSAGES.rateFailed }]
      );
    }
  }
}

/** When the controller should wake up next, or null if nothing is counting down. */
export function deadlineOf(state: State): number | null {
  const { phase } = state;
  if ((phase.kind === 'question' || phase.kind === 'answer') && !phase.countdown.paused) {
    return phase.countdown.endsAt;
  }
  return null;
}

export function remainingMs(countdown: Countdown, now: number): number {
  return countdown.paused ? countdown.remainingMs : Math.max(0, countdown.endsAt - now);
}

function startCard(
  state: State,
  cardId: string,
  revealed: boolean,
  config: Config,
  now: number
): Result {
  if (revealed) return next({ ...state, phase: { kind: 'revealed', cardId, byTimer: false } });
  if (shouldSuspend(state, config)) {
    const already = state.phase.kind === 'suspended';
    return next(
      { ...state, phase: { kind: 'suspended', cardId } },
      already ? [] : [{ type: 'toast', message: MESSAGES.suspended(state.unattended) }]
    );
  }
  const countdown = running(config.questionMs, now);
  return next({ ...state, phase: { kind: 'question', cardId, countdown } });
}

function shouldSuspend(state: State, config: Config): boolean {
  return config.action === 'reveal-forgot' && state.unattended >= config.maxUnattended;
}

function revealedByUser(state: State, cardId: string): State {
  return { ...state, unattended: 0, phase: { kind: 'revealed', cardId, byTimer: false } };
}

function running(totalMs: number, now: number): Countdown {
  return { totalMs, paused: false, endsAt: now + totalMs };
}

function toggle(countdown: Countdown, now: number): Countdown {
  return countdown.paused
    ? { totalMs: countdown.totalMs, paused: false, endsAt: now + countdown.remainingMs }
    : { totalMs: countdown.totalMs, paused: true, remainingMs: remainingMs(countdown, now) };
}

function isDue(countdown: Countdown, now: number): boolean {
  return !countdown.paused && now >= countdown.endsAt - EARLY_TOLERANCE_MS;
}

function next(state: State, effects: Effect[] = []): Result {
  return { state, effects };
}

function same(state: State): Result {
  return { state, effects: [] };
}
