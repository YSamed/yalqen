import type { OnBeforeRequestListenerDetails, WebContents } from 'electron';

export interface BlockedHost {
  host: string;
  count: number;
}

/** Counts what the ad blocker stopped on the page a tab shows. Kept in memory only and gone with the page. */
export class BlockedRequests {
  private readonly pages = new WeakMap<WebContents, Map<string, number>>();

  add({ url, webContents }: Pick<OnBeforeRequestListenerDetails, 'url' | 'webContents'>): void {
    // Requests of service workers belong to no tab.
    if (!webContents || webContents.isDestroyed()) return;
    const { hostname } = new URL(url);
    const hosts = this.pages.get(webContents) ?? this.watch(webContents);
    hosts.set(hostname, (hosts.get(hostname) ?? 0) + 1);
  }

  /** Most blocked host first. */
  on(webContents: WebContents): BlockedHost[] {
    return [...(this.pages.get(webContents) ?? [])]
      .map(([host, count]) => ({ host, count }))
      .sort((a, b) => b.count - a.count);
  }

  private watch(webContents: WebContents): Map<string, number> {
    const hosts = new Map<string, number>();
    this.pages.set(webContents, hosts);
    // The start of a navigation always comes before the requests of the new page; its commit may come after some.
    // shortcut: a link that turns into a download clears the count too, restore it if people notice.
    webContents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) hosts.clear();
    });
    return hosts;
  }
}
