import { randomUUID } from 'node:crypto';
import { nativeImage, Notification, type Session } from 'electron';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import { extensionFile } from './extension-manifest.js';

export class ExtensionNotifications {
  private readonly notifications = new Map<string, Map<string, Notification>>();

  constructor(
    private readonly session: Session,
    private readonly deliver: (id: string, name: ExtensionBridgeEvent, args: unknown[]) => void,
    private readonly checkPermission: (id: string) => void,
  ) {}

  forget(id: string): void {
    for (const notification of this.notifications.get(id)?.values() ?? []) notification.close();
    this.notifications.delete(id);
  }

  call(extensionId: string, method: unknown, args: unknown): unknown {
    this.checkPermission(extensionId);
    const [id, options] = Array.isArray(args) ? args : [];
    const shown = this.notifications.get(extensionId) ?? new Map<string, Notification>();
    this.notifications.set(extensionId, shown);
    if (method === 'getAll') return Object.fromEntries([...shown.keys()].map((key) => [key, true]));
    if (method === 'getPermissionLevel') return Notification.isSupported() ? 'granted' : 'denied';
    if (method === 'clear') {
      const notification = typeof id === 'string' ? shown.get(id) : undefined;
      if (!notification) return false;
      shown.delete(id as string);
      notification.close();
      return true;
    }
    if (method !== 'create') throw new Error('Unsupported notifications method');
    if (!Notification.isSupported()) throw new Error('Notifications are not supported');
    const { title, message, buttons, silent, iconUrl } = (
      typeof options === 'object' && options !== null ? options : {}
    ) as {
      title?: unknown;
      message?: unknown;
      buttons?: unknown;
      silent?: unknown;
      iconUrl?: unknown;
    };
    if (typeof title !== 'string' || typeof message !== 'string')
      throw new Error('Notification title and message are required');
    const notificationId = typeof id === 'string' && id ? id : randomUUID();
    shown.get(notificationId)?.close();
    const notification = new Notification({
      title,
      body: message,
      silent: silent === true,
      icon: this.notificationIcon(extensionId, iconUrl),
      actions: (Array.isArray(buttons) ? buttons : []).slice(0, 2).map((button: { title?: unknown }) => ({
        type: 'button' as const,
        text: String(button?.title ?? ''),
      })),
    });
    shown.set(notificationId, notification);
    notification.on('click', () => this.deliver(extensionId, 'notifications.onClicked', [notificationId]));
    notification.on('action', (event) =>
      this.deliver(extensionId, 'notifications.onButtonClicked', [notificationId, event.actionIndex]),
    );
    notification.on('close', () => {
      if (shown.get(notificationId) !== notification) return;
      shown.delete(notificationId);
      this.deliver(extensionId, 'notifications.onClosed', [notificationId, true]);
    });
    notification.show();
    return notificationId;
  }

  private notificationIcon(extensionId: string, iconUrl: unknown): Electron.NativeImage | undefined {
    if (typeof iconUrl !== 'string' || !iconUrl) return undefined;
    const extension = this.session.extensions.getExtension(extensionId);
    const file = extension && !iconUrl.startsWith('data:') ? extensionFile(extension.path, extensionId, iconUrl) : null;
    const icon = iconUrl.startsWith('data:')
      ? nativeImage.createFromDataURL(iconUrl)
      : file
        ? nativeImage.createFromPath(file)
        : null;
    return icon && !icon.isEmpty() ? icon : undefined;
  }
}
