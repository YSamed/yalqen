import type { ServiceWorkerMain, Session, WebContents } from 'electron';
import { ExtensionBridgeChannel, extensionIdOf, type ExtensionBridgeEvent } from '../../shared/extension-bridge.js';

type Send = (name: ExtensionBridgeEvent, args: unknown[]) => void;

const WORKER_PATIENCE_MS = 5000;
const USER_ACTION_MS = 5000;
const USER_ACTIONS: ReadonlySet<ExtensionBridgeEvent> = new Set([
  'action.onClicked',
  'commands.onCommand',
  'contextMenus.onClicked',
  'notifications.onButtonClicked',
  'notifications.onClicked',
  'omnibox.onInputEntered',
]);
const START_RETRY_MS = 100;

interface Receiver {
  extensionId(): string | null;
  send: Send;
}

// The extension pages and workers that run now, and the ways an event reaches them.
export class ExtensionReceivers {
  private readonly workers = new Map<number, Receiver>();
  private readonly pages = new Map<WebContents, Receiver>();
  private readonly lastActions = new Map<string, number>();

  constructor(private readonly session: Session) {}

  addPage(contents: WebContents): void {
    if (this.pages.has(contents)) return;
    this.pages.set(contents, {
      extensionId: () => (contents.isDestroyed() ? null : extensionIdOf(contents.getURL())),
      send: (name, args) => {
        if (!contents.isDestroyed()) contents.send(ExtensionBridgeChannel.event, name, args);
      },
    });
    contents.once('destroyed', () => this.pages.delete(contents));
  }

  addWorker(versionId: number, extensionId: string, worker: ServiceWorkerMain): void {
    this.workers.set(versionId, {
      extensionId: () => extensionId,
      send: (name, args) => {
        if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, name, args);
      },
    });
  }

  hasWorker(versionId: number): boolean {
    return this.workers.has(versionId);
  }

  removeWorker(versionId: number): void {
    this.workers.delete(versionId);
  }

  each(run: (extensionId: string, send: Send) => void): void {
    for (const { extensionId, send } of [...this.workers.values(), ...this.pages.values()]) {
      const id = extensionId();
      if (id) run(id, send);
    }
  }

  emit(name: ExtensionBridgeEvent, args: unknown[], wanted = (_extensionId: string) => true): void {
    this.each((extensionId, send) => {
      if (wanted(extensionId)) send(name, args);
    });
  }

  sendTo(extensionId: string, name: ExtensionBridgeEvent, args: unknown[]): void {
    this.emit(name, args, (id) => id === extensionId);
  }

  // A sleeping MV3 worker has no receiver, so start it before handing over a user action.
  deliver(extensionId: string, name: ExtensionBridgeEvent, args: unknown[], patienceMs = 0): Promise<void> | undefined {
    const byUser = USER_ACTIONS.has(name);
    if (byUser) this.lastActions.set(extensionId, Date.now());
    for (const page of this.pages.values()) if (page.extensionId() === extensionId) page.send(name, args);
    return this.sendToWorker(extensionId, name, args, Date.now() + (byUser ? WORKER_PATIENCE_MS : patienceMs));
  }

  /**
   * Whether the user just used the extension through its button, menu, shortcut or notification.
   * shortcut: Chrome also counts a click in a page that then messages the worker; pass the click on with the message
   * when an extension asks for permissions that way.
   */
  justUsed(extensionId: string): boolean {
    return Date.now() - (this.lastActions.get(extensionId) ?? -Infinity) < USER_ACTION_MS;
  }

  reloadPages(extensionId: string): void {
    for (const [contents, page] of this.pages) if (page.extensionId() === extensionId) contents.reload();
  }

  tellNewWorker(extensionId: string, name: ExtensionBridgeEvent, args: unknown[]): void {
    this.sendToWorker(extensionId, name, args, Date.now() + WORKER_PATIENCE_MS);
  }

  // The worker registers a moment after the extension loads, so an event that must arrive then is tried again.
  private sendToWorker(
    extensionId: string,
    name: ExtensionBridgeEvent,
    args: unknown[],
    until: number,
  ): Promise<void> | undefined {
    const extension = this.session.extensions.getExtension(extensionId);
    const background = (extension?.manifest as { background?: { service_worker?: unknown } } | undefined)?.background;
    if (!extension || typeof background?.service_worker !== 'string') return;
    return this.session.serviceWorkers.startWorkerForScope(extension.url).then(
      (worker) => {
        if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, name, args);
      },
      (error: unknown) => {
        if (Date.now() >= until) console.error(error);
        else setTimeout(() => this.sendToWorker(extensionId, name, args, until), START_RETRY_MS);
      },
    );
  }
}
