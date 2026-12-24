const DEFAULT_FRAME_MS = 1000 / 60;
// By this point the screen has taken the current frame, and a timer that runs 4 ms late, as they do on macOS, still
// makes the next one, at 120 Hz too.
const SEND_POINT = 0.4;

interface SidebarMotion {
  from: number;
  to: number;
  duration: number;
  ease: (progress: number) => number;
  /** The interface's own edge, for the frame being drawn. */
  draw: (width: number) => void;
  /** The page view's edge, for the frame after it. */
  send: (width: number) => void;
  done: () => void;
}

// The interface and the page view reach the screen through two compositors. A position sent to the page as a frame
// begins is drawn in that frame or the next by chance, and then the two stay a frame apart for the whole motion. Sent
// halfway through the frame it is drawn in the next one, so that is the frame whose position the page gets.
export function moveSidebar({ from, to, duration, ease, draw, send, done }: SidebarMotion): () => void {
  let active = true;
  let start = 0;
  let last = 0;
  let frame = 0;
  let sent: number | null = null;
  let wasLate = false;
  const widthAt = (now: number) => Math.round(from + (to - from) * ease(Math.min(1, (now - start) / duration)));

  const step = (now: number) => {
    if (!active) return;
    if (last) {
      frame = Math.min(frame || Infinity, now - last);
      start ||= now;
    }
    last = now;
    const finished = start > 0 && now - start >= duration;
    // The position the page was given, not a new one for this frame's own time: frame times waver by a few milliseconds.
    if (start) draw(finished ? to : (sent ?? widthAt(now)));
    sent = null;
    if (finished) {
      active = false;
      send(to);
      done();
      return;
    }
    const length = frame || DEFAULT_FRAME_MS;
    const sendNext = () => {
      if (!active) return;
      const late = performance.now() > now + length;
      if (!late) {
        // The frame that mounts the sidebar can run long; the motion then starts with the frame after it.
        start ||= now;
        sent = widthAt(now + length);
        send(sent);
      } else if (start && wasLate) {
        // One late position would hold up every position behind it, so it is left out. Late again means a slow machine:
        // the interface then reaches the screen a frame later too, and the page gets the position just drawn.
        send(widthAt(now));
      }
      wasLate = late;
    };
    setTimeout(sendNext, now + length * SEND_POINT - performance.now());
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);

  return () => {
    active = false;
  };
}
