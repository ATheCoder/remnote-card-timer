import type { TimeoutAction } from './machine';

/** Ids of the settings shown under Settings → Plugins → Card Timer. */
export const SETTINGS = {
  seconds: 'seconds-per-card',
  action: 'timeout-action',
  answerSeconds: 'answer-seconds',
  position: 'position',
} as const;

/** Keys in the plugin's own storage. */
export const STORAGE = {
  /** Session. Written by the controller, read by the widgets. */
  state: 'card-timer.state',
  /** Session. Written by a widget when it is clicked, watched by the controller. */
  click: 'card-timer.click',
  /** Local (kept on this device). `true` while the timer is switched off. */
  off: 'card-timer.off',
} as const;

export const DEFAULTS = {
  seconds: 15,
  action: 'reveal' as TimeoutAction,
  answerSeconds: 5,
  position: 'bar' as Position,
};

export type Position = 'bar' | 'toolbar';

/**
 * In "reveal, then rate Forgot" mode the timer stops itself after this many
 * cards in a row that it handled start to finish with no input from you, so
 * walking away cannot fail the whole queue.
 */
export const MAX_UNATTENDED = 3;

export const LIMITS = { minSeconds: 1, maxSeconds: 3600 };
