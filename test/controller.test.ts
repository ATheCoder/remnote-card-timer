import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { MAX_UNATTENDED, SETTINGS, STORAGE } from '../src/lib/constants';
import { Controller, toAction, toMs } from '../src/lib/controller';
import { remainingMs } from '../src/lib/machine';
import { FakeRemNote } from './fake-remnote';

let remnote: FakeRemNote;
let timer: Controller;

/** Let every queued promise run. setImmediate is not mocked, so this is real. */
async function settle() {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await timer.settled();
  }
}

/** Move the clock forward in small steps, letting async work finish in between. */
async function wait(seconds: number) {
  const total = Math.round(seconds * 1000);
  for (let elapsed = 0; elapsed < total; elapsed += 50) {
    mock.timers.tick(Math.min(50, total - elapsed));
    await settle();
  }
}

const phase = () => timer.snapshot().phase;
const actions = () => remnote.log.filter((entry) => !entry.startsWith('toast:'));
const toasts = () => remnote.log.filter((entry) => entry.startsWith('toast:'));

beforeEach(async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  remnote = new FakeRemNote();
  timer = new Controller(remnote);
  await timer.start();
  await settle();
});

afterEach(async () => {
  await timer.stop();
  mock.timers.reset();
});

describe('reveal mode (default)', () => {
  it('reveals the answer when time runs out, and never rates', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(9.5);
    assert.equal(phase().kind, 'question');
    assert.deepEqual(actions(), []);

    await wait(1);
    assert.deepEqual(actions(), ['reveal:a']);
    assert.deepEqual(phase(), { kind: 'revealed', cardId: 'a', byTimer: true });

    await wait(60);
    assert.deepEqual(actions(), ['reveal:a'], 'nothing else happens while the answer is up');
  });

  it('starts a fresh countdown on the next card after the user rates', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(11);
    remnote.userRates();
    await settle();
    const now = phase();
    assert.equal(now.kind, 'question');
    assert.equal(now.kind === 'question' && now.cardId, 'b');
    assert.equal(now.kind === 'question' && remainingMs(now.countdown, Date.now()), 10_000);

    await wait(10.5);
    assert.deepEqual(actions(), ['reveal:a', 'reveal:b']);
  });

  it('does nothing when the user reveals in time', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(4);
    remnote.userReveals();
    await wait(30);
    assert.deepEqual(actions(), []);
    assert.deepEqual(phase(), { kind: 'revealed', cardId: 'a', byTimer: false });
  });

  it('goes quiet when the queue ends or is left', async () => {
    remnote.enterQueue(['a']);
    await wait(2);
    remnote.userReveals();
    remnote.userRates();
    await wait(30);
    assert.equal(phase().kind, 'idle');

    remnote.enterQueue(['b']);
    await wait(2);
    remnote.exitQueue();
    await wait(30);
    assert.equal(phase().kind, 'idle');
    assert.deepEqual(actions(), []);
  });

  it('publishes its state for the widgets', async () => {
    remnote.enterQueue(['a']);
    await settle();
    assert.equal(remnote.state()?.phase.kind, 'question');
    await wait(10.5);
    assert.equal(remnote.state()?.phase.kind, 'revealed');
  });
});

describe('warn mode', () => {
  it('only flags that time is up', async () => {
    remnote.settings[SETTINGS.action] = 'warn';
    remnote.enterQueue(['a']);
    await wait(11);
    assert.deepEqual(phase(), { kind: 'timeup', cardId: 'a' });
    assert.deepEqual(actions(), []);

    remnote.userReveals();
    await settle();
    assert.deepEqual(phase(), { kind: 'revealed', cardId: 'a', byTimer: false });
  });
});

