const OPEN_DELAY_MS = 120;
const CLOSE_DELAY_MS = 400;

// Opens the hidden sidebar while the pointer rests at the window edge, without touching the saved hidden state.
export class SidebarPeek {
  open = $state(false);
  private inside = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly held: () => Promise<boolean>) {}

  approach(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.open = true;
      this.inside = true;
    }, OPEN_DELAY_MS);
  }

  hold(): void {
    clearTimeout(this.timer);
    this.open = true;
    this.inside = true;
  }

  retreat(): void {
    if (!this.open) clearTimeout(this.timer);
  }

  pointerAt(inside: boolean): void {
    if (!this.open || inside === this.inside) return;
    this.inside = inside;
    clearTimeout(this.timer);
    if (!inside) this.scheduleClose();
  }

  close(): void {
    clearTimeout(this.timer);
    this.open = false;
    this.inside = false;
  }

  private scheduleClose(): void {
    this.timer = setTimeout(async () => {
      const keep = await this.held().catch(() => false);
      if (this.inside || !this.open) return;
      if (keep) this.scheduleClose();
      else this.close();
    }, CLOSE_DELAY_MS);
  }
}
