import { DEVTOOLS_SIDES, type DevToolsSide } from './page-placement.js';

const PREFIX = 'yalqen-dock-side ';

export const DOCK_SIDE_HOOK = `(async () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
  for (let attempts = 100; !document.querySelector('.main-tabbed-pane') && attempts > 0; attempts--) await pause();
  const { DockController } = await import('devtools://devtools/bundled/ui/legacy/legacy.js');
  // Yalqen places the page itself, so the frontend's own page area stays hidden whenever it comes back.
  // instance() throws until the frontend has created its app.
  const rootSplit = () => {
    try {
      return globalThis.Emulation.AdvancedApp.instance().rootSplitWidget;
    } catch {
      return undefined;
    }
  };
  const hide = () => {
    const split = rootSplit();
    if (split && split.showMode() !== 'OnlySidebar') split.hideMain();
  };
  DockController.DockController.instance().addEventListener(DockController.Events.DOCK_SIDE_CHANGED, (event) => {
    console.log(${JSON.stringify(PREFIX)} + JSON.stringify(event.data.to));
    setTimeout(hide, 0);
  });
  // The root split exists only once the frontend has shown its UI, which takes seconds on a busy machine.
  for (let attempts = 600; !rootSplit() && attempts > 0; attempts--) await pause();
  rootSplit()?.addEventListener('ShowModeChanged', () => setTimeout(hide, 0));
  hide();
})()`;

export function dockSideFromMessage(message: string): DevToolsSide | null {
  if (!message.startsWith(PREFIX)) return null;
  const side: unknown = JSON.parse(message.slice(PREFIX.length));
  return DEVTOOLS_SIDES.find((item) => item === side) ?? null;
}
