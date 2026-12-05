import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Config, INITIAL_STATE, type State, deadlineOf, step } from '../src/lib/machine';
import { describe as view, formatTime } from '../src/lib/view';

const config: Config = {
  enabled: true,
  questionMs: 10_000,
  action: 'reveal-forgot',
  answerMs: 5000,
  maxUnattended: 3,
};
const T0 = 1_000_000;
const card = (cardId: string, revealed = false) =>
  ({ type: 'card', cardId, revealed, lookback: false }) as const;

function started(): State {
  return step(INITIAL_STATE, card('a'), config, T0).state;
}

describe('state machine', () => {
  it('starts a countdown for a new card', () => {
    const state = started();
    assert.deepEqual(state.phase, {
      kind: 'question',
      cardId: 'a',
      countdown: { totalMs: 10_000, paused: false, endsAt: T0 + 10_000 },
    });
    assert.equal(deadlineOf(state), T0 + 10_000);
  });

  it('ignores repeated reports of the card it is already timing', () => {
    const state = started();
    const again = step(state, card('a'), config, T0 + 4000);
    assert.equal(again.state, state, 'same object back: the countdown is not restarted');
  });

  it('ignores a deadline that is not due', () => {
    const state = started();
    assert.equal(step(state, { type: 'deadline' }, config, T0 + 5000).state, state);
  });

  it('ignores a reveal reported for a different card', () => {
    const state = started();
    assert.equal(step(state, { type: 'revealed', cardId: 'zzz' }, config, T0 + 1).state, state);
  });

  it('asks for the answer, then for a Forgot rating', () => {
    const revealed = step(started(), { type: 'deadline' }, config, T0 + 10_000);
    assert.deepEqual(revealed.effects, [{ type: 'show-answer', cardId: 'a' }]);
    assert.equal(revealed.state.phase.kind, 'answer');
    assert.equal(deadlineOf(revealed.state), T0 + 15_000);

    const rated = step(revealed.state, { type: 'deadline' }, config, T0 + 15_000);
    assert.deepEqual(rated.effects, [{ type: 'rate-forgot', cardId: 'a' }]);
    assert.deepEqual(rated.state.phase, { kind: 'rating', cardId: 'a' });
    assert.equal(rated.state.unattended, 1);
  });

  it('does not rate if the mode was changed while the answer was up', () => {
    const revealed = step(started(), { type: 'deadline' }, config, T0 + 10_000).state;
    const result = step(
      revealed,
      { type: 'deadline' },
      { ...config, action: 'reveal' },
      T0 + 15_000
    );
    assert.deepEqual(result.effects, []);
    assert.deepEqual(result.state.phase, { kind: 'revealed', cardId: 'a', byTimer: true });
  });

  it('has no deadline while paused', () => {
    const paused = step(started(), { type: 'toggle-pause' }, config, T0 + 3000).state;
    assert.equal(deadlineOf(paused), null);
    const resumed = step(paused, { type: 'toggle-pause' }, config, T0 + 60_000).state;
    assert.equal(deadlineOf(resumed), T0 + 67_000);
  });

  it('turns off from any state and comes back clean', () => {
    const off = step(started(), card('a'), { ...config, enabled: false }, T0 + 1).state;
    assert.deepEqual(off.phase, { kind: 'off' });
    assert.equal(deadlineOf(off), null);
    const on = step(off, card('a'), config, T0 + 2).state;
    assert.equal(on.phase.kind, 'question');
  });

  it('shows a card that loads already revealed without timing it', () => {
    const state = step(INITIAL_STATE, card('a', true), config, T0).state;
    assert.deepEqual(state.phase, { kind: 'revealed', cardId: 'a', byTimer: false });
  });
});

describe('what the widget shows', () => {
  it('formats time, rounding up', () => {
    assert.equal(formatTime(10_000), '10s');
    assert.equal(formatTime(9001), '10s');
    assert.equal(formatTime(1), '1s');
    assert.equal(formatTime(0), '0s');
    assert.equal(formatTime(61_000), '1:01');
    assert.equal(formatTime(600_000), '10:00');
  });

  it('counts down green, then amber for the last quarter', () => {
    const state = started();
    assert.deepEqual(view(state, T0), {
      label: '10s',
      hint: 'Click to pause',
      fraction: 1,
      tone: 'ok',
      clickable: true,
    });
    assert.equal(view(state, T0 + 5000).fraction, 0.5);
    assert.equal(view(state, T0 + 7400).tone, 'ok');
    assert.equal(view(state, T0 + 7600).tone, 'warn');
    assert.equal(view(state, T0 + 99_000).fraction, 0);
  });

  it('is empty when there is nothing to time', () => {
    assert.deepEqual(view(INITIAL_STATE, T0), {
      label: '',
      hint: '',
      fraction: 0,
      tone: 'muted',
      clickable: false,
    });
  });

  it('describes every other phase', () => {
    const paused = step(started(), { type: 'toggle-pause' }, config, T0 + 2500).state;
    assert.equal(view(paused, T0 + 50_000).label, 'Paused · 8s');

    const answer = step(started(), { type: 'deadline' }, config, T0 + 10_000).state;
    assert.equal(view(answer, T0 + 12_000).label, 'Forgot in 3s');
    assert.equal(view(answer, T0 + 12_000).tone, 'danger');

    const rating = step(answer, { type: 'deadline' }, config, T0 + 15_000).state;
    assert.equal(view(rating, T0 + 15_000).label, 'Rated Forgot');

    const warned = step(
      started(),
      { type: 'deadline' },
      { ...config, action: 'warn' },
      T0 + 10_000
    );
    assert.equal(view(warned.state, T0 + 10_000).label, "Time's up");

    const off = step(started(), card('a'), { ...config, enabled: false }, T0).state;
    assert.equal(view(off, T0).label, 'Timer off');
    assert.equal(view(off, T0).clickable, true);

    const suspended = step({ ...INITIAL_STATE, unattended: 3 }, card('a'), config, T0);
    assert.equal(view(suspended.state, T0).label, 'Timer stopped');
    assert.equal(suspended.effects.length, 1);
  });
});
