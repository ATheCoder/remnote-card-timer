/**
 * The widgets' styles, rendered as a <style> element next to the markup.
 * RemNote adds `dark` or `light` to <body> inside the sandbox iframe.
 */
export const STYLES = `
html, body { margin: 0; padding: 0; background: transparent; }

.ct {
  --ct-ok: #2f9e44;
  --ct-warn: #e67700;
  --ct-danger: #e03131;
  --ct-muted: #868e96;
  --ct-text: #495057;
  --ct-track: rgba(134, 142, 150, 0.28);

  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  font: 500 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--ct-tone-text);
  -webkit-font-smoothing: antialiased;
}
body.dark .ct {
  --ct-ok: #51cf66;
  --ct-warn: #ffa94d;
  --ct-danger: #ff6b6b;
  --ct-muted: #909296;
  --ct-text: #c1c2c5;
  --ct-track: rgba(144, 146, 150, 0.3);
}

.ct--ok { --ct-tone: var(--ct-ok); --ct-tone-text: var(--ct-text); }
.ct--warn { --ct-tone: var(--ct-warn); --ct-tone-text: var(--ct-warn); }
.ct--danger { --ct-tone: var(--ct-danger); --ct-tone-text: var(--ct-danger); }
.ct--muted { --ct-tone: var(--ct-muted); --ct-tone-text: var(--ct-muted); }

.ct--clickable { cursor: pointer; }
.ct:focus-visible { outline: 2px solid var(--ct-tone); outline-offset: -2px; border-radius: 4px; }

/* Bar: a thin track across the queue with the time at its right end. */
.ct--bar { width: 100%; height: 28px; padding: 0 12px; }
.ct__track { flex: 1; height: 4px; border-radius: 2px; background: var(--ct-track); overflow: hidden; }
.ct__fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--ct-tone);
  transition: width 100ms linear, background-color 200ms ease;
}
.ct--bar .ct__label { min-width: 3ch; text-align: right; }
.ct--bar .ct__label:empty { display: none; }

/* Compact: a small ring that empties, with the time next to it. */
.ct--compact { height: 24px; padding: 0 6px; gap: 6px; }
.ct__ring { width: 16px; height: 16px; flex: none; transform: rotate(-90deg); }
.ct__ring circle { fill: none; stroke-width: 2.5; }
.ct__ring-track { stroke: var(--ct-track); }
.ct__ring-fill {
  stroke: var(--ct-tone);
  stroke-linecap: round;
  transition: stroke-dashoffset 100ms linear, stroke 200ms ease;
}
.ct--compact .ct__label:empty { display: none; }

@media (prefers-reduced-motion: reduce) {
  .ct__fill, .ct__ring-fill { transition: none; }
}
`;
