import { app, type IpcMainInvokeEvent, type ServiceWorkerMain, type WebContents } from 'electron';
import { ExtensionBridgeChannel, type ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import { listOf } from '../../shared/untyped.js';
import { findNativeHost, NativeMessaging, type NativePortOwner } from './native-messaging.js';

const workerKey = (versionId: number) => `worker:${versionId}`;

// The native messaging ports extensions hold. A port closes with the page or the worker that opened it.
export class ExtensionNativePorts {
  private readonly hosts = new NativeMessaging((name, extensionId) =>
    findNativeHost(name, extensionId, app.getPath('userData')),
  );
  private readonly watchedPages = new WeakSet<WebContents>();

  forget(extensionId: string): void {
    this.hosts.disconnectWhere((id) => id === extensionId);
  }

  workerStopped(versionId: number): void {
    this.hosts.disconnectWhere((_id, key) => key === workerKey(versionId));
  }

  workerOwner(versionId: number, worker: ServiceWorkerMain): NativePortOwner {
    const send = (name: ExtensionBridgeEvent, args: unknown[]) => {
      if (!worker.isDestroyed()) worker.send(ExtensionBridgeChannel.event, name, args);
    };
    return {
      key: workerKey(versionId),
      message: (portId, message) => send('runtime.nativeMessage', [portId, message]),
      disconnect: (portId, error) => send('runtime.nativeDisconnect', [portId, error]),
      // Chrome keeps a worker alive while it holds a native port.
      hold: () => (worker.isDestroyed() ? () => {} : worker.startTask().end),
    };
  }

  pageOwner({ sender: contents, senderFrame: frame }: IpcMainInvokeEvent): NativePortOwner {
    const key = `contents:${contents.id}`;
    if (!this.watchedPages.has(contents)) {
      this.watchedPages.add(contents);
      const drop = () => this.hosts.disconnectWhere((_id, owner) => owner === key);
      contents.once('destroyed', drop);
      contents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) drop();
      });
    }
    const send = (name: ExtensionBridgeEvent, args: unknown[]) => {
      if (frame && !frame.isDestroyed()) frame.send(ExtensionBridgeChannel.event, name, args);
    };
    return {
      key,
      message: (portId, message) => send('runtime.nativeMessage', [portId, message]),
      disconnect: (portId, error) => send('runtime.nativeDisconnect', [portId, error]),
    };
  }

  call(extensionId: string, owner: NativePortOwner, method: unknown, args: unknown): unknown {
    const [first, second] = listOf(args);
    if (method === 'connect' && typeof first === 'string') return this.hosts.connect(extensionId, first, owner);
    if (method === 'post' && typeof first === 'number') return this.hosts.post(first, second, owner.key);
    if (method === 'disconnect' && typeof first === 'number') return this.hosts.disconnect(first, owner.key);
    if (method === 'send' && typeof first === 'string') return this.hosts.sendOnce(extensionId, first, second);
    throw new Error(`Unknown native messaging call: ${String(method)}`);
  }
}
