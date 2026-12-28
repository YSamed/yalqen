import type { WebContents } from 'electron';
import type { YalqenWindow } from '../window/window.js';

export type WindowRegistry = ReturnType<typeof createWindowRegistry>;

// The open windows, in the order they were opened, and the one used last.
export function createWindowRegistry() {
  const windows: YalqenWindow[] = [];
  let current: YalqenWindow | null = null;
  // Oldest use first, which is also how the windows are stacked.
  const stack = new Set<YalqenWindow>();
  const raise = (window: YalqenWindow) => {
    stack.delete(window);
    stack.add(window);
    current = window;
  };

  const each = (run: (window: YalqenWindow) => void) => {
    for (const window of [...windows]) run(window);
  };
  const ownerOf = (contents: WebContents) => windows.find((window) => window.tabs.hasContents(contents));
  const focusedFirst = () => (current ? [current, ...windows.filter((window) => window !== current)] : windows);
  const remove = (window: YalqenWindow) => {
    const index = windows.indexOf(window);
    if (index >= 0) windows.splice(index, 1);
    stack.delete(window);
  };
  const windowAt = ({ x, y }: { x: number; y: number }, except: YalqenWindow) =>
    [...stack].findLast(({ window, outOfSight }) => {
      if (window === except.window || outOfSight) return false;
      if (window.isDestroyed() || !window.isVisible() || window.isMinimized()) return false;
      // On macOS it is in a space of its own, but its bounds would still catch every drop on the desktop.
      if (process.platform === 'darwin' && window.isFullScreen()) return false;
      const { x: left, y: top, width, height } = window.getBounds();
      return x >= left && x < left + width && y >= top && y < top + height;
    }) ?? null;

  return {
    windows,
    each,
    ownerOf,
    focusedFirst,
    remove,
    current: () => current,
    windowAt,
    setCurrent: raise,
    add: (window: YalqenWindow) => {
      windows.push(window);
      raise(window);
    },
    closed: (window: YalqenWindow) => {
      remove(window);
      if (current === window) current = windows.at(-1) ?? null;
    },
    owned: (contents: WebContents) => ownerOf(contents) !== undefined,
    windowOf: (contents: WebContents) => ownerOf(contents) ?? current,
    inRegularWindow: (contents: WebContents) =>
      windows.some((window) => !window.isPrivate && !window.isDeveloper && window.tabs.hasContents(contents)),
    mainWindow: () =>
      focusedFirst().find((window) => !window.isPrivate && !window.isDeveloper && window.webApp === null) ?? null,
    pushState: () => each((window) => window.pushState()),
    reloadPages: (prefix: string) => each((window) => window.tabs.reloadPages(prefix)),
  };
}
