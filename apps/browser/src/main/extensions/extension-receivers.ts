import type { ServiceWorkerMain, Session, WebContents } from 'electron';
import { ExtensionBridgeChannel, extensionIdOf, type ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import type { Manifest } from './extension-manifest.js';

type Send = (name: ExtensionBridgeEvent, args: unknown[]) => void;

interface Receiver {
  extensionId(): string | null;
  send: Send;
}

// The extension pages and workers that run now, and the ways an event reaches them.
export class ExtensionReceivers {
  private readonly workers = new Map<number, Receiver>();
  private readonly pages = new Map<WebContents, Receiver>();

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
  deliver(extensionId: string, name: ExtensionBridgeEvent, args: unknown[]): void {
    for (const page of this.pages.values()) if (page.extensionId() === extensionId) page.send(name, args);
    const extension = this.session.extensions.getExtension(extensionId);
    const background = (extension?.manifest as { background?: { service_worker?: unknown } } | undefined)?.background;
    if (!extension || typeof background?.service_worker !== 'string') return;
    this.session.serviceWorkers.startWorkerForScope(extension.url).then(
      (worker) => {
        if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, name, args);
      },
      (error: unknown) => console.error(error),
    );
  }

  dispatchInstalled(extensionId: string, details: unknown, attempt = 0): void {
    const extension = this.session.extensions.getExtension(extensionId);
    if (!extension) return;
    // The worker registers and the background page opens a moment after the extension loads.
    const retry = () => {
      if (attempt < 10) setTimeout(() => this.dispatchInstalled(extensionId, details, attempt + 1), 500);
    };
    if ((extension.manifest as Manifest).manifest_version === 2) {
      const page = [...this.pages].find(
        ([contents, receiver]) => receiver.extensionId() === extensionId && contents.getType() === 'backgroundPage',
      );
      if (page && !page[0].isLoading()) page[1].send('runtime.onInstalled', [details]);
      else retry();
      return;
    }
    this.session.serviceWorkers.startWorkerForScope(extension.url).then((worker) => {
      if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, 'runtime.onInstalled', [details]);
    }, retry);
  }
}
