import type { AgentProject } from '../agent-bridge/agent-project.js';
import {
  VisualComparisonManager,
  VisualComparisonError,
  type VisualComparisonTab,
} from '../agent-bridge/visual-comparison.js';
import { captureVisualPage } from '../agent-bridge/visual-capture.js';
import {
  ResponsiveScanManager,
  ResponsiveScanError,
  createResponsiveScanSession,
} from '../agent-bridge/responsive-scan.js';
import { acquirePageWork, pageWorkBusy } from '../tabs/page-work.js';
import type { YalqenWindow } from './window.js';

type CheckWindow = Pick<YalqenWindow, 'tabs' | 'isPrivate' | 'isDeveloper' | 'pageBounds' | 'agentProject'>;

function visualComparisonTab(owner: CheckWindow, tabId: string): VisualComparisonTab | null {
  if (owner.isPrivate && !owner.isDeveloper) return null;
  const tab = owner.tabs.snapshotFor(tabId);
  if (!tab) return null;
  return {
    tabId,
    url: tab.url,
    title: tab.title,
    isPrivate: tab.isPrivate && !tab.developer && !owner.isDeveloper,
    observed: tab.agentObserved,
  };
}

export function createVisualComparison(owner: CheckWindow, project: AgentProject): VisualComparisonManager {
  return new VisualComparisonManager(
    async (tabId) => {
      const directory = project.directory;
      const tab = visualComparisonTab(owner, tabId);
      const contents = owner.tabs.activeContents();
      if (!tab || owner.tabs.activeTabId !== tabId || !contents || contents.isDestroyed())
        throw new VisualComparisonError('unavailable');
      if (contents.isLoadingMainFrame()) throw new VisualComparisonError('busy');
      if (pageWorkBusy(contents)) throw new VisualComparisonError('busy');
      const capture = await captureVisualPage(contents);
      if (owner.tabs.activeTabId !== tabId || owner.agentProject !== project || project.directory !== directory)
        throw new VisualComparisonError('stale');
      if (contents.isDestroyed() || contents.isLoadingMainFrame()) throw new VisualComparisonError('navigation');
      return { ...tab, ...capture };
    },
    (tabId) => visualComparisonTab(owner, tabId),
  );
}

export function createResponsiveScan(owner: CheckWindow, project: AgentProject): ResponsiveScanManager {
  return new ResponsiveScanManager({
    readTab: (tabId) => visualComparisonTab(owner, tabId),
    createSession: async (tabId, checkTab) => {
      const found = owner.tabs.observedTab(tabId);
      if (!found || owner.tabs.activeTabId !== tabId) throw new ResponsiveScanError('unavailable');
      const { contents, tab } = found;
      const release = acquirePageWork(contents);
      if (!release) throw new ResponsiveScanError('busy');
      const directory = project.directory;
      const emulation = tab.emulation;
      const zoom = contents.getZoomFactor();
      const url = contents.getURL();
      const area = { ...owner.pageBounds };
      let navigated = false;
      const onNavigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
        if (event.isMainFrame) navigated = true;
      };
      contents.on('did-start-navigation', onNavigation);
      const guard = (): void => {
        checkTab();
        if (contents.isDestroyed() || navigated || contents.isLoadingMainFrame())
          throw new ResponsiveScanError('navigation');
        if (
          owner.tabs.activeTabId !== tabId ||
          owner.tabs.activeContents() !== contents ||
          owner.agentProject !== project ||
          project.directory !== directory
        )
          throw new ResponsiveScanError('stale');
        if (
          tab.emulation !== emulation ||
          contents.getZoomFactor() !== zoom ||
          owner.pageBounds.width !== area.width ||
          owner.pageBounds.height !== area.height
        )
          throw new ResponsiveScanError('viewport');
        if (['starting', 'thinking', 'approval'].includes(project.chat.state().status))
          throw new ResponsiveScanError('busy');
      };
      const cleanup = (): void => {
        contents.off('did-start-navigation', onNavigation);
        release();
      };
      try {
        const session = await createResponsiveScanSession(contents, {
          guard,
          restoreMetrics: () => owner.tabs.restoreViewport(tabId, contents),
          canRestoreScroll: () =>
            !contents.isDestroyed() &&
            !navigated &&
            !contents.isLoadingMainFrame() &&
            owner.tabs.observedTab(tabId)?.contents === contents &&
            contents.getURL() === url,
        });
        return {
          scan: (viewport, signal) => session.scan(viewport, signal),
          restore: async () => {
            try {
              await session.restore();
            } finally {
              cleanup();
            }
          },
        };
      } catch (error) {
        cleanup();
        throw error;
      }
    },
  });
}

