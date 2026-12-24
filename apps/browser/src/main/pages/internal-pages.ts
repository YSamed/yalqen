import fs from 'node:fs';
import path from 'node:path';
import { protocol, type Session } from 'electron';
import { getLocale, t, type MessageKey } from '../../shared/i18n.js';
import { INTERNAL_SCHEME } from '../../shared/types.js';
import { LOCAL_SCHEME } from './local-page-store.js';
import { serveArchive } from './archive-page.js';
import type { SavedTab } from '../tabs/persistence.js';
import { serveBookmarks } from './bookmarks-page.js';
import { serveDownloads, type DownloadsPageSource } from './downloads-page.js';
import { serveHistory, type HistorySource, type PhoneTabs } from './history-page.js';
import { escapeHtml, fillSlot } from './html.js';
import { serveNewTab, type NewTabAssets, type NewTabSources } from './new-tab-page.js';
import { htmlResponse, notFound, scriptResponse, type PageAssets } from './responses.js';
import type { Bookmark, BookmarkFolder } from '../library/bookmarks.js';

const SETTINGS_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https: data:; frame-ancestors 'none'";
const STYLES_MARKER = '__YALQEN_STYLES_SLOT__';
const ASSET_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

export function registerInternalScheme(): void {
  protocol.registerSchemesAsPrivileged([
    // codeCache lets V8 keep the interface's compiled scripts between launches, as it does for web pages.
    { scheme: INTERNAL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
    {
      scheme: LOCAL_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
  ]);
}

interface InternalPageFiles {
  newTab: string;
  newTabScript: string;
  history: string;
  downloads: string;
  bookmarks: string;
  readingList?: string;
  workspaces?: string;
  boosts?: string;
  easels?: string;
  settings: string;
}

interface InternalPageSources extends NewTabSources {
  history: HistorySource;
  phone: () => PhoneTabs;
  archived?: () => readonly SavedTab[];
  downloads: DownloadsPageSource;
  bookmarks: (query: string) => { folders: BookmarkFolder[]; bookmarks: Bookmark[] };
}

interface InternalPages {
  newTab: NewTabAssets;
  history: string;
  archive: string;
  downloads: PageAssets;
  bookmarks: PageAssets;
  readingList?: PageAssets;
  workspaces?: PageAssets;
  boosts?: PageAssets;
  easels?: PageAssets;
  settings: { template: string; asset: (name: string) => Buffer<ArrayBuffer> | null };
}

function localizePage(page: string): string {
  return page
    .replace('<html lang="en">', `<html lang="${getLocale()}">`)
    .replace(/\{\{([\w.]+)\}\}/g, (_match, key: string) => escapeHtml(t(key as MessageKey)));
}

export function loadInternalPages(files: InternalPageFiles): InternalPages {
  const publicDir = path.dirname(files.newTab);
  const sharedCss = ['tokens.css', 'controls.css']
    .map((name) => fs.readFileSync(path.join(publicDir, name), 'utf8'))
    .join('\n');
  const fillPage = (page: string) => localizePage(fillSlot(page, STYLES_MARKER, sharedCss));
  const historyPage = fs.readFileSync(files.history, 'utf8');
  // Each page keeps its script next to it, under the same name.
  const readPage = (file: string): PageAssets => ({
    template: fillPage(fs.readFileSync(file, 'utf8')),
    script: fs.readFileSync(file.replace(/\.html$/, '.js'), 'utf8'),
  });
  const settingsAssets = path.join(path.dirname(files.settings), 'assets');
  const assetCache = new Map<string, Buffer<ArrayBuffer>>();
  return {
    newTab: {
      template: fillPage(fs.readFileSync(files.newTab, 'utf8')),
      script: fs.readFileSync(files.newTabScript, 'utf8'),
      mark: fs.readFileSync(path.join(publicDir, 'newtab-mark.png')),
    },
    history: fillPage(historyPage),
    // The tab archive is the history page with its own title and rows.
    archive: fillPage(historyPage.replaceAll('{{historyPage.title}}', '{{archivePage.title}}')),
    downloads: readPage(files.downloads),
    bookmarks: readPage(files.bookmarks),
    readingList: files.readingList ? readPage(files.readingList) : undefined,
    workspaces: files.workspaces ? readPage(files.workspaces) : undefined,
    boosts: files.boosts ? readPage(files.boosts) : undefined,
    easels: files.easels ? readPage(files.easels) : undefined,
    settings: {
      template: localizePage(fs.readFileSync(files.settings, 'utf8')),
      asset: (name) => {
        const cached = assetCache.get(name);
        if (cached) return cached;
        try {
          const content = fs.readFileSync(path.join(settingsAssets, name));
          assetCache.set(name, content);
          return content;
        } catch {
          return null;
        }
      },
    },
  };
}

function serveSettings(pathname: string, settings: InternalPages['settings']): Response {
  if (!pathname.startsWith('/assets/')) return htmlResponse(settings.template, SETTINGS_CSP);
  const name = pathname.slice('/assets/'.length);
  const type = ASSET_TYPES[path.extname(name)];
  if (!type || name !== path.basename(name)) return notFound();
  const content = settings.asset(name);
  return content ? new Response(content, { headers: { 'content-type': type } }) : notFound();
}

const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'";

function servePage(url: URL, name: string, page: PageAssets | undefined, csp = PAGE_CSP) {
  if (!page) return notFound();
  if (url.pathname === `/${name}.js`) return scriptResponse(page.script);
  return url.pathname === '/' ? htmlResponse(page.template, csp) : notFound();
}

export function serveInternalPages(session: Session, pages: InternalPages, sources: InternalPageSources): void {
  session.protocol.handle(INTERNAL_SCHEME, (request) => {
    const url = new URL(request.url);
    switch (url.host) {
      case 'settings':
        return serveSettings(url.pathname, pages.settings);
      case 'newtab':
        return serveNewTab(url, pages.newTab, sources);
      case 'downloads':
        return serveDownloads(url, pages.downloads, sources.downloads, request.signal);
      case 'history':
        return serveHistory(url, pages.history, sources.history, sources.phone());
      case 'archive':
        return serveArchive(url, pages.archive, sources.archived?.() ?? []);
      case 'bookmarks':
        return serveBookmarks(url, pages.bookmarks, sources.bookmarks);
      case 'reading-list':
        return servePage(url, 'reading-list', pages.readingList);
      case 'workspaces':
        return servePage(url, 'workspaces', pages.workspaces);
      case 'boosts':
        return servePage(url, 'boosts', pages.boosts);
      case 'easels':
        return servePage(url, 'easels', pages.easels, `${PAGE_CSP}; img-src data:`);
      default:
        return notFound();
    }
  });
}
