import type { WebContents } from 'electron';
import { fullPageClip } from './page-export.js';
import type { ProtocolCommand } from './page-overrides.js';
import {
  PREPARE_SCREENSHOT_SCRIPT,
  RESTORE_SCREENSHOT_CONTENT_SCRIPT,
  REVEAL_SCREENSHOT_CONTENT_SCRIPT,
} from './screenshot-preparation.js';

const PROTOCOL_VERSION = '1.3';
const SCREENSHOT_WORLD_ID = 1005;
const captures = new WeakMap<WebContents, Promise<Buffer>>();
const leases = new WeakMap<WebContents, number>();
const extensionHolds = new WeakSet<WebContents>();

export function attachDebugger(contents: WebContents): void {
  if (!contents.debugger.isAttached()) contents.debugger.attach(PROTOCOL_VERSION);
}

export function detachDebugger(contents: WebContents): void {
  if (extensionHolds.has(contents)) return;
  if (!leases.get(contents) && !contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach();
}

// An extension shares the page's one debugger session with Yalqen, which must not detach it underneath the extension.
export function holdForExtension(contents: WebContents): void {
  attachDebugger(contents);
  extensionHolds.add(contents);
}

// shortcut: dropping the session also drops an unleased one Yalqen attached meanwhile (tab freezer), as tab overrides already do.
export function releaseForExtension(contents: WebContents): void {
  extensionHolds.delete(contents);
  detachDebugger(contents);
}

export async function withDebugger<T>(contents: WebContents, operation: () => Promise<T>): Promise<T> {
  attachDebugger(contents);
  leases.set(contents, (leases.get(contents) ?? 0) + 1);
  try {
    return await operation();
  } finally {
    const remaining = (leases.get(contents) ?? 1) - 1;
    if (remaining) leases.set(contents, remaining);
    else leases.delete(contents);
  }
}

export async function sendCommands(contents: WebContents, commands: readonly ProtocolCommand[]): Promise<void> {
  await withDebugger(contents, async () => {
    for (const { method, params, optional } of commands) {
      try {
        await contents.debugger.sendCommand(method, params);
      } catch (error) {
        if (!optional) throw error;
      }
    }
  });
}

export async function captureFullPage(contents: WebContents): Promise<Buffer> {
  const pending = captures.get(contents);
  if (pending) return pending;
  const capture = withDebugger(contents, () => capturePreparedPage(contents));
  captures.set(contents, capture);
  try {
    return await capture;
  } finally {
    captures.delete(contents);
  }
}

async function capturePreparedPage(contents: WebContents): Promise<Buffer> {
  attachDebugger(contents);
  const dbg = contents.debugger;
  await contents.executeJavaScriptInIsolatedWorld(SCREENSHOT_WORLD_ID, [{ code: PREPARE_SCREENSHOT_SCRIPT }]);
  try {
    await contents.executeJavaScriptInIsolatedWorld(SCREENSHOT_WORLD_ID, [{ code: REVEAL_SCREENSHOT_CONTENT_SCRIPT }]);
    const metrics = (await dbg.sendCommand('Page.getLayoutMetrics')) as {
      cssContentSize: { width: number; height: number };
    };
    const pixelRatio = Number(await contents.executeJavaScript('window.devicePixelRatio')) || 1;
    const { data } = (await dbg.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: fullPageClip(metrics.cssContentSize, pixelRatio),
    })) as { data: string };
    return Buffer.from(data, 'base64');
  } finally {
    if (!contents.isDestroyed()) {
      await contents
        .executeJavaScriptInIsolatedWorld(SCREENSHOT_WORLD_ID, [{ code: RESTORE_SCREENSHOT_CONTENT_SCRIPT }])
        .catch(() => {});
    }
  }
}
