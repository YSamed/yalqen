import { createApiContext, type Bridge } from './context.js';
import { installTabs } from './tabs.js';
import { installMessaging } from './messaging.js';
import { installUserScripts } from './user-scripts.js';
import { installExtensionServices } from './extension-services.js';
import { installBrowserServices } from './browser-services.js';
import { installMenusAndNavigation } from './menus-and-navigation.js';
import { installLibrary } from './library.js';
import { installActions } from './actions.js';
import { installWindowsAndDownloads } from './windows-and-downloads.js';
import { installNetworkPermissions } from './network-permissions.js';
import { installProxy } from './proxy.js';

export default function installExtensionApis(api: Bridge): void {
  const context = createApiContext(api);
  if (!context) return;
  const tabs = installTabs(context);
  installMessaging(context);
  installUserScripts(context);
  installExtensionServices(context, tabs);
  installBrowserServices(context);
  installMenusAndNavigation(context);
  installLibrary(context);
  installActions(context);
  installWindowsAndDownloads(context);
  installNetworkPermissions(context);
  installProxy(context);
  context.hideOptional();
}
