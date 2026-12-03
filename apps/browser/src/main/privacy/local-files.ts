import { app, type Session } from 'electron';
import { HEADER_STAGE, setReceiveStage } from './header-stages.js';

// The GrantFileProtocolExtraPrivileges fuse must stay on because castLabs refuses to sign the app without it.
// These two limits replace it. The settings keep local pages out of each other's windows and frames, and the policy
// keeps fetch, XHR, JSON imports and workers away from local files. Images, styles and scripts still load.
const BLINK_SETTINGS = 'allowUniversalAccessFromFileURLs=false,allowFileAccessFromFileURLs=false';
const LOCAL_PAGE_CSP =
  'connect-src http: https: ws: wss: data: blob:; worker-src http: https: data: blob:; object-src http: https: data: blob:';

export function isolateLocalPages(): void {
  app.commandLine.appendSwitch('blink-settings', BLINK_SETTINGS);
}

export function protectLocalFiles(session: Session): void {
  setReceiveStage(session, HEADER_STAGE.localFiles, ({ url }, headers) =>
    url.startsWith('file:')
      ? {
          responseHeaders: {
            ...headers,
            'Content-Security-Policy': [...(headers['Content-Security-Policy'] ?? []), LOCAL_PAGE_CSP],
          },
        }
      : null,
  );
}
