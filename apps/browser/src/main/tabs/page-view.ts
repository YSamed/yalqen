import { WebContentsView, type Session } from 'electron';

export const DARK_START_ARG = '--yalqen-dark-start';

export function pageWebPreferences(preload: string, darkStart: boolean) {
  return {
    preload,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    additionalArguments: darkStart ? [DARK_START_ARG] : [],
  };
}

export function createPageView(preload: string, session: Session, darkStart = false): WebContentsView {
  return new WebContentsView({ webPreferences: { ...pageWebPreferences(preload, darkStart), session } });
}
