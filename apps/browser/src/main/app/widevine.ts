import fs from 'node:fs';
import path from 'node:path';
import { app, components } from 'electron';

const WIDEVINE_WAIT_MS = 3000;

// Pages only see the Widevine CDM once it is registered, but the first run downloads it, so startup waits at most a few seconds.
export function widevineReady(waitMs = WIDEVINE_WAIT_MS): Promise<void> {
  const ready = components.whenReady().then(
    () => undefined,
    (error: unknown) => console.error('Widevine CDM is unavailable', error, components.status()),
  );
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, waitMs).unref());
  return Promise.race([ready, timeout]);
}

// An installed CDM loads from disk even when the component updater never starts, so blocking DRM deletes it.
export function removeWidevine(): void {
  fs.rmSync(path.join(app.getPath('userData'), 'WidevineCdm'), { recursive: true, force: true });
}
