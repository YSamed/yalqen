import fs from 'node:fs';
import { app } from 'electron';
import { asksForWindow, externalUrls, launchedWebApp } from './launch.js';

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export class ExternalUrlInbox {
  private readonly pending: string[];
  private readonly pendingWebApps: string[] = [];
  private open: ((urls: string[]) => void) | null = null;

  constructor(primary: boolean) {
    this.pending = primary ? externalUrls(process.argv.slice(1), process.cwd(), isFile) : [];
    if (primary) this.queueWebApp(process.argv);
    app.on('open-url', (event, url) => {
      event.preventDefault();
      this.receive(externalUrls([url], process.cwd(), isFile));
    });
    app.on('open-file', (event, file) => {
      event.preventDefault();
      this.receive(externalUrls([file], process.cwd(), isFile));
    });
    app.on('second-instance', (_event, argv, workingDirectory) => {
      this.receive(externalUrls(argv.slice(1), workingDirectory, isFile));
      if (!this.open) this.queueWebApp(argv);
    });
  }

  asksForWindow(argv: readonly string[], workingDirectory: string): boolean {
    return asksForWindow(argv.slice(1), workingDirectory, isFile);
  }

  deliverTo(open: (urls: string[]) => void): string[] {
    this.open = open;
    return this.pending.splice(0);
  }

  /** The web apps that launchers asked for before the browser could open them. */
  takeWebApps(): string[] {
    return this.pendingWebApps.splice(0);
  }

  private queueWebApp(argv: readonly string[]): void {
    const id = launchedWebApp(argv);
    if (id) this.pendingWebApps.push(id);
  }

  private receive(urls: string[]): void {
    if (urls.length === 0) return;
    if (this.open) this.open(urls);
    else this.pending.push(...urls);
  }
}