export class WindowChecks {
  readonly visualComparisons = new Map<string, VisualComparisonManager>();
  readonly responsiveScans = new Map<string, ResponsiveScanManager>();

  constructor(private readonly owner: CheckWindow) {}

  dispose(): void {
    for (const comparison of this.visualComparisons.values()) comparison.clear();
    this.visualComparisons.clear();
    for (const scan of this.responsiveScans.values()) void scan.clear();
    this.responsiveScans.clear();
  }

  private visualComparison(): VisualComparisonManager {
    const project = this.owner.agentProject;
    const projectId = project.id;
    let comparison = this.visualComparisons.get(projectId);
    if (!comparison) {
      comparison = createVisualComparison(this.owner, project);
      this.visualComparisons.set(projectId, comparison);
    }
    return comparison;
  }

  getVisualComparison(): ReturnType<VisualComparisonManager['preview']> {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return null;
    return this.visualComparisons.get(this.owner.agentProject.id)?.preview() ?? null;
  }

  captureVisualComparison(stage: unknown, tabId: unknown): ReturnType<VisualComparisonManager['capture']> {
    if ((stage !== 'before' && stage !== 'after') || typeof tabId !== 'string')
      return Promise.reject(new VisualComparisonError('unavailable'));
    return this.visualComparison().capture(stage, tabId);
  }

  clearVisualComparison(): void {
    this.visualComparisons.get(this.owner.agentProject.id)?.clear();
  }

  getVisualComparisonReview(): ReturnType<VisualComparisonManager['review']> {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return null;
    return this.visualComparisons.get(this.owner.agentProject.id)?.review() ?? null;
  }

  private responsiveScan(): ResponsiveScanManager {
    const project = this.owner.agentProject;
    let scan = this.responsiveScans.get(project.id);
    if (!scan) {
      scan = createResponsiveScan(this.owner, project);
      this.responsiveScans.set(project.id, scan);
    }
    return scan;
  }

  getResponsiveScan(): ReturnType<ResponsiveScanManager['preview']> {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return null;
    return this.responsiveScans.get(this.owner.agentProject.id)?.preview() ?? null;
  }

  runResponsiveScan(tabId: unknown): ReturnType<ResponsiveScanManager['run']> {
    if (typeof tabId !== 'string' || (this.owner.isPrivate && !this.owner.isDeveloper))
      return Promise.reject(new ResponsiveScanError('unavailable'));
    if ([...this.responsiveScans.values()].some((scan) => scan.running))
      return Promise.reject(new ResponsiveScanError('busy'));
    return this.responsiveScan().run(tabId);
  }

  async cancelResponsiveScan(): Promise<void> {
    await Promise.all([...this.responsiveScans.values()].filter((scan) => scan.running).map((scan) => scan.cancel()));
  }

  async clearResponsiveScan(): Promise<void> {
    await this.responsiveScans.get(this.owner.agentProject.id)?.clear();
  }

  getResponsiveScanReview(): ReturnType<ResponsiveScanManager['review']> {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return null;
    return this.responsiveScans.get(this.owner.agentProject.id)?.review() ?? null;
  }
}
