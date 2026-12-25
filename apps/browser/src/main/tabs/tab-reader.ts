import type { WebContents } from 'electron';
import { openReaderEarly, toggleReader, type ReaderHost } from '../pages/reader.js';
import type { TabFreezer } from './tab-freezer.js';
import type { Listen, TabListenerContext } from './tab-listeners.js';
import type { TabManagerOptions } from './tab-manager-options.js';
import type { Tab } from './tab.js';

export function readerHost(
  options: Pick<TabManagerOptions, 'readerStore'>,
  freezer: Pick<TabFreezer, 'maybeFreeze'>,
  tab: Tab,
): ReaderHost {
  return {
    store: options.readerStore?.(tab.isPrivate),
    speaking: (on) => {
      if (tab.readingAloud === on) return;
      tab.readingAloud = on;
      if (!on) freezer.maybeFreeze(tab);
    },
  };
}

/** Opens articles in the reader on the sites where the person asked for it. */
export function listenForArticles(
  c: Pick<TabListenerContext, 'options' | 'freezer'>,
  tab: Tab,
  contents: WebContents,
  listen: Listen,
): void {
  const host = () => readerHost(c.options, c.freezer, tab);
  const wanted = () => c.options.readerStore?.(tab.isPrivate).opens(contents.getURL()) ?? false;
  listen('dom-ready', () => {
    if (wanted()) openReaderEarly(contents, host());
  });
  // Some sites add the article with a script, so look once more when the page is complete.
  let complete = false;
  listen('did-navigate', () => (complete = false));
  listen('did-stop-loading', () => {
    if (complete) return;
    complete = true;
    if (wanted()) void toggleReader(contents, undefined, host(), true);
  });
}