describe('reveal, then rate Forgot', () => {
  beforeEach(() => {
    remnote.settings[SETTINGS.action] = 'reveal-forgot';
  });

  it('reveals, waits, rates Forgot, and moves on', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(10.5);
    assert.deepEqual(actions(), ['reveal:a']);
    assert.equal(phase().kind, 'answer');

    await wait(4);
    assert.deepEqual(actions(), ['reveal:a'], 'answer stays up for the full 5 seconds');

    await wait(1);
    assert.deepEqual(actions(), ['reveal:a', 'forgot:a']);
    const now = phase();
    assert.equal(now.kind === 'question' && now.cardId, 'b');
  });

  it('leaves the rating to the user when they revealed the card themselves', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(3);
    remnote.userReveals();
    await wait(60);
    assert.deepEqual(actions(), []);
  });

  it('does not rate when the user rates during the answer countdown', async () => {
    remnote.enterQueue(['a', 'b', 'c']);
    await wait(12);
    remnote.userRates();
    await wait(5);
    assert.deepEqual(actions(), ['reveal:a'], 'card b must not be rated by the stale countdown');
    assert.equal(timer.snapshot().unattended, 0);
  });

  it('lets a click cancel the pending rating', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(12);
    remnote.clickTimer();
    await wait(60);
    assert.deepEqual(actions(), ['reveal:a']);
    const now = phase();
    assert.equal(now.kind === 'answer' && now.countdown.paused, true);
  });

  it(`stops after ${MAX_UNATTENDED} unattended cards and resumes on a click`, async () => {
    remnote.enterQueue(['a', 'b', 'c', 'd', 'e']);
    await wait(3 * 15 + 1);
    assert.deepEqual(actions(), [
      'reveal:a',
      'forgot:a',
      'reveal:b',
      'forgot:b',
      'reveal:c',
      'forgot:c',
    ]);
    assert.deepEqual(phase(), { kind: 'suspended', cardId: 'd' });
    assert.equal(toasts().length, 1);

    await wait(300);
    assert.equal(actions().length, 6, 'card d is left alone for as long as nobody is there');
    assert.equal(toasts().length, 1, 'and the notice is shown once');

    remnote.clickTimer();
    await settle();
    assert.equal(phase().kind, 'question');
    await wait(10.5);
    assert.equal(actions().at(-1), 'reveal:d');
  });

  it('resets the unattended count whenever the user does something', async () => {
    remnote.enterQueue(['a', 'b', 'c', 'd', 'e', 'f']);
    await wait(2 * 15 + 1); // a and b handled by the timer
    assert.equal(timer.snapshot().unattended, 2);
    remnote.userReveals(); // user is back for c
    remnote.userRates();
    await settle();
    assert.equal(timer.snapshot().unattended, 0);
    await wait(2 * 15 + 1); // d and e handled by the timer
    assert.equal(phase().kind, 'question', 'two more unattended cards do not reach the limit');
  });

  it('keeps counting when "load card" arrives before "complete card"', async () => {
    remnote.loadBeforeComplete = true;
    remnote.enterQueue(['a', 'b', 'c', 'd', 'e']);
    await wait(3 * 15 + 1);
    assert.deepEqual(phase(), { kind: 'suspended', cardId: 'd' });
  });

  it('times the same card again when Forgot puts it straight back', async () => {
    remnote.requeueForgotten = true;
    remnote.enterQueue(['only']);
    await wait(15.5);
    assert.deepEqual(actions(), ['reveal:only', 'forgot:only']);
    const now = phase();
    assert.equal(now.kind === 'question' && now.cardId, 'only');
  });

  it('reports it when RemNote does not rate the card', async () => {
    remnote.canRate = false;
    remnote.enterQueue(['a', 'b']);
    await wait(15.5 + 2);
    assert.deepEqual(actions(), ['reveal:a', 'forgot:a']);
    assert.deepEqual(phase(), { kind: 'revealed', cardId: 'a', byTimer: true });
    assert.equal(toasts().length, 1);
    assert.equal(timer.snapshot().unattended, 0);
    await wait(60);
    assert.equal(actions().length, 2, 'no retry loop');
  });
});

describe('pause, and on/off', () => {
  it('pauses on a click and resumes with the time that was left', async () => {
    remnote.enterQueue(['a']);
    await wait(4);
    remnote.clickTimer();
    await wait(120);
    assert.deepEqual(actions(), []);
    let now = phase();
    assert.equal(now.kind === 'question' && remainingMs(now.countdown, Date.now()), 6000);

    remnote.clickTimer();
    await wait(5.5);
    assert.deepEqual(actions(), []);
    await wait(1);
    assert.deepEqual(actions(), ['reveal:a']);
    now = phase();
    assert.equal(now.kind, 'revealed');
  });

  it('a pause lasts for one card only', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(2);
    await timer.togglePause();
    remnote.userReveals();
    remnote.userRates();
    await wait(10.5);
    assert.deepEqual(actions(), ['reveal:b']);
  });

  it('switches off and back on', async () => {
    remnote.enterQueue(['a']);
    await wait(2);
    assert.equal(await timer.toggleEnabled(), false);
    assert.equal(remnote.local.get(STORAGE.off), true);
    assert.equal(phase().kind, 'off');
    await wait(60);
    assert.deepEqual(actions(), []);

    remnote.clickTimer(); // clicking "Timer off" turns it back on
    await settle();
    assert.equal(remnote.local.get(STORAGE.off), false);
    assert.equal(phase().kind, 'question');
    await wait(10.5);
    assert.deepEqual(actions(), ['reveal:a']);
  });
});

