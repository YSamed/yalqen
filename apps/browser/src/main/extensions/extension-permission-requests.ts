import type { WebContents } from 'electron';
import { t } from '../../shared/i18n.js';
import type { ConfirmRequest } from '../../shared/types.js';
import type { Manifest, PermissionSet } from './extension-manifest.js';
import { addPermissions, isEmpty, removePermissions } from './extension-permissions.js';
import type { ExtensionManager } from './extensions.js';
import { permissionLines, silentLine } from './permission-text.js';

// Electron learns new permissions only from a reload, which cuts off every page and worker of the extension. So the one
// that asked gets its answer first, and this long to save the choice; Dark Reader writes its settings after a second.
const RELOAD_DELAY_MS = 2000;

const NOTHING: PermissionSet = { permissions: [], origins: [] };

interface PermissionHost {
  extensions: Pick<ExtensionManager, 'list' | 'missingPermissions' | 'removablePermissions' | 'saveGranted'>;
  confirm(request: ConfirmRequest, contents?: WebContents): Promise<boolean>;
  /** Tells the extension what it may do from now on, ahead of its reload. */
  changed(id: string, manifest: Manifest, removed?: PermissionSet): Promise<void>;
  reload(id: string, added: PermissionSet): Promise<void>;
}

// Answers chrome.permissions.request and remove, which Electron refuses, and asks the user in Yalqen's own dialog.
export class ExtensionPermissionRequests {
  private readonly asking = new Set<string>();
  /** What each extension that waits for its reload got since the last one, which is nothing when it only gave back. */
  private readonly added = new Map<string, PermissionSet>();
  private readonly reloads = new Map<string, NodeJS.Timeout>();

  constructor(private readonly host: PermissionHost) {}

  async request(id: string, wanted: PermissionSet, contents?: WebContents): Promise<boolean> {
    const { extensions } = this.host;
    const missing = extensions.missingPermissions(id, wanted);
    if (!missing || this.asking.has(id)) return false;
    // A reload for an earlier answer waits, since it would close the page that asks now.
    this.asking.add(id);
    clearTimeout(this.reloads.get(id));
    try {
      if (!(await this.host.confirm(this.question(id, missing), contents))) return false;
      // The extension may have been updated, or its site access changed, while the question was open.
      if (JSON.stringify(extensions.missingPermissions(id, wanted)) !== JSON.stringify(missing)) return false;
      const manifest = extensions.saveGranted(id, (granted) => addPermissions(granted, missing));
      this.added.set(id, addPermissions(this.added.get(id) ?? NOTHING, missing));
      await this.host.changed(id, manifest);
      return true;
    } finally {
      this.asking.delete(id);
      this.reloadSoon(id);
    }
  }

  remove(id: string, unwanted: PermissionSet): boolean {
    const { extensions } = this.host;
    const removed = extensions.removablePermissions(id, unwanted);
    if (isEmpty(removed)) return true;
    const manifest = extensions.saveGranted(id, (granted) => removePermissions(granted, removed));
    this.added.set(id, removePermissions(this.added.get(id) ?? NOTHING, removed));
    void this.host.changed(id, manifest, removed);
    this.reloadSoon(id);
    return true;
  }

  private question(id: string, { permissions, origins }: PermissionSet): ConfirmRequest {
    const extension = this.host.extensions.list().find((item) => item.id === id);
    const lines = permissionLines([...permissions, ...origins]);
    return {
      icon: 'extensions',
      ...(extension?.icon ? { image: extension.icon } : {}),
      title: t('extensions.permissionsPrompt', { name: extension?.name ?? id }),
      message: t('extensions.permissionsMessage'),
      items: lines.length > 0 ? lines : permissions.map(silentLine),
      confirmLabel: t('extensions.permissionsAllow'),
      cancelLabel: t('webStoreApi.cancel'),
    };
  }

  private reloadSoon(id: string): void {
    clearTimeout(this.reloads.get(id));
    if (!this.added.has(id) || this.asking.has(id)) return;
    const reload = () => {
      const added = this.added.get(id) ?? NOTHING;
      this.added.delete(id);
      this.reloads.delete(id);
      this.host.reload(id, added).catch((error: unknown) => console.error(error));
    };
    this.reloads.set(id, setTimeout(reload, RELOAD_DELAY_MS));
  }
}
