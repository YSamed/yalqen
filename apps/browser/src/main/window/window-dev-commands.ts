import { dialog, type Session } from 'electron';
import { t } from '../../shared/i18n.js';
import { HISTORY_URL, NEW_TAB_URL, type DevCommandId } from '../../shared/types.js';
import { autoReloadSeconds, overridePatch } from '../devtools/dev-commands.js';
import type { AddressFormat } from '../devtools/page-export.js';
import { permissionOrigin } from '../privacy/permissions.js';
import { clearSiteData, sharedDomain, siteCookies } from '../privacy/site-data.js';
import type { YalqenWindow } from './window.js';
import type { AppContext } from './window-context.js';

interface DevActions {
  captureArea(): Promise<void>;
  copyAddress(format: AddressFormat): void;
  pickElement(): Promise<void>;
}

export function runDevCommand(id: DevCommandId, owner: YalqenWindow, app: AppContext, actions: DevActions): void {
  const tabs = owner.tabs;
  const browsing = tabs.activeSession();
  const seconds = autoReloadSeconds(id);
  if (seconds) {
    tabs.setAutoReload(seconds);
    return;
  }
  const patch = overridePatch(id, tabs.activeOverrides());
  if (patch) {
    tabs.updateOverrides(patch);
    return;
  }
  switch (id) {
    case 'hard-reload':
      tabs.reloadIgnoringCache();
      break;
    case 'auto-reload-off':
      tabs.setAutoReload(null);
      break;
    case 'responsive':
      tabs.toggleResponsive();
      break;
    case 'screenshot':
      void owner.saveScreenshot(false);
      break;
    case 'full-page-screenshot':
      void owner.saveScreenshot(true);
      break;
    case 'capture-area':
      void actions.captureArea();
      break;
    case 'copy-address':
      actions.copyAddress('url');
      break;
    case 'copy-markdown':
      actions.copyAddress('markdown');
      break;
    case 'copy-curl':
      actions.copyAddress('curl');
      break;
    case 'pick-element':
      void actions.pickElement();
      break;
    case 'devtools':
      tabs.toggleDevTools();
      break;
    case 'view-source':
      tabs.viewSource();
      break;
    case 'device':
      tabs.toggleEmulation(app.deviceId());
      break;
    case 'rotate-device':
      tabs.rotateDevice();
      break;
    case 'clear-cache':
      void browsing.clearCache().then(() => tabs.reloadIgnoringCache());
      break;
    case 'edit-request-rules':
      tabs.openSettings('developer');
      break;
    case 'developer-window':
      app.openWindow({ developer: true, from: owner });
      break;
    case 'clear-site-data': {
      const origin = permissionOrigin(tabs.activeUrl);
      if (origin) void confirmClearSiteData(owner, app, browsing, origin, tabs.activeIsPrivate);
      break;
    }
  }
}

async function confirmClearSiteData(
  owner: YalqenWindow,
  app: AppContext,
  browsing: Session,
  origin: string,
  isPrivate: boolean,
): Promise<void> {
  const host = new URL(origin).hostname;
  const { own, shared } = siteCookies(await browsing.cookies.get({}).catch(() => []), host);
  const domain = sharedDomain(shared);
  const lines = [t('siteData.confirmDetail', { count: own.length })];
  if (domain) lines.push(t('siteData.confirmShared', { domain, count: shared.length }));
  const buttons = [t('siteData.cancel'), t('siteData.confirmClear')];
  if (domain) buttons.push(t('siteData.confirmClearShared', { domain }));
  const { response, checkboxChecked } = await dialog.showMessageBox(owner.window, {
    type: 'warning',
    message: t('siteData.confirmTitle', { host }),
    detail: lines.join('\n\n'),
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    ...(isPrivate ? {} : { checkboxLabel: t('siteData.alsoHistory'), checkboxChecked: false }),
  });
  if (response === 0) return;
  const sharedToo = response === 2 && domain !== null;
  await clearSiteData(browsing, origin, sharedToo);
  if (checkboxChecked && !isPrivate) {
    const removeHistory = () => {
      if (!app.library(owner.tabs.activeSpaceId).history.removeSite(sharedToo ? domain : host, sharedToo)) return;
      owner.tabs.reloadPages(HISTORY_URL);
      owner.tabs.reloadPages(NEW_TAB_URL);
    };
    removeHistory();
    // The reload below records a fresh visit of the same site; drop that one too.
    owner.tabs.activeContents()?.once('did-navigate', removeHistory);
  }
  owner.tabs.reloadIgnoringCache();
}
