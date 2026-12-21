export function revealTabRows(tabCount: () => number) {
  // A window that opens with many tabs first draws only the rows that fit on screen, plus the active one; the rest
  // fill in a few at a time after it has appeared. Rows keep their height meanwhile, so the list doesn't move.
  const ROW_HEIGHT = 36;
  const REVEAL_STEP = 50;
  let rowLimit = $state(Infinity);
  let revealStarted = false;
  $effect.pre(() => {
    const count = tabCount();
    if (revealStarted || count === 0) return;
    revealStarted = true;
    const first = Math.ceil(window.innerHeight / ROW_HEIGHT) + 10;
    if (count <= first) return;
    rowLimit = first;
    const step = () => {
      rowLimit += REVEAL_STEP;
      if (rowLimit < tabCount()) next();
      else rowLimit = Infinity;
    };
    // After the frame that shows the rows drawn so far; the timer covers a window that draws no frames, like a hidden one.
    const next = () => {
      let done = false;
      const run = () => {
        if (done) return;
        done = true;
        step();
      };
      requestAnimationFrame(() => setTimeout(run));
      setTimeout(run, 100);
    };
    next();
  });

  return {
    get limit() {
      return rowLimit;
    },
  };
}
