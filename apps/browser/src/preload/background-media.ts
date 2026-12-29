// A page that loads hidden, such as a link opened in a background tab, keeps its audio and video paused until it is
// first shown, as in Chrome and Firefox: Electron lets them start at once, so a video would play behind the current tab.
// Media the page started meanwhile plays from where it was once the tab is shown.
// Only the first page of a tab waits: music that plays behind goes on when its site moves to the next page.
export function holdMediaUntilShown(): void {
  if (document.visibilityState !== 'hidden' || history.length > 1) return;
  const held = new Set<HTMLMediaElement>();
  const hold = (event: Event) => {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement)) return;
    held.add(media);
    media.pause();
  };
  const release = () => {
    if (document.visibilityState !== 'visible') return;
    window.removeEventListener('play', hold, true);
    document.removeEventListener('visibilitychange', release);
    for (const media of held) if (media.isConnected && media.paused) void media.play().catch(() => {});
  };
  // Media events do not bubble, so the window hears them while they go down to the element.
  window.addEventListener('play', hold, true);
  document.addEventListener('visibilitychange', release);
}
