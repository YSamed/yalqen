// Electron puts its preload in an isolated world of every page and lets one debugger session reach other
// webContents, Yalqen's own interface included, so an extension's commands are held to the page it attached.
const BLOCKED_DOMAINS = new Set([
  'Browser',
  'Debugger',
  'HeapProfiler',
  'Storage',
  'SystemInfo',
  'Target',
  'Tethering',
  'Tracing',
]);
const BLOCKED_METHODS = new Set(['Network.getAllCookies', 'Page.setDownloadBehavior', 'Runtime.queryObjects']);
const CONTEXT_PARAMS = ['contextId', 'executionContextId', 'uniqueContextId'];

export function debuggableUrl(url: string): boolean {
  return /^(https?|file|data|blob|about):/i.test(url);
}

export class DebuggerContexts {
  private readonly allowed = new Set<number | string>();

  observe(method: string, params: unknown): void {
    if (method === 'Runtime.executionContextsCleared') this.allowed.clear();
    if (method !== 'Runtime.executionContextCreated') return;
    const context = (params as { context?: { id?: unknown; uniqueId?: unknown; auxData?: { isDefault?: unknown } } })
      .context;
    if (context?.auxData?.isDefault !== true) return;
    if (typeof context.id === 'number') this.allowed.add(context.id);
    if (typeof context.uniqueId === 'string') this.allowed.add(context.uniqueId);
  }

  created(method: string, result: unknown): void {
    const id = (result as { executionContextId?: unknown } | undefined)?.executionContextId;
    if (method === 'Page.createIsolatedWorld' && typeof id === 'number') this.allowed.add(id);
  }

  refusal(method: string, params: Record<string, unknown>): string | null {
    if (BLOCKED_DOMAINS.has(method.split('.')[0]!) || BLOCKED_METHODS.has(method))
      return `${method} is not available to extensions.`;
    if ('executionContextName' in params) return 'Only the page and worlds the extension created can be used.';
    for (const name of CONTEXT_PARAMS) {
      const value = params[name];
      if (value !== undefined && !this.allowed.has(value as number | string))
        return 'Only the page and worlds the extension created can be used.';
    }
    if (method === 'Page.navigate' && (typeof params.url !== 'string' || !debuggableUrl(params.url)))
      return 'Cannot navigate the debugged tab to this url.';
    return null;
  }
}
