// A worn mouse switch can repeat a back/forward press a few milliseconds after its release, which
// navigates twice. Measured on Windows: repeats came 2–36 ms after the release, deliberate presses 48 ms or more.
export const SIDE_BUTTON_BOUNCE_MS = 40;

const SIDE_BUTTONS = new Set(['back', 'forward']);

// Electron types the button as left/middle/right only, but reports the side buttons as 'back' and 'forward'.
export type SideButtonFilter = (type: string, button: string | undefined) => boolean;

/** Returns a filter that says whether a mouse event is part of a bounced side-button press and should be dropped. */
export function sideButtonBounceFilter(now: () => number = Date.now): SideButtonFilter {
  let released: string | null = null;
  let releasedAt = -Infinity;
  let ignoring = false;
  return (type, button) => {
    if (button === undefined || !SIDE_BUTTONS.has(button)) return false;
    if (type === 'mouseDown') ignoring = button === released && now() - releasedAt < SIDE_BUTTON_BOUNCE_MS;
    else if (type === 'mouseUp') {
      released = button;
      releasedAt = now();
    } else return false;
    return ignoring;
  };
}
