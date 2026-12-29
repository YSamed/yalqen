import fs from 'node:fs/promises';
import path from 'node:path';
import { ElectronBlocker, fetchLists } from '@ghostery/adblocker-electron';
import { parse } from 'tldts';
import type { BrowserFetch } from '../app/browser-fetch.js';
import { runInWorker } from '../app/worker-job.js';
import { parseFilterLists } from './adblock-filters.js';

// The daily source of Ghostery's own extension. The copies in its GitHub repository can wait months for a review.
const GHOSTERY_CDN = 'https://cdn.ghostery.com/adblocker/resources';
const GHOSTERY_RESOURCES = [
  'ublock-resources-json',
  'easylist',
  'ublock-badware',
  'ublock-filters-2020',
  'ublock-filters-2021',
  'ublock-filters-2022',
  'ublock-filters-2023',
  'ublock-filters-2024',
  'ublock-filters-2025',
  'ublock-filters-2026',
  'ublock-filters',
  'ublock-quick-fixes',
  'ublock-abuse',
  'ublock-unbreak',
];
const TURKISH_LIST = 'https://filters.adtidy.org/extension/ublock/filters/13.txt';
const LISTS_SIGNATURE = [GHOSTERY_CDN, ...GHOSTERY_RESOURCES, TURKISH_LIST].join('\n');
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Ghostery injects scriptlets after an async IPC round trip, so page scripts run first and rules written for
// uBlock's document-start timing (YouTube's) only half apply. pageScriptlets hands them to a sync preload instead.
// On YouTube the player-request rewrites (json-edit-xhr/fetch-request, edit-inbound-object and the serverContract swap
// that switches them on) stall or rewind the video once they really run, so they stay out there. Matched by scriptlet
// family, not by the exact rule, because the lists change these rules every few days.
const PLAYER_REQUEST_REWRITE = /jsonEdit(?:Xhr|Fetch)Request|editInboundObject|serverContract|lactmilli/i;
const YOUTUBE_DOMAINS = new Set(['youtube.com', 'youtube-nocookie.com']);

class ScopedScriptletBlocker extends ElectronBlocker {
  override getCosmeticsFilters(...args: Parameters<ElectronBlocker['getCosmeticsFilters']>) {
    return { ...super.getCosmeticsFilters(...args), scripts: [] };
  }

  scriptletsFor(url: string): string {
    const { hostname, domain } = parse(url);
    const { active, scripts } = super.getCosmeticsFilters({
      url,
      hostname: hostname ?? '',
      domain: domain ?? '',
      getBaseRules: false,
      getInjectionRules: true,
      getExtendedRules: false,
      getRulesFromHostname: true,
      getRulesFromDOM: false,
    });
    if (!active) return '';
    const youtube = YOUTUBE_DOMAINS.has(domain ?? '');
    return scripts
      .filter((script) => !youtube || !PLAYER_REQUEST_REWRITE.test(script))
      .map((script) => `(function () {\ntry {\n${script}\n} catch {}\n})();`)
      .join('\n');
  }
}

export function pageScriptlets(blocker: ElectronBlocker, url: string): string {
  return blocker instanceof ScopedScriptletBlocker ? blocker.scriptletsFor(url) : '';
}

export async function loadEngine(
  cacheFile: string,
  fetcher: BrowserFetch,
): Promise<{ blocker: ElectronBlocker; stale: boolean }> {
  try {
    const { mtimeMs } = await fs.stat(cacheFile);
    const blocker = ScopedScriptletBlocker.deserialize(await fs.readFile(cacheFile));
    const listsChanged = (await fs.readFile(listsFile(cacheFile), 'utf8').catch(() => '')) !== LISTS_SIGNATURE;
    return { blocker, stale: listsChanged || Date.now() - mtimeMs > CACHE_MAX_AGE_MS };
  } catch {
    return { blocker: await fetchEngine(cacheFile, fetcher), stale: false };
  }
}

export async function fetchEngine(cacheFile: string, fetcher: BrowserFetch): Promise<ElectronBlocker> {
  const text = await downloadLists(fetcher);
  // Parsing the lists takes a quarter of a second or more; keep it off the main thread.
  const bytes = await runInWorker(path.join(__dirname, 'adblock-engine-worker.js'), text, () => parseFilterLists(text));
  const blocker = ScopedScriptletBlocker.deserialize(bytes);
  const temp = `${cacheFile}.tmp`;
  await fs.mkdir(path.dirname(cacheFile), { recursive: true });
  await fs.writeFile(temp, bytes);
  await fs.rename(temp, cacheFile);
  await fs.writeFile(listsFile(cacheFile), LISTS_SIGNATURE);
  return blocker;
}

async function downloadLists(fetcher: BrowserFetch): Promise<{ lists: string; resources: string }> {
  // An error page must not end up in the cache as a filter list.
  const download = async (url: string): Promise<Response> => {
    const response = await fetcher(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return response;
  };
  const metadata = await fetchLists(
    download,
    GHOSTERY_RESOURCES.map((name) => `${GHOSTERY_CDN}/${name}/metadata.json`),
  );
  const urls = metadata.map((text, index) => {
    const { revisions } = JSON.parse(text) as { revisions: string[] };
    return `${GHOSTERY_CDN}/${GHOSTERY_RESOURCES[index]}/${revisions.at(-1)}/list.txt`;
  });
  const [resources, ...lists] = await fetchLists(download, [...urls, TURKISH_LIST]);
  return { lists: lists.join('\n'), resources };
}

function listsFile(cacheFile: string): string {
  return `${cacheFile}.lists`;
}
