import { IpcChannel, PageChannel, type ChromeLayout, type UiAction } from '../../shared/types.js';
import type { YalqenWindow } from './window.js';

export type IpcEvent = Electron.IpcMainEvent | Electron.IpcMainInvokeEvent;
export type IpcRegistrar = Pick<Electron.IpcMain, 'handle' | 'on'>;

export interface WindowIpcHost {
  windows: readonly YalqenWindow[];
  accent(): string;
}

export const uiSenderWindow = (windows: readonly YalqenWindow[], event: IpcEvent) =>
  windows.find((window) => window.uiContents === event.sender);

// The floating chat view hosts the agent panel too, but only the window UI may change the layout.
export const senderWindow = (windows: readonly YalqenWindow[], event: IpcEvent) =>
  windows.find((window) => window.ownsAgentPanel(event.sender));

export function registerWindowIpc(ipc: IpcRegistrar, { windows, accent }: WindowIpcHost): void {
  ipc.handle(PageChannel.pickerAccent, () => accent());
  ipc.handle(IpcChannel.getState, (event) => senderWindow(windows, event)?.state() ?? null);
  ipc.handle(IpcChannel.sidebarPeekHeld, (event) => uiSenderWindow(windows, event)?.holdsSidebarPeek() ?? false);
  ipc.on(IpcChannel.setLayout, (event, next: ChromeLayout) => uiSenderWindow(windows, event)?.setLayout(next));
  ipc.on(IpcChannel.action, (event, action: UiAction) => senderWindow(windows, event)?.handleAction(action));
}
