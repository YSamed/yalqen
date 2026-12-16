import { displayHost } from '../../shared/hosts.js';
import { getLocale, t, type MessageKey } from '../../shared/i18n.js';
import { HISTORY_URL } from '../../shared/types.js';
import type { HistoryEntry, HistoryStore } from '../library/history.js';
import type { LinkedTab } from '../library/phone-link.js';
import { FORGET_ICON, escapeHtml, fillSlot } from './html.js';
import { PAGE_CSP, htmlResponse, notFound } from './responses.js';
import { searchFieldMarkup } from './search-field-markup.js';

export const HISTORY_MARKER = '__YALQEN_HISTORY_SLOT__';
const PAGE_SIZE = 500;

export type HistorySource = Pick<HistoryStore, 'list' | 'count'>;

let dateFormats: { locale: string; day: Intl.DateTimeFormat; time: Intl.DateTimeFormat } | undefined;
function getDateFormats() {
  const locale = getLocale();
  if (dateFormats?.locale !== locale) {
    dateFormats = {
      locale,
      day: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }),
      time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    };
  }
  return dateFormats;
}

function messageAround(key: MessageKey, param: string): (value: string) => string {
  const [before, after = ''] = t(key, { [param]: '\u0000' }).split('\u0000');
  return (value) => `${before}${value}${after}`;
}

export type PhoneTabs = { name: string; tabs: readonly LinkedTab[] } | null;

function renderPhoneTabs(phone: PhoneTabs): string {
  if (!phone?.tabs.length) return '';
  const rows = phone.tabs.map((tab) => {
    const host = escapeHtml(displayHost(tab.url));
    return `<li><a class="visit" href="${escapeHtml(tab.url)}"><strong>${escapeHtml(tab.title) || host}</strong><span>${host}</span></a></li>`;
  });
  return `<ol><li class="day"><h2>${t('internalPages.openOnPhone', { name: escapeHtml(phone.name) })}</h2></li>${rows.join('')}</ol>`;
}

function renderPager(query: string, page: number, pages: number): string {
  const link = (to: number, label: string) =>
    `<a href="${escapeHtml(`${HISTORY_URL}?${new URLSearchParams({ ...(query && { q: query }), page: String(to) })}`)}">${label}</a>`;
  const links = [
    ...(page > 1 ? [link(page - 1, t('internalPages.newerVisits'))] : []),
    ...(page < pages ? [link(page + 1, t('internalPages.olderVisits'))] : []),
  ];
  return links.length ? `<nav class="pager">${links.join('')}</nav>` : '';
}

export function renderHistory(
  entries: HistoryEntry[],
  query: string,
  phone: PhoneTabs = null,
  { count = entries.length, page = 1 } = {},
): string {
  const search = query.trim().slice(0, 200);
  const form = searchFieldMarkup({
    action: HISTORY_URL,
    label: t('internalPages.searchHistory'),
    valueHtml: escapeHtml(search),
    autofocus: true,
  });
  const phoneTabs = search || page > 1 ? '' : renderPhoneTabs(phone);
  if (entries.length === 0) {
    const message = search ? t('internalPages.noMatchingPages') : t('internalPages.noHistory');
    return `${form}${phoneTabs}<p class="empty">${message}</p>`;
  }
  const formats = getDateFormats();
  const removeLabel = messageAround('internalPages.removeFromHistoryNamed', 'title');
  const removeTitle = t('internalPages.removeFromHistory');
  let previousDay = '';
  let dayStart = Infinity;
  let dayEnd = -Infinity;
  const rows = entries
    .map((entry) => {
      const visitedAt = new Date(entry.visitedAt);
      let heading = '';
      if (entry.visitedAt < dayStart || entry.visitedAt >= dayEnd) {
        const [year, month, date] = [visitedAt.getFullYear(), visitedAt.getMonth(), visitedAt.getDate()];
        dayStart = new Date(year, month, date).getTime();
        dayEnd = new Date(year, month, date + 1).getTime();
        const day = formats.day.format(visitedAt);
        if (day !== previousDay) heading = `<li class="day"><h2>${escapeHtml(day)}</h2></li>`;
        previousDay = day;
      }
      const time = formats.time.format(visitedAt);
      const host = displayHost(entry.url);
      const title = escapeHtml(entry.title || host);
      const remove = `${HISTORY_URL}delete?id=${encodeURIComponent(entry.id)}`;
      return `${heading}<li><time>${escapeHtml(time)}</time><a class="visit" href="${escapeHtml(entry.url)}"><strong>${title}</strong><span>${escapeHtml(host)}</span></a><a class="icon-btn tone-muted remove" href="${escapeHtml(remove)}" aria-label="${removeLabel(title)}" title="${removeTitle}">${FORGET_ICON}</a></li>`;
    })
    .join('');
  const clear = search
    ? ''
    : `<a class="clear" href="${HISTORY_URL}confirm-clear">${t('internalPages.clearAllHistory')}</a>`;
  return `${form}${phoneTabs}<div class="results"><div class="summary"><span>${t('internalPages.visitCount', { count })}</span>${clear}</div><ol>${rows}</ol>${renderPager(search, page, Math.ceil(count / PAGE_SIZE))}</div>`;
}

function renderConfirmClear(): string {
  return `<div class="confirm"><h2>${t('internalPages.confirmClearTitle')}</h2><p>${t('internalPages.confirmClearText')}</p><div class="confirm-actions"><a class="btn lg tonal" href="${HISTORY_URL}">${t('internalPages.cancel')}</a><a class="btn lg danger" href="${HISTORY_URL}clear">${t('internalPages.clearHistory')}</a></div></div>`;
}

export function serveHistory(url: URL, template: string, history: HistorySource, phone: PhoneTabs): Response {
  let content: string;
  if (url.pathname === '/') {
    const query = url.searchParams.get('q') ?? '';
    const count = history.count(query);
    const last = Math.max(1, Math.ceil(count / PAGE_SIZE));
    // A page can end up past the last one after its visits are deleted.
    const page = Math.min(last, Math.max(1, Math.trunc(Number(url.searchParams.get('page'))) || 1));
    const visits = history.list(query, PAGE_SIZE, (page - 1) * PAGE_SIZE);
    content = renderHistory(visits, query, phone, { count, page });
  } else if (url.pathname === '/confirm-clear') {
    content = renderConfirmClear();
  } else {
    return notFound();
  }
  return htmlResponse(fillSlot(template, HISTORY_MARKER, content), PAGE_CSP);
}
