import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, crashReporter, shell } from 'electron';

const MAX_LINES = 200;
const MAX_DUMPS = 5;
const MAX_FRAMES = 12;

const logFile = () => path.join(app.getPath('userData'), 'crash-log.txt');

/** Names what crashed without saying which site was open. */
export function processLabel(url: string): string {
  try {
    const { protocol, pathname } = new URL(url);
    if (protocol === 'http:' || protocol === 'https:') return 'web page';
    if (protocol === 'chrome-extension:') return 'extension';
    if (protocol === 'yalqen:') return `interface ${path.posix.basename(pathname)}`.trim();
    return protocol.slice(0, -1);
  } catch {
    return 'empty page';
  }
}

/** An error message can quote an address or page text, so only its type and code locations are kept. */
export function safeStack(error: unknown, home = os.homedir()): string {
  if (!(error instanceof Error)) return typeof error;
  const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  return [error.name, ...frames.slice(0, MAX_FRAMES).map((line) => line.trim().replaceAll(home, '~'))].join(' | ');
}

export function appendLine(file: string, line: string): void {
  try {
    let lines: string[] = [];
    try {
      lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    } catch {}
    fs.writeFileSync(file, [...lines.slice(1 - MAX_LINES), line, ''].join('\n'), { mode: 0o600 });
  } catch (error) {
    console.warn('[crash] could not write the log:', error);
  }
}

/** Keeps the newest dumps: each holds a few MB of process memory, which can include page content. */
export function pruneDumps(directory: string, keep = MAX_DUMPS): void {
  try {
    const dumps = fs
      .readdirSync(directory, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.dmp'))
      .map((name) => path.join(directory, name))
      .map((file) => ({ file, time: fs.statSync(file).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    for (const { file } of dumps.slice(keep)) {
      fs.rmSync(file, { force: true });
      fs.rmSync(file.replace(/\.dmp$/, '.meta'), { force: true });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[crash] could not prune dumps:', error);
  }
}

function record(what: string, detail: string): void {
  const system = `${process.platform} ${os.release()} ${process.arch}`;
  appendLine(logFile(), `${new Date().toISOString()} Yalqen ${app.getVersion()} ${system} ${what}: ${detail}`);
}

/** Crashes stay on this device: nothing is uploaded. */
export function startCrashLog(): void {
  crashReporter.start({ uploadToServer: false });
  pruneDumps(app.getPath('crashDumps'));
  app.on('render-process-gone', (_event, contents, { reason, exitCode }) => {
    if (reason !== 'clean-exit') record(processLabel(contents.getURL()), `${reason} (${exitCode})`);
  });
  app.on('child-process-gone', (_event, { type, reason, exitCode, name }) => {
    if (reason !== 'clean-exit') record(name ? `${type} ${name}` : type, `${reason} (${exitCode})`);
  });
  // The monitor only observes: Electron still shows its own error dialog.
  process.on('uncaughtExceptionMonitor', (error, origin) => record(origin, safeStack(error)));
}

export function showCrashLog(): void {
  const file = logFile();
  if (fs.existsSync(file)) shell.showItemInFolder(file);
  else void shell.openPath(path.dirname(file));
}
