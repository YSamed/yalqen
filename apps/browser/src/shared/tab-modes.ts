export type TabMode = 'normal' | 'private' | 'developer';

export const TAB_MODES: readonly TabMode[] = ['normal', 'developer', 'private'];

export function isTabMode(value: unknown): value is TabMode {
  return (TAB_MODES as readonly unknown[]).includes(value);
}

export function modeOf(tab: { isPrivate: boolean; developer?: boolean }): TabMode {
  if (tab.developer) return 'developer';
  return tab.isPrivate ? 'private' : 'normal';
}

export function modeFlags(mode: TabMode): { isPrivate: boolean; developer: boolean } {
  return { isPrivate: mode !== 'normal', developer: mode === 'developer' };
}

/** The agent may use the tabs of a developer window, but not a private tab that was opened in one. */
export function agentMayUse(tab: { isPrivate: boolean; developer?: boolean }, developerWindow: boolean): boolean {
  return !tab.isPrivate || (developerWindow && tab.developer === true);
}
