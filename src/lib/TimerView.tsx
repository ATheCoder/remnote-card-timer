import { usePlugin, useSessionStorageState } from '@remnote/plugin-sdk';
import { useEffect, useState } from 'react';
import { STORAGE } from './constants';
import { INITIAL_STATE, type State, deadlineOf } from './machine';
import { STYLES } from './styles';
import { describe } from './view';

const RING_RADIUS = 6;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/**
 * The visible timer. It only draws what the controller (src/lib/controller.ts)
 * has written to session storage, and reports clicks back the same way.
 */
export function TimerView({ variant }: { variant: 'bar' | 'compact' }) {
  const plugin = usePlugin();
  const [stored] = useSessionStorageState<State>(STORAGE.state, INITIAL_STATE);
  const state = isState(stored) ? stored : INITIAL_STATE;

  // Re-render ten times a second while a countdown is running.
  useTick(deadlineOf(state) !== null, 100);
  const view = describe(state, Date.now());

  const onClick = view.clickable
    ? () => {
        void plugin.storage.setSession(STORAGE.click, Date.now());
        giveFocusBack();
      }
    : undefined;
  const className = [
    'ct',
    `ct--${variant}`,
    `ct--${view.tone}`,
    view.clickable ? 'ct--clickable' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <style>{STYLES}</style>
      <button
        type="button"
        className={className}
        onClick={onClick}
        // Keep keyboard focus in the queue, so its shortcuts still work after a click.
        onMouseDown={(event) => event.preventDefault()}
        disabled={!view.clickable}
        title={view.hint || undefined}
        aria-label={[view.label || 'Card timer', view.hint].filter(Boolean).join('. ')}
      >
        {variant === 'bar' ? (
          <span className="ct__track">
            <span className="ct__fill" style={{ width: `${view.fraction * 100}%` }} />
          </span>
        ) : (
          <svg className="ct__ring" viewBox="0 0 16 16" aria-hidden="true">
            <circle className="ct__ring-track" cx="8" cy="8" r={RING_RADIUS} />
            <circle
              className="ct__ring-fill"
              cx="8"
              cy="8"
              r={RING_RADIUS}
              strokeDasharray={RING_LENGTH}
              strokeDashoffset={RING_LENGTH * (1 - view.fraction)}
            />
          </svg>
        )}
        <span className="ct__label">{view.label}</span>
      </button>
    </>
  );
}

/** The widget sits in an iframe. Hand focus back to RemNote if the click moved it here. */
function giveFocusBack() {
  try {
    if (window.parent !== window) window.parent.focus();
  } catch {
    // Not allowed in this context. Nothing to do.
  }
}

function useTick(active: boolean, intervalMs: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((tick) => tick + 1), intervalMs);
    return () => clearInterval(id);
  }, [active, intervalMs]);
}

function isState(value: unknown): value is State {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as State).phase === 'object' &&
    (value as State).phase !== null &&
    typeof (value as State).phase.kind === 'string'
  );
}