describe('never acts on the wrong screen', () => {
  it('re-reads the queue at the deadline and leaves a card it was not timing', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(5);
    remnote.advanceSilently(); // b is on screen, no event fired
    await wait(6);
    assert.deepEqual(actions(), [], 'b was on screen for 6s, not 10s');
    const now = phase();
    assert.equal(now.kind === 'question' && now.cardId, 'b');
    await wait(10);
    assert.deepEqual(actions(), ['reveal:b']);
  });

  it('notices a reveal it was not told about', async () => {
    remnote.enterQueue(['a']);
    await wait(5);
    remnote.revealed = true; // no event
    await wait(6);
    assert.deepEqual(actions(), []);
    assert.deepEqual(phase(), { kind: 'revealed', cardId: 'a', byTimer: false });
  });

  it('ignores a reveal event for another card while the answer is still hidden', async () => {
    remnote.enterQueue(['a']);
    await wait(3);
    remnote.emitRevealFor('some-other-card');
    await wait(1);
    assert.equal(phase().kind, 'question');
    await wait(6.5);
    assert.deepEqual(actions(), ['reveal:a'], 'the countdown carried on and finished on time');
  });

  it('believes the queue when a reveal event carries an id it does not recognise', async () => {
    remnote.enterQueue(['a']);
    await wait(3);
    remnote.revealed = true;
    remnote.emitRevealFor('same-card-different-id');
    await wait(1);
    assert.deepEqual(phase(), { kind: 'revealed', cardId: 'a', byTimer: false });
    await wait(30);
    assert.deepEqual(actions(), []);
  });

  it('never rates a card whose answer is not showing', async () => {
    remnote.settings[SETTINGS.action] = 'reveal-forgot';
    remnote.canReveal = false;
    remnote.enterQueue(['a', 'b']);
    await wait(60);
    assert.deepEqual(actions(), ['reveal:a']);
    assert.deepEqual(phase(), { kind: 'timeup', cardId: 'a' });
    assert.equal(toasts().length, 1);
  });

  it('stays out of the way on non-flashcard screens and in lookback', async () => {
    remnote.settings[SETTINGS.action] = 'reveal-forgot';
    remnote.enterQueue([]); // e.g. a checkpoint: no current card
    await wait(60);
    assert.equal(phase().kind, 'idle');

    remnote.lookback = true;
    remnote.enterQueue(['a']);
    await wait(60);
    assert.equal(phase().kind, 'idle');
    assert.deepEqual(actions(), []);
  });
});

describe('settings', () => {
  it('uses a new duration from the next card on', async () => {
    remnote.enterQueue(['a', 'b']);
    await wait(2);
    remnote.changeSetting(SETTINGS.seconds, 3);
    await wait(7);
    assert.deepEqual(actions(), [], 'the running countdown keeps its original length');
    await wait(1.5);
    remnote.userRates();
    await wait(3.5);
    assert.deepEqual(actions(), ['reveal:a', 'reveal:b']);
  });

  it('falls back to defaults for unusable values', () => {
    assert.equal(toMs(20, 15), 20_000);
    assert.equal(toMs('7', 15), 7000);
    assert.equal(toMs(0, 15), 15_000);
    assert.equal(toMs(-5, 15), 15_000);
    assert.equal(toMs(undefined, 15), 15_000);
    assert.equal(toMs(null, 15), 15_000);
    assert.equal(toMs('', 15), 15_000);
    assert.equal(toMs(Number.NaN, 15), 15_000);
    assert.equal(toMs(0.2, 15), 1000);
    assert.equal(toMs(1e9, 15), 3_600_000);
    assert.equal(toAction('warn'), 'warn');
    assert.equal(toAction('nonsense'), 'reveal');
    assert.equal(toAction(undefined), 'reveal');
  });
});

describe('lifecycle', () => {
  it('removes its listeners and timers when stopped', async () => {
    remnote.enterQueue(['a']);
    await wait(2);
    await timer.stop();
    assert.equal(remnote.listenerCount(), 0);
    await wait(60);
    assert.deepEqual(actions(), []);
    assert.equal(remnote.state()?.phase.kind, 'idle');
  });

  it('picks up a card that is already on screen when the plugin starts', async () => {
    await timer.stop();
    remnote = new FakeRemNote();
    remnote.cards = ['a'];
    remnote.inQueue = true;
    timer = new Controller(remnote);
    await timer.start();
    await settle();
    assert.equal(phase().kind, 'question');
  });
});
