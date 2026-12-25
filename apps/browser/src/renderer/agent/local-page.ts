import { isDevelopmentUrl } from '../../shared/hosts';
import { agentMayUse } from '../../shared/tab-modes';
import type { TabSnapshot } from '../../shared/types';

/** Whether the page checks may run here: a loaded local site that the agent can already see. */
export function isLocalPage(tab: TabSnapshot | null, developer: boolean): boolean {
  if (!tab?.agentObserved || !agentMayUse(tab, developer) || tab.loading) return false;
  return /^https?:/.test(tab.url) && isDevelopmentUrl(tab.url);
}
