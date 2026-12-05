/** Turns the timer state into what the widget shows. Pure, so it is easy to test. */
import { type Countdown, type State, remainingMs } from './machine';

export type Tone = 'ok' | 'warn' | 'danger' | 'muted';

export interface View {
  /** Short text next to the indicator. Empty when there is nothing to say. */
  label: string;
  /** Tooltip: what a click does, or why the timer is in this state. */
  hint: string;
  /** How full the indicator is, from 0 to 1. */
  fraction: number;
  tone: Tone;
  clickable: boolean;
}

export function describe(state: State, now: number): View {
  const { phase } = state;
  switch (phase.kind) {
    case 'off':
      return {
        label: 'Timer off',
        hint: 'Card Timer is off. Click to turn it on.',
        fraction: 0,
        tone: 'muted',
        clickable: true,
      };
    case 'idle':
      return { label: '', hint: '', fraction: 0, tone: 'muted', clickable: false };
    case 'question': {
      const { countdown } = phase;
      const left = remainingMs(countdown, now);
      if (countdown.paused) {
        return {
          label: `Paused · ${formatTime(left)}`,
          hint: 'Click to resume',
          fraction: fractionOf(countdown, left),
          tone: 'muted',
          clickable: true,
        };
      }
      return {
        label: formatTime(left),
        hint: 'Click to pause',
        fraction: fractionOf(countdown, left),
        tone: left <= Math.min(countdown.totalMs / 4, 10_000) ? 'warn' : 'ok',
        clickable: true,
      };
    }
    case 'timeup':
      return { label: "Time's up", hint: '', fraction: 1, tone: 'danger', clickable: false };
    case 'answer': {
      const { countdown } = phase;
      const left = remainingMs(countdown, now);
      if (countdown.paused) {
        return {
          label: 'Rating paused',
          hint: 'This card will not be rated for you. Click to resume the countdown.',
          fraction: fractionOf(countdown, left),
          tone: 'muted',
          clickable: true,
        };
      }
      return {
        label: `Forgot in ${formatTime(left)}`,
        hint: 'Click to stop this card being rated Forgot',
        fraction: fractionOf(countdown, left),
        tone: 'danger',
        clickable: true,
      };
    }
    case 'revealed':
      return phase.byTimer
        ? { label: "Time's up", hint: '', fraction: 1, tone: 'danger', clickable: false }
        : { label: '', hint: '', fraction: 0, tone: 'muted', clickable: false };
    case 'rating':
      return { label: 'Rated Forgot', hint: '', fraction: 1, tone: 'danger', clickable: false };
    case 'suspended':
      return {
        label: 'Timer stopped',
        hint: 'Stopped after several cards with no input from you. Click to carry on.',
        fraction: 0,
        tone: 'warn',
        clickable: true,
      };
  }
}

/** 4200 → "5s", 61000 → "1:01". Rounds up so the display never reads 0 early. */
export function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function fractionOf(countdown: Countdown, left: number): number {
  if (countdown.totalMs <= 0) return 0;
  return Math.min(1, Math.max(0, left / countdown.totalMs));
}
