import fs from 'node:fs';
import path from 'node:path';
import { app, components } from 'electron';

const WIDEVINE_WAIT_MS = 3000;
const MISSING_MARK = 'widevine-missing';

interface WidevineStart {
  whenReady?: () => Promise<unknown>;
  folder?: string;
  waitMs?: number;
}

// Pages only see the Widevine CDM once it is registered, but the first run downloads it, so startup waits at most a few
// seconds. A start that waited in vain leaves a mark, and later starts download in the background until it arrives.
export async function widevineReady({
  whenReady = () => components.whenReady(),
  folder = app.getPath('userData'),
  waitMs = WIDEVINE_WAIT_MS,
}: WidevineStart = {}): Promise<void> {
  const mark = path.join(folder, MISSING_MARK);
  const wasMissing = fs.existsSync(mark);
  const ready = whenReady().then(
    () => {
      tryMark(() => fs.rmSync(mark, { force: true }));
      return true;
    },
    (error: unknown) => {
      console.error('Widevine CDM is unavailable', error, components?.status());
      return false;
    },
  );
  if (wasMissing) return;
  const timeout = new Promise<boolean>((resolve) => setTimeout(resolve, waitMs, false).unref());
  if (!(await Promise.race([ready, timeout]))) tryMark(() => fs.writeFileSync(mark, ''));
}

// Without its mark the next start only waits again, which must not stop this one.
function tryMark(change: () => void): void {
  try {
    change();
  } catch (error) {
    console.error('Could not update the Widevine mark', error);
  }
}

// An installed CDM loads from disk even when the component updater never starts, so blocking DRM deletes it.
export function removeWidevine(): void {
  fs.rmSync(path.join(app.getPath('userData'), 'WidevineCdm'), { recursive: true, force: true });
}
