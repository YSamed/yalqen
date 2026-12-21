import type { WebContents, ServiceWorkerMain } from 'electron';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import { debuggableUrl, DebuggerContexts } from './debugger-policy.js';
import { holdForExtension, releaseForExtension } from '../devtools/page-debugger.js';

interface DebuggerHost {
  watched: ReadonlySet<WebContents>;
  isTab(contents: WebContents): boolean;
  targetTab(id: number, caller?: WebContents): WebContents;
  checkPermission(id: string): void;
  sendTo(id: string, name: ExtensionBridgeEvent, args: unknown[]): void;
}
export class DebuggerApi {
  private readonly debuggees = new Map<
    WebContents,
    { extensionId: string; release: () => void; contexts: DebuggerContexts }
  >();
  private readonly debugWatched = new WeakSet<WebContents>();

  constructor(private readonly host: DebuggerHost) {}

  forget(id: string): void {
    for (const [contents, { extensionId }] of this.debuggees) if (extensionId === id) this.endDebugging(contents, null);
  }

  private endDebugging(contents: WebContents, reason: string | null): void {
    const session = this.debuggees.get(contents);
    if (!session) return;
    this.debuggees.delete(contents);
    session.release();
    if (!contents.isDestroyed()) releaseForExtension(contents);
    if (reason) this.host.sendTo(session.extensionId, 'debugger.onDetach', [{ tabId: contents.id }, reason]);
  }

  call(extensionId: string, method: unknown, raw: unknown, caller?: WebContents, worker?: ServiceWorkerMain): unknown {
    this.host.checkPermission(extensionId);
    const args = Array.isArray(raw) ? raw : [];
    if (method === 'getTargets')
      return [...this.host.watched]
        .filter((contents) => !contents.isDestroyed() && this.host.isTab(contents))
        .map((contents) => ({
          type: 'page',
          id: String(contents.id),
          tabId: contents.id,
          title: contents.getTitle(),
          url: contents.getURL(),
          attached: this.debuggees.has(contents),
        }));
    const target = (args[0] ?? {}) as { tabId?: unknown; sessionId?: unknown };
    if (typeof target.tabId !== 'number') throw new Error('Only tab targets are supported.');
    const contents = this.host.targetTab(target.tabId, caller);
    const session = this.debuggees.get(contents);
    if (method === 'attach') {
      if (session) throw new Error(`Another debugger is already attached to the tab with id: ${contents.id}.`);
      // Chrome keeps browser and other extensions' pages out of reach.
      if (!debuggableUrl(contents.getURL())) throw new Error('Cannot attach to this target.');
      holdForExtension(contents);
      this.debuggees.set(contents, {
        extensionId,
        release: worker && !worker.isDestroyed() ? worker.startTask().end : () => {},
        contexts: new DebuggerContexts(),
      });
      if (!this.debugWatched.has(contents)) {
        this.debugWatched.add(contents);
        contents.debugger.on('message', (_event, eventMethod, params, sessionId) => {
          const debuggee = this.debuggees.get(contents);
          if (!debuggee || sessionId) return;
          debuggee.contexts.observe(eventMethod, params);
          this.host.sendTo(debuggee.extensionId, 'debugger.onEvent', [{ tabId: contents.id }, eventMethod, params]);
        });
        // Chrome ends the session when the tab leaves the web for a browser page.
        contents.on('did-start-navigation', ({ url, isMainFrame }) => {
          if (isMainFrame && !debuggableUrl(url)) this.endDebugging(contents, 'target_closed');
        });
        contents.debugger.on('detach', () => this.endDebugging(contents, 'canceled_by_user'));
        contents.once('destroyed', () => this.endDebugging(contents, 'target_closed'));
      }
      return undefined;
    }
    if (!session || session.extensionId !== extensionId)
      throw new Error(`Debugger is not attached to the tab with id: ${contents.id}.`);
    if (method === 'detach') {
      this.endDebugging(contents, null);
      return undefined;
    }
    if (method === 'sendCommand') {
      const [, command, raw] = args;
      if (typeof command !== 'string') throw new Error('A command method is required.');
      if (target.sessionId !== undefined) throw new Error('Child sessions are not supported.');
      if (!debuggableUrl(contents.getURL())) throw new Error('Cannot access this target.');
      const params = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      const refusal = session.contexts.refusal(command, params);
      if (refusal) throw new Error(refusal);
      const contexts = session.contexts;
      return contents.debugger.sendCommand(command, params).then((result: unknown) => {
        contexts.created(command, result);
        return result;
      });
    }
    throw new Error(`Unsupported debugger method: ${String(method)}`);
  }
}
