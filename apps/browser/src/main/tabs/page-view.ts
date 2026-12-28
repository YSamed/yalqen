import { WebContentsView, type Session } from 'electron';

export const DARK_START_ARG = '--yalqen-dark-start';
const HOLD_MEDIA_ARG = '--yalqen-hold-media';

/** `holdMedia` is for users who let links open behind the current tab: such a page waits with its media until shown. */
export function pageWebPreferences(preload: string, darkStart: boolean, holdMedia = false) {
  return {
    preload,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    additionalArguments: [...(darkStart ? [DARK_START_ARG] : []), ...(holdMedia ? [HOLD_MEDIA_ARG] : [])],
  };
}

export function createPageView(
  preload: string,
  session: Session,
  darkStart = false,
  holdMedia = false,
): WebContentsView {
  return new WebContentsView({ webPreferences: { ...pageWebPreferences(preload, darkStart, holdMedia), session } });
}
