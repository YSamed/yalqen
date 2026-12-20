import { getLocale, t } from '../../shared/i18n.js';
import type { TabId } from '../../shared/types.js';
import { canViewSource } from '../devtools/page-export.js';
import { HoverPreview, type PreviewChoice } from './hover-preview.js';
import { hostOf } from '../../shared/hosts.js';
import {
  previewView,
  validPreviewRequest,
  type PreviewContent,
  type TabAction,
  type TabCard,
} from '../../shared/previews.js';
import { readPreview, CALENDAR_OPEN_SCRIPT, type PreviewTab } from '../tabs/previews.js';
import type { AppContext } from './window-context.js';
import type { YalqenWindow } from './window.js';
import type { WindowPageTools } from './window-page-tools.js';

export class WindowPreviews {
  private previewShown: { tab: PreviewTab; content: PreviewContent | null } | null = null;

  readonly overlay: HoverPreview;

  constructor(
    private readonly owner: Pick<YalqenWindow, 'window' | 'tabs' | 'isPrivate' | 'isDeveloper' | 'openAgentPanel'>,
    private readonly app: Pick<AppContext, 'daily' | 'library' | 'toggleBookmark'>,
    private readonly tools: Pick<WindowPageTools, 'copyAddress'>,
  ) {
    this.overlay = new HoverPreview(this.owner.window, (choice) => this.openFromPreview(choice));
  }

  showPreview(value: unknown): void {
    const request = validPreviewRequest(value);
    if (!request || this.owner.isPrivate) return;
    const key = `${request.tabId ?? ''} ${request.url}`;
    if (this.overlay.isShowing(key)) {
      this.overlay.keep();
      return;
    }
    const tab = this.owner.tabs.previewTab(request.tabId, request.url);
    if (!tab) return;
    const read =
      this.owner.isDeveloper || (tab.id && this.owner.tabs.splitOf(tab.id))
        ? null
        : readPreview(tab, {
            session: (tab.id && this.owner.tabs.tabSession(tab.id)) || this.app.daily,
            readInTab: (contents, code) => this.owner.tabs.readForPreview(contents, code),
          });
    const card = tab.id ? this.tabCard(tab.id) : null;
    if (!read && !card) return;
    const ticket = this.overlay.begin();
    void (read ?? Promise.resolve(null)).then((content) => {
      if (!this.overlay.isCurrent(ticket)) return;
      this.previewShown = { tab, content };
      const view = content
        ? previewView(content, Date.now(), getLocale(), t)
        : { heading: null, items: [], message: null, footer: null };
      this.overlay.show(
        ticket,
        key,
        card ? { ...view, tab: card } : view,
        request.anchor,
        request.theme,
        request.align,
      );
    });
  }

  private tabCard(id: TabId): TabCard | null {
    const tab = this.owner.tabs.snapshotFor(id);
    if (!tab) return null;
    const bookmarked = this.app.library(this.owner.tabs.activeSpaceId).bookmarks.has(tab.url);
    const split = this.owner.tabs.splitOf(id);
    const actions: TabCard['actions'] = [
      { id: 'pin', label: t(tab.pinned ? 'window.unpinTab' : 'window.pinTab'), on: tab.pinned, enabled: true },
      {
        id: 'bookmark',
        label: t(bookmarked ? 'toolbar.removeBookmarkTitle' : 'toolbar.addBookmarkTitle'),
        on: bookmarked,
        enabled: true,
      },
      {
        id: 'split',
        label: t(split ? 'window.exitSplitView' : 'window.openInSplitView'),
        on: !!split,
        enabled: !!split || this.owner.tabs.canSplitWithActive(id),
      },
      { id: 'copy', label: t('devCommands.copyAddress'), on: false, enabled: canViewSource(tab.url) },
    ];
    const card: TabCard = { title: tab.title || tab.url, host: hostOf(tab.url) ?? tab.url, actions };
    if (!split) return card;
    if (this.owner.isDeveloper) actions.push({ id: 'chat', label: t('newTab.chat'), on: false, enabled: true });
    const members = split.flatMap((member) => {
      const snapshot = this.owner.tabs.snapshotFor(member);
      return snapshot ? [{ title: snapshot.title || snapshot.url, host: hostOf(snapshot.url) ?? snapshot.url }] : [];
    });
    return { ...card, members };
  }

  private runTabAction(id: TabId, action: TabAction): void {
    const tab = this.owner.tabs.snapshotFor(id);
    if (!tab) return;
    const split = this.owner.tabs.splitOf(id);
    if (action === 'pin' && split) {
      for (const member of [...split])
        if (this.owner.tabs.snapshotFor(member)?.pinned === tab.pinned) this.owner.tabs.togglePin(member);
    } else if (action === 'pin') this.owner.tabs.togglePin(id);
    else if (action === 'chat') this.owner.openAgentPanel();
    else if (action === 'bookmark') this.app.toggleBookmark(tab.url, tab.title, this.owner.tabs.activeSpaceId);
    else if (action === 'split') {
      if (this.owner.tabs.splitTabIds.includes(id)) this.owner.tabs.unsplit(id);
      else this.owner.tabs.splitWithActive(id);
    } else this.tools.copyAddress('url', tab);
  }

  private openFromPreview(choice: PreviewChoice): void {
    const shown = this.previewShown;
    this.previewShown = null;
    if (!shown) return;
    const { tab, content } = shown;
    if (typeof choice === 'string' && choice !== 'tab') {
      if (tab.id) this.runTabAction(tab.id, choice);
      return;
    }
    const open = (url: string) => {
      if (tab.id) {
        this.owner.tabs.activate(tab.id);
        if (url !== tab.url) this.owner.tabs.navigate(url);
      } else {
        this.owner.tabs.open(url, { isPrivate: false });
      }
    };
    if (content?.kind === 'mail' && typeof choice === 'number') {
      open(content.messages[choice]?.link ?? tab.url);
    } else if (content?.kind === 'calendar' && typeof choice === 'number' && tab.id && tab.contents) {
      const event = content.events[choice];
      this.owner.tabs.activate(tab.id);
      if (event) void this.owner.tabs.readForPreview(tab.contents, CALENDAR_OPEN_SCRIPT(event.id)).catch(() => {});
    } else {
      open(tab.url);
    }
  }
}
