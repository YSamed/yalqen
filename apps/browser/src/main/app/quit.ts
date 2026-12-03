import type { Event } from 'electron';
import { confirmWindowsClose, type ClosingWindow } from '../window/close-windows.js';

interface QuitOptions {
  windows: readonly ClosingWindow[];
  confirmQuit(): Promise<boolean>;
  beforeClose(): Promise<void>;
  saveSession(resume: boolean): void;
  quit(): void;
}

export class QuitController {
  private pending = false;
  private closing = false;

  constructor(private readonly options: QuitOptions) {}

  get isQuitting(): boolean {
    return this.closing;
  }

  beforeQuit(event: Pick<Event, 'preventDefault'>): void {
    if (this.closing) return;
    event.preventDefault();
    void this.finish({ ask: true });
  }

  lastWindowClosing(): void {
    this.closing = true;
    this.options.saveSession(false);
  }

  prepareUpdate(): Promise<boolean> {
    return this.prepare({ resume: true });
  }

  relaunch(schedule: () => void): void {
    void this.finish({ schedule });
  }

  private async finish({ ask, schedule }: { ask?: boolean; schedule?: () => void }): Promise<void> {
    if (!(await this.prepare({ ask }))) return;
    schedule?.();
    this.options.quit();
  }

  private async prepare({ ask = false, resume = false }: { ask?: boolean; resume?: boolean }): Promise<boolean> {
    if (this.closing || this.pending) return false;
    this.pending = true;
    try {
      if (ask && !(await this.options.confirmQuit())) return false;
      // The last window can close while the question is open, which already ends the session.
      if (this.closing) return false;
      const approved = await confirmWindowsClose(
        this.options.windows,
        () => this.options.beforeClose(),
        () => {
          this.closing = false;
        },
      );
      if (!approved) return false;
      this.closing = true;
      this.options.saveSession(resume);
      return true;
    } finally {
      this.pending = false;
    }
  }
}
