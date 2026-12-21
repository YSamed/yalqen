import { ipcRenderer } from 'electron';
import { PageChannel } from '../shared/types.js';

export function setupPageGestures(): void {
  const GAP_MS = 350;
  let swiping = false;
  let gestureAt = -Infinity;
  let gestureInScroller = false;
  let gestureDirection = 0;

  // Like Chromium, a scroller that is already at its end leaves the swipe to the browser.
  function scrollsSideways(element: Element, direction: number): boolean {
    const room = element.scrollWidth - element.clientWidth;
    if (room <= 1) return false;
    const rightToLeft = getComputedStyle(element).direction === 'rtl';
    const left = element.scrollLeft + (rightToLeft ? room : 0);
    return direction < 0 ? left > 1 : left < room - 1;
  }

  // The page scrolls by the overflow of its root, or of its body while the root leaves it at visible.
  function pageHidesOverflow(): boolean {
    const root = getComputedStyle(document.documentElement).overflowX;
    const overflow = root === 'visible' && document.body ? getComputedStyle(document.body).overflowX : root;
    return overflow === 'hidden' || overflow === 'clip';
  }

  function pageKeepsSwipe(event: WheelEvent): boolean {
    const direction = Math.sign(event.deltaX);
    for (const target of event.composedPath()) {
      if (!(target instanceof Element)) continue;
      const { overflowX, overscrollBehaviorX } = getComputedStyle(target);
      const root = target === document.documentElement || target === document.body;
      if (root && ['none', 'contain'].includes(overscrollBehaviorX)) return true;
      if (!['auto', 'scroll', 'overlay'].includes(overflowX)) continue;
      if (scrollsSideways(target, direction)) return true;
      if (target.scrollWidth > target.clientWidth + 1 && ['none', 'contain'].includes(overscrollBehaviorX)) return true;
    }
    const page = document.scrollingElement;
    return page !== null && !pageHidesOverflow() && scrollsSideways(page, direction);
  }

  // Momentum joins quick swipes into one stream of events, so the answer to one swipe must not stick to the next.
  ipcRenderer.on(PageChannel.swipeStart, () => (gestureAt = -Infinity));

  function reportSwipe(distance: number): void {
    swiping = distance !== 0;
    ipcRenderer.send(PageChannel.swipe, distance);
  }

  window.addEventListener(
    'wheel',
    (event) => {
      if (!event.isTrusted) return;
      if (
        event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      // A tilt wheel reports whole wheel notches; only touchpad swipes should navigate.
      const notches = (event as WheelEvent & { wheelDeltaX?: number }).wheelDeltaX ?? 0;
      if (process.platform !== 'darwin' && notches !== 0 && notches % 120 === 0) return;
      if (Math.abs(event.deltaX) < Math.abs(event.deltaY) * 1.25) {
        if (swiping) reportSwipe(0);
        return;
      }
      if (event.deltaX === 0) return;

      const now = performance.now();
      const direction = Math.sign(event.deltaX);
      if (now - gestureAt > GAP_MS) gestureInScroller = pageKeepsSwipe(event);
      else if (direction !== gestureDirection) gestureInScroller ||= pageKeepsSwipe(event);
      gestureDirection = direction;
      gestureAt = now;
      if (gestureInScroller) return;
      // The page handles the event after this listener, so its answer is known one task later.
      setTimeout(() => {
        if (event.defaultPrevented) gestureInScroller = true;
        else if (!gestureInScroller) reportSwipe(event.deltaX);
      });
    },
    { capture: true, passive: true },
  );

  // Electron's mouse events on a WebContents are unreliable, so the page reports presses to activate its split pane.
  window.addEventListener('pointerdown', () => ipcRenderer.send(PageChannel.pointerDown), {
    capture: true,
    passive: true,
  });
}
