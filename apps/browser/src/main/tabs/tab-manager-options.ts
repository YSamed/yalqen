import type { BaseWindow, ContextMenuParams, Session, WebContents } from 'electron';
import type { ProxySource } from '../pages/error-page.js';
import type {
  CommandPage,
  FindResult,
  PageLanguage,
  SearchEngineId,
  RequestRule,
  SitePromptBadge,
  TabId,
} from '../../shared/types.js';
import type { RepoPromptAction } from '../app/repo-prompt.js';
import type { ThreatGuard } from '../privacy/threat-guard.js';
import type { ArchiveOfferAction, DefaultBrowserCardAction } from '../pages/internal-navigation.js';
import type { ReaderStore } from '../pages/reader-store.js';
import type { PersistChange, SavedTab, SavedWindow } from './persistence.js';
import type { Tab } from './tab.js';

// Asked when a page gives no answer to the close check; true discards the page.
export type UnresponsivePage = (title: string) => Promise<boolean>;

export interface TabManagerOptions {
  newTabOverride?: () => string | null;
  window: BaseWindow;
  pagePreload: string;
  pageTheme: string;
  newTabMarkColor?: (space: string) => string;
  closed: SavedTab[];
  onClosedChanged?: () => void;
  onCleaning?: (ids: TabId[]) => void;
  openSettings: (pane?: string) => void;
  privateWindow: boolean;
  session: Session;
  privateSession: Session;
  developerSession?: Session;
  developerWindow?: boolean;
  tabModes?: () => boolean;
  autoDeveloperMode?: () => boolean;
  onPrivateEnded: () => void;
  onAppLink?: (contents: WebContents, url: string, isPrivate: boolean) => void;
  onPagePress?: () => void;
  mayFocusPage?: () => boolean;
  onDeveloperEnded?: () => void;
  freezeBackground: () => boolean;
  reducedMotion?: () => boolean;
  keepAwake?: (url: string) => boolean;
  openLinksInBackground?: () => boolean;
  pinnedTabsStayHome?: () => boolean;
  pinnedTilesOnly?: () => boolean;
  linkPeek?: () => boolean;
  isFavorite?: (url: string) => boolean;
  pictureInPicture?: () => boolean;
  onChange: (persist: PersistChange) => void;
  sharedActivity?: (link: string) => number | null;
  spaceIds?: () => string[];
  spaceSeed?: (id: string) => SavedWindow | null;
  spaceSession?: (space: string) => Session | null;
  onPageSwipe: (distance: number) => void;
  onNewTabSearch: (query: string, engine?: SearchEngineId) => void;
  onRepoPrompt: (action: RepoPromptAction) => void;
  onDefaultBrowserCard: (action: DefaultBrowserCardAction) => Promise<void>;
  onArchiveOffer: (action: ArchiveOfferAction) => void;
  onHtmlFullScreenChange: () => void;
  // space: the tab's space, whose profile keeps the history and bookmarks.
  onVisit: (url: string, title: string, space: string) => string | null;
  onVisitTitle: (id: string | null, title: string, space: string) => void;
  onVisitFavicon: (id: string | null, faviconUrl: string, space: string) => void;
  onHistoryDelete: (id: string, space: string) => void;
  onHistoryClear: (space: string) => void;
  onFindResult: (result: FindResult) => void;
  zoomFor: (url: string, isPrivate: boolean) => number;
  defaultZoom: () => number;
  hasOwnZoom: (url: string, isPrivate: boolean) => boolean;
  onZoom: (url: string, factor: number, isPrivate: boolean) => void;
  readerStore?: (isPrivate: boolean) => ReaderStore;
  hasCertificateException: (url: string) => boolean;
  certificateToken: (url: string) => string | null;
  onCertificateProceed: (token: string, url: string) => boolean;
  popupsAllowed: (url: string, isPrivate: boolean, browsing: Session) => boolean;
  onPageCommand: (page: CommandPage, command: string, params: URLSearchParams, contents: WebContents) => void;
  isBookmarked: (url: string, space: string) => boolean;
  // Whether new page views ask for the dark theme synchronously before their first paint.
  darkStart?: () => boolean;
  siteDark?: (url: string) => boolean;
  sitePrompt?: (contents: WebContents | null) => SitePromptBadge | null;
  upgradeHttp: (url: string) => string | null;
  httpsOnlyWarning: (https: string, http: string) => string;
  /** Whose proxy is in use, so a proxy error page can say which one failed. */
  proxySource?: () => ProxySource;
  onProceedHttp: (token: string, currentUrl: string) => string | null;
  confirmHttpRedirect: (url: string, contents: WebContents) => Promise<boolean>;
  onContextMenu: (contents: WebContents, params: ContextMenuParams) => void;
  onPeek: (url: string, isPrivate: boolean, developer: boolean) => void;
  requestRules: () => readonly RequestRule[];
  translation: () => { enabled: boolean; language: PageLanguage };
  agentScope: (tab: { url: string; isPrivate: boolean }) => boolean;
  agentTracing: () => boolean;
  confirmUnload: (tab: Tab) => boolean;
  confirmUnresponsive?: UnresponsivePage;
  threatGuard?: ThreatGuard;
  webAppScope?: string;
  onAppExternal?(url: string): void;
}
