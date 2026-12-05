/**
 * Connects the state machine to RemNote. It lives in the plugin's index
 * widget, which runs for as long as the plugin is active, so the timer keeps
 * going no matter how RemNote mounts the visible widget.
 *
 * It talks to RemNote only through `Host`, which keeps it testable without
 * RemNote.
 */
import { DEFAULTS, LIMITS, MAX_UNATTENDED, SETTINGS, STORAGE } from './constants';
import {
  type Config,
  type Effect,
  INITIAL_STATE,
  type State,
  type TimeoutAction,
  type TimerEvent,
  deadlineOf,
  step,
} from './machine';

export type HostEvent =
  | 'queue-enter'
  | 'queue-load-card'
  | 'queue-complete-card'
  | 'queue-exit'
  | 'reveal-answer'
  | 'session-change'
  | 'setting-change';

export interface Host {
  getSetting(id: string): Promise<unknown>;
  getLocal(key: string): Promise<unknown>;
  setLocal(key: string, value: unknown): Promise<void>;
  setSession(key: string, value: unknown): Promise<void>;
  /** Id of the flashcard on screen, or undefined when the queue shows anything else. */
  currentCardId(): Promise<string | undefined>;
  hasRevealedAnswer(): Promise<boolean>;
  inLookbackMode(): Promise<boolean>;
  showAnswer(): Promise<void>;
  rateForgot(): Promise<void>;
  toast(message: string): Promise<void>;
  /** Subscribe to a RemNote event. Returns the function that unsubscribes. */
  on(event: HostEvent, key: string | undefined, callback: (data: unknown) => void): () => void;
}

interface QueueSnapshot {
  cardId: string | undefined;
  revealed: boolean;
  lookback: boolean;
}

/** Re-read the queue this long after a card loads, in case the first read was early. */
const RESYNC_DELAY_MS = 300;
/** How long RemNote gets to act before we check that a reveal or rating happened. */
const VERIFY_REVEAL_MS = 600;
const VERIFY_RATING_MS = 1500;

export class Controller {
  private state: State = INITIAL_STATE;
  private queue: Promise<void> = Promise.resolve();
  private deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  private pending = new Set<ReturnType<typeof setTimeout>>();
  private unsubscribe: Array<() => void> = [];
  private stopped = false;

  constructor(private readonly host: Host) {}

