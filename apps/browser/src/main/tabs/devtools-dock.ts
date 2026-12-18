import { DEVTOOLS_SIDES, type DevToolsSide } from './page-placement.js';

const PREFIX = 'yalqen-dock-side ';

export const DOCK_SIDE_HOOK = `(async () => {
  const untilFrontendReady = async (attempts = 200) => {
    while (!document.querySelector('.main-tabbed-pane') && attempts-- > 0) await new Promise((resolve) => setTimeout(resolve, 50));
  };
  await untilFrontendReady();
  const { DockController } = await import('devtools://devtools/bundled/ui/legacy/legacy.js');
  const hide = (attempts = 50) => {
    try {
      globalThis.Emulation.AdvancedApp.instance().rootSplitWidget.hideMain();
    } catch {
      if (attempts > 0) setTimeout(() => hide(attempts - 1), 100);
    }
  };
  // The frontend can show its page placeholder again after the first hide (it re-applies its docked layout once
  // it hears from the host), which leaves the panels squeezed beside an empty area. Hide it whenever it comes back.
  const keepHidden = (attempts = 50) => {
    try {
      const split = globalThis.Emulation.AdvancedApp.instance().rootSplitWidget;
      split.addEventListener('ShowModeChanged', () => {
        if (split.showMode() !== 'OnlySidebar') setTimeout(hide, 0);
      });
    } catch {
      if (attempts > 0) setTimeout(() => keepHidden(attempts - 1), 100);
    }
  };
  DockController.DockController.instance().addEventListener(DockController.Events.DOCK_SIDE_CHANGED, (event) => {
    console.log(${JSON.stringify(PREFIX)} + JSON.stringify(event.data.to));
    setTimeout(hide, 0);
  });
  keepHidden();
  hide();
})()`;

export function dockSideFromMessage(message: string): DevToolsSide | null {
  if (!message.startsWith(PREFIX)) return null;
  const side: unknown = JSON.parse(message.slice(PREFIX.length));
  return DEVTOOLS_SIDES.find((item) => item === side) ?? null;
}
