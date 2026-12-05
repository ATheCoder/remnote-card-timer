/**
 * A stand-in for the parts of RemNote the controller uses: a queue of cards,
 * the events RemNote fires, settings and storage. Good enough to exercise the
 * timer end to end. It is not RemNote; the real event timing may differ.
 */
import { SETTINGS, STORAGE } from '../src/lib/constants';
import type { Host, HostEvent } from '../src/lib/controller';

type Listener = (data: unknown) => void;

export class FakeRemNote implements Host {
  settings: Record<string, unknown> = {
    [SETTINGS.seconds]: 10,
    [SETTINGS.action]: 'reveal',
    [SETTINGS.answerSeconds]: 5,
  };
  local = new Map<string, unknown>();
  session = new Map<string, unknown>();

  cards: string[] = [];
  index = 0;
  inQueue = false;
  revealed = false;
  lookback = false;

  /** Set to false to make RemNote ignore the plugin's requests. */
  canReveal = true;
  canRate = true;
  /** Fire "load card" before "complete card" when a card is rated. */
  loadBeforeComplete = false;
  /** Rating a card Forgot puts it straight back (a one-card queue). */
  requeueForgotten = false;

  /** Everything the plugin asked RemNote to do, in order. */
  log: string[] = [];

  private listeners = new Map<string, Set<Listener>>();

  // --- Host -------------------------------------------------------------

  async getSetting(id: string) {
    return this.settings[id];
  }
  async getLocal(key: string) {
    return this.local.get(key);
  }
  async setLocal(key: string, value: unknown) {
    this.local.set(key, value);
  }
  async setSession(key: string, value: unknown) {
    this.session.set(key, value);
    this.emit('session-change', key);
  }
  async currentCardId() {
    return this.current();
  }
  async hasRevealedAnswer() {
    return this.revealed;
  }
  async inLookbackMode() {
    return this.lookback;
  }
  async showAnswer() {
    this.log.push(`reveal:${this.current()}`);
    if (this.canReveal && this.current() !== undefined && !this.revealed) this.reveal();
  }
  async rateForgot() {
    this.log.push(`forgot:${this.current()}`);
    if (this.canRate && this.current() !== undefined) this.complete(this.requeueForgotten);
  }
  async toast(message: string) {
    this.log.push(`toast:${message}`);
  }
  on(event: HostEvent, key: string | undefined, callback: Listener) {
    const id = `${event}|${key ?? ''}`;
    if (!this.listeners.has(id)) this.listeners.set(id, new Set());
    this.listeners.get(id)!.add(callback);
    return () => void this.listeners.get(id)!.delete(callback);
  }

  // --- What the user does ----------------------------------------------

  enterQueue(cards: string[]) {
    this.cards = cards;
    this.index = 0;
    this.inQueue = true;
    this.revealed = false;
    this.emit('queue-enter');
    this.emit('queue-load-card');
  }
  exitQueue() {
    this.inQueue = false;
    this.emit('queue-exit');
  }
  userReveals() {
    this.reveal();
  }
  userRates() {
    this.complete(false);
  }
  clickTimer() {
    void this.setSession(STORAGE.click, Date.now());
  }
  changeSetting(id: string, value: unknown) {
    this.settings[id] = value;
    this.emit('setting-change', id);
  }
  /** A reveal event that names some other card, with or without a real reveal. */
  emitRevealFor(cardId: string) {
    this.emit('reveal-answer', undefined, { cardId });
  }
  /** The queue moves on without telling anyone, as if events were lost. */
  advanceSilently() {
    this.index += 1;
    this.revealed = false;
  }

  // --- Helpers ----------------------------------------------------------

  state() {
    return this.session.get(STORAGE.state) as { phase: { kind: string } } | undefined;
  }
  listenerCount() {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    return count;
  }

  private current(): string | undefined {
    return this.inQueue ? this.cards[this.index] : undefined;
  }
  private reveal() {
    this.revealed = true;
    this.emit('reveal-answer', undefined, { cardId: this.current() });
  }
  private complete(requeue: boolean) {
    const advance = () => {
      if (!requeue) this.index += 1;
      this.revealed = false;
    };
    if (this.loadBeforeComplete) {
      advance();
      if (this.current() !== undefined) this.emit('queue-load-card');
      this.emit('queue-complete-card');
    } else {
      this.emit('queue-complete-card');
      advance();
      if (this.current() !== undefined) this.emit('queue-load-card');
    }
  }
  private emit(event: HostEvent, key?: string, data: unknown = {}) {
    for (const callback of [...(this.listeners.get(`${event}|${key ?? ''}`) ?? [])]) callback(data);
  }
}