  async start(): Promise<void> {
    const { host } = this;
    this.unsubscribe = [
      host.on('queue-enter', undefined, () => this.syncTwice()),
      host.on('queue-load-card', undefined, () => this.syncTwice()),
      host.on('reveal-answer', undefined, (data) => this.onRevealEvent(cardIdOf(data))),
      host.on('queue-complete-card', undefined, () =>
        this.run(async () => {
          await this.dispatch({ type: 'completed' });
          await this.sync();
        })
      ),
      host.on('queue-exit', undefined, () => this.run(() => this.dispatch({ type: 'exit' }))),
      host.on('session-change', STORAGE.click, () => this.run(() => this.handleClick())),
      ...[SETTINGS.seconds, SETTINGS.action, SETTINGS.answerSeconds].map((id) =>
        host.on('setting-change', id, () => this.run(() => this.sync()))
      ),
    ];
    await this.run(async () => {
      await this.host.setSession(STORAGE.state, this.state);
      await this.sync();
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    clearTimeout(this.deadlineTimer);
    for (const timer of this.pending) clearTimeout(timer);
    this.pending.clear();
    await this.host.setSession(STORAGE.state, INITIAL_STATE).catch(() => undefined);
  }

  /** Pause or resume the countdown on the current card. */
  togglePause(): Promise<void> {
    return this.run(() => this.dispatch({ type: 'toggle-pause' }));
  }

  /** Switch the timer on or off for every card. Resolves to the new setting. */
  async toggleEnabled(): Promise<boolean> {
    let enabled = true;
    await this.run(async () => {
      const wasOff = (await this.host.getLocal(STORAGE.off)) === true;
      await this.host.setLocal(STORAGE.off, !wasOff);
      enabled = wasOff;
      await this.sync();
    });
    return enabled;
  }

  /** For tests. */
  snapshot(): State {
    return this.state;
  }

  /** Resolves once everything queued so far has been handled. For tests. */
  settled(): Promise<void> {
    return this.queue;
  }

  // Events can arrive while an earlier one is still awaiting RemNote, so every
  // piece of work goes through one queue and runs in arrival order.
  private run(job: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(async () => {
      if (this.stopped) return;
      try {
        await job();
      } catch (error) {
        console.error('[card-timer]', error);
      }
    });
    return this.queue;
  }

  private later(delayMs: number, job: () => Promise<void>): void {
    const timer = setTimeout(() => {
      this.pending.delete(timer);
      void this.run(job);
    }, delayMs);
    this.pending.add(timer);
  }

  private syncTwice(): void {
    void this.run(() => this.sync());
    this.later(RESYNC_DELAY_MS, () => this.sync());
  }

  private onRevealEvent(cardId: string | undefined): void {
    void this.run(async () => {
      const { phase } = this.state;
      if (cardId !== undefined && 'cardId' in phase && phase.cardId !== cardId) {
        // The event names a card we are not timing. It may be stale, or RemNote
        // may identify cards differently here, so go by the queue itself.
        await this.sync();
        this.later(RESYNC_DELAY_MS, () => this.sync());
        return;
      }
      await this.dispatch({ type: 'revealed', cardId });
    });
  }

  /** Tell the machine what the queue is showing. Harmless to call at any time. */
  private async sync(): Promise<void> {
    await this.dispatch({ type: 'card', ...(await this.readQueue()) });
  }

  private async handleClick(): Promise<void> {
    if ((await this.host.getLocal(STORAGE.off)) === true) {
      await this.host.setLocal(STORAGE.off, false);
      await this.sync();
      return;
    }
    await this.dispatch({ type: 'toggle-pause' });
  }

  private async onDeadline(): Promise<void> {
    const { phase } = this.state;
    if (phase.kind !== 'question' && phase.kind !== 'answer') return;

    // Never act on what we think is on screen. Ask RemNote first.
    const queue = await this.readQueue();
    if (queue.cardId !== phase.cardId || queue.lookback) {
      await this.dispatch({ type: 'card', ...queue });
    } else if (phase.kind === 'question' && queue.revealed) {
      await this.dispatch({ type: 'revealed', cardId: phase.cardId });
    } else if (phase.kind === 'answer' && !queue.revealed) {
      await this.dispatch({ type: 'reveal-failed', cardId: phase.cardId });
    } else {
      await this.dispatch({ type: 'deadline' });
    }
  }

  private async dispatch(event: TimerEvent): Promise<void> {
    const config = await this.readConfig();
    const { state, effects } = step(this.state, event, config, Date.now());
    if (state !== this.state) {
      this.state = state;
      this.arm();
      await this.host.setSession(STORAGE.state, state);
    }
    for (const effect of effects) await this.perform(effect);
  }

  private arm(): void {
    clearTimeout(this.deadlineTimer);
    this.deadlineTimer = undefined;
    const at = deadlineOf(this.state);
    if (at === null) return;
    this.deadlineTimer = setTimeout(
      () => void this.run(() => this.onDeadline()),
      Math.max(0, at - Date.now())
    );
  }

  private async perform(effect: Effect): Promise<void> {
    switch (effect.type) {
      case 'show-answer': {
        const { cardId } = effect;
        try {
          await this.host.showAnswer();
        } catch (error) {
          console.error('[card-timer] showAnswer failed', error);
        }
        this.later(VERIFY_REVEAL_MS, async () => {
          const { phase } = this.state;
          const waiting = phase.kind === 'answer' || (phase.kind === 'revealed' && phase.byTimer);
          if (!waiting || phase.cardId !== cardId) return;
          const queue = await this.readQueue();
          if (queue.cardId === cardId && !queue.revealed) {
            await this.dispatch({ type: 'reveal-failed', cardId });
          }
        });
        return;
      }
      case 'rate-forgot': {
        const { cardId } = effect;
        try {
          await this.host.rateForgot();
        } catch (error) {
          console.error('[card-timer] rateCurrentCard failed', error);
        }
        this.later(VERIFY_RATING_MS, async () => {
          const { phase } = this.state;
          if (phase.kind !== 'rating' || phase.cardId !== cardId) return;
          const queue = await this.readQueue();
          if (queue.cardId === cardId && queue.revealed) {
            await this.dispatch({ type: 'rate-failed', cardId });
          } else {
            await this.dispatch({ type: 'card', ...queue });
          }
        });
        return;
      }
      case 'toast':
        await this.host.toast(effect.message);
        return;
    }
  }

  private async readQueue(): Promise<QueueSnapshot> {
    const cardId = await this.host.currentCardId();
    if (cardId === undefined) return { cardId, revealed: false, lookback: false };
    const [revealed, lookback] = await Promise.all([
      this.host.hasRevealedAnswer(),
      this.host.inLookbackMode(),
    ]);
    return { cardId, revealed, lookback };
  }

  private async readConfig(): Promise<Config> {
    const [seconds, action, answerSeconds, off] = await Promise.all([
      this.host.getSetting(SETTINGS.seconds),
      this.host.getSetting(SETTINGS.action),
      this.host.getSetting(SETTINGS.answerSeconds),
      this.host.getLocal(STORAGE.off),
    ]);
    return {
      enabled: off !== true,
      questionMs: toMs(seconds, DEFAULTS.seconds),
      action: toAction(action),
      answerMs: toMs(answerSeconds, DEFAULTS.answerSeconds),
      maxUnattended: MAX_UNATTENDED,
    };
  }
}

/** Seconds from a setting → milliseconds, falling back when the value is unusable. */
export function toMs(value: unknown, fallbackSeconds: number): number {
  const seconds = typeof value === 'number' ? value : Number(value);
  const usable = value !== null && value !== '' && Number.isFinite(seconds) && seconds > 0;
  const clamped = Math.min(
    LIMITS.maxSeconds,
    Math.max(LIMITS.minSeconds, usable ? seconds : fallbackSeconds)
  );
  return Math.round(clamped * 1000);
}

export function toAction(value: unknown): TimeoutAction {
  return value === 'warn' || value === 'reveal' || value === 'reveal-forgot'
    ? value
    : DEFAULTS.action;
}

/** RemNote's event payloads are not documented, so read the card id defensively. */
function cardIdOf(data: unknown): string | undefined {
  if (typeof data === 'object' && data !== null && 'cardId' in data) {
    const { cardId } = data as { cardId?: unknown };
    if (typeof cardId === 'string') return cardId;
  }
  return undefined;
}
