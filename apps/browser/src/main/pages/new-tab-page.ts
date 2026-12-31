import { t } from '../../shared/i18n.js';
import { NEW_TAB_URL, type AddressSuggestion } from '../../shared/types.js';
import { inlineCompletion } from '../../shared/inline-completion.js';
import { FORGET_ICON, escapeHtml, fillSlot } from './html.js';
import { htmlResponse, notFound, scriptResponse } from './responses.js';

const NEW_TAB_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https: data:; script-src 'self'; connect-src 'self'";
const REPO_PROMPT_MARKER = '__YALQEN_REPO_PROMPT_SLOT__';
const ENGINE_MARKER = '__YALQEN_ENGINE_SLOT__';
const NEW_YEAR_MARKER = '__YALQEN_NEW_YEAR_SLOT__';
const NEW_YEAR_DAYS = 7;
const BAR_MARKER = '__YALQEN_BAR_SLOT__';
const BAR_CLOSE_ICON = FORGET_ICON.replace('width="14" height="14"', 'width="15" height="15"');
const SMALL_FORGET_ICON = FORGET_ICON.replace('width="14" height="14"', 'width="11" height="11"');

export interface NewTabAssets {
  template: string;
  script: string;
  mark: Buffer<ArrayBuffer>;
}

export interface NewTabSources {
  now?: () => Date;
  showDefaultBrowserPrompt?: () => boolean;
  /** How many unused tabs to offer to archive; 0 hides the offer. */
  archiveOfferCount?: () => number;
  showRepoPrompt: () => boolean;
  engine?: () => string;
  suggestions: (query: string) => AddressSuggestion[] | Promise<AddressSuggestion[]>;
}

function renderBar(text: string, path: string, action: string, label: string): string {
  return `<aside class="bar" aria-labelledby="bar-title">
    <img class="bar-mark" src="${NEW_TAB_URL}mark.png" alt="" width="16" height="16" />
    <span id="bar-title" class="bar-text">${text}</span>
    <a class="bar-btn" href="${NEW_TAB_URL}${path}?action=${action}">${label}</a>
    <a class="bar-close" href="${NEW_TAB_URL}${path}?action=close" aria-label="${t('internalPages.close')}">${BAR_CLOSE_ICON}</a>
  </aside>`;
}

function promptBar({ showDefaultBrowserPrompt, archiveOfferCount }: NewTabSources): string {
  if (showDefaultBrowserPrompt?.())
    return renderBar(t('internalPages.defaultBrowserTitle'), 'default-browser', 'make', t('settings.makeDefault'));
  const count = archiveOfferCount?.() ?? 0;
  return count > 0
    ? renderBar(t('internalPages.archiveOffer', { count }), 'auto-archive', 'enable', t('internalPages.archiveEnable'))
    : '';
}

/** The mark of the page stands between the two parts as the zero of the year. */
function renderNewYear(now: Date): string {
  if (now.getMonth() !== 0 || now.getDate() > NEW_YEAR_DAYS) return '';
  const year = String(now.getFullYear());
  return `<span class="year first" role="img" aria-label="${year}">${year.slice(0, 1)}</span>
    <span class="year" aria-hidden="true">${year.slice(2)}</span>
    <p class="greeting">${t('newTab.newYear')}</p>`;
}

function renderRepoPrompt(): string {
  return `<aside class="repo-prompt" aria-labelledby="repo-prompt-title">
    <a class="icon-btn sm tone-muted repo-prompt-close" href="${NEW_TAB_URL}repo?action=close" aria-label="${t('internalPages.close')}">${SMALL_FORGET_ICON}</a>
    <strong id="repo-prompt-title">${t('internalPages.repoTitle')}</strong>
    <p>${t('internalPages.repoText')}</p>
    <div class="repo-prompt-actions">
      <a class="btn primary" href="${NEW_TAB_URL}repo?action=star">${t('internalPages.repoStar')}</a>
      <a class="btn ghost" href="${NEW_TAB_URL}repo?action=later">${t('internalPages.repoLater')}</a>
    </div>
  </aside>`;
}

export async function serveNewTab(url: URL, assets: NewTabAssets, sources: NewTabSources): Promise<Response> {
  switch (url.pathname) {
    case '/suggestions.js':
      return scriptResponse(assets.script);
    case '/mark.png':
      return new Response(assets.mark, {
        headers: { 'content-type': 'image/png', 'cache-control': 'max-age=86400' },
      });
    case '/suggestions': {
      const query = url.searchParams.get('q') ?? '';
      const suggestions = await sources.suggestions(query);
      return Response.json(
        { suggestions, inline: inlineCompletion(query, suggestions) },
        { headers: { 'cache-control': 'no-store' } },
      );
    }
    case '/': {
      const bar = promptBar(sources);
      const slots: [string, string][] = [
        [ENGINE_MARKER, escapeHtml(sources.engine?.() ?? '')],
        [NEW_YEAR_MARKER, renderNewYear(sources.now?.() ?? new Date())],
        [BAR_MARKER, bar],
        [REPO_PROMPT_MARKER, !bar && sources.showRepoPrompt() ? renderRepoPrompt() : ''],
      ];
      const body = slots.reduce((page, [marker, content]) => fillSlot(page, marker, content), assets.template);
      return htmlResponse(body, NEW_TAB_CSP, false);
    }
    default:
      return notFound();
  }
}
