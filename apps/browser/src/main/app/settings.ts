import path from 'node:path';
import {
  DEFAULT_SIDEBAR_FOOTER_ITEMS,
  DEFAULT_ZOOM_FACTORS,
  HISTORY_MONTHS,
  sanitizeSidebarFooterItems,
  type InterfaceLanguage,
  type PromptPermission,
  type SecureDnsSetting,
  type SettingsValues,
  type ThemeSource,
} from '../../shared/types.js';
import type { AgentActionPolicy } from '../../shared/agent.js';
import { sanitizeStartupUrls } from '../../shared/startup-pages.js';
import { sanitizeSpaceRules } from '../../shared/space-rules.js';
import { sanitizeSidebarWidgets } from '../../shared/sidebar-widgets.js';
import { DEFAULT_ACCENT, isAccentColor } from '../../shared/accent.js';
import { DEFAULT_COMPACT_ICON_SIZE, isCompactIconSize } from '../../shared/compact-size.js';
import { DEFAULT_FRAME_THEME, sanitizeFrameTheme } from '../../shared/frame-theme.js';
import { JsonFile, readSaved } from '../storage/json-file.js';
import { isAutoArchiveHours } from '../tabs/auto-archive.js';
import { DEFAULT_DISCARD_AFTER_MINUTES, isDiscardAfterMinutes } from '../tabs/memory-saver.js';
import { sanitizeAgentOrigins } from '../agent-bridge/tab-scope.js';
import { DEFAULT_SEARCH_ENGINE, SEARCH_ENGINES } from '../address-bar/search.js';
import { sanitizeProtectionExceptions } from '../privacy/site-protections.js';
import { sanitizeShortcuts } from '../../shared/shortcuts.js';
import { sanitizePrivacyOverrides } from '../../shared/privacy-services.js';
import { DEFAULT_PROXY, sanitizeProxy } from '../../shared/proxy.js';
import { objectOf } from '../../shared/untyped.js';

export interface Settings extends SettingsValues {
  version: 2;
}

const DEFAULTS: Settings = {
  version: 2,
  searchEngine: DEFAULT_SEARCH_ENGINE,
  customSearchTemplate: null,
  theme: 'dark',
  darkSites: false,
  frameTheme: DEFAULT_FRAME_THEME,
  startupBehavior: 'restore',
  startupUrls: [],
  spaceRules: [],
  panelCollapsed: false,
  panelOpensOnHover: true,
  addressInSidebar: false,
  sidebarHoverOpen: true,
  compactMode: false,
  compactIconSize: DEFAULT_COMPACT_ICON_SIZE,
  compactKeepToolbar: false,
  pinnedTabsStayHome: true,
  linkPeek: true,
  tabModes: false,
  autoDeveloperMode: true,
  bookmarksPanel: false,
  touchIdPasskeys: true,
  sidebarWidgets: ['media'],
  sidebarFooterItems: [...DEFAULT_SIDEBAR_FOOTER_ITEMS],
  discardAfterMinutes: DEFAULT_DISCARD_AFTER_MINUTES,
  autoArchiveHours: 0,
  autoArchiveOfferDismissed: false,
  historyMonths: HISTORY_MONTHS[0],
  adBlocking: true,
  threatProtection: true,
  adBlockExceptions: [],
  darkSitesAlways: [],
  darkSitesNever: [],
  keepAwakeSites: [],
  thirdPartyCookieExceptions: [],
  httpsOnly: false,
  stripTrackingOnCopy: true,
  blockThirdPartyCookies: false,
  savePasswords: true,
  autofillAddresses: true,
  autofillCards: true,
  privacyOverrides: {},
  clearOnExit: false,
  blockedPermissionRequests: [],
  secureDns: 'automatic',
  proxy: DEFAULT_PROXY,
  defaultZoom: 1,
  interfaceLanguage: 'system',
  pageTranslation: true,
  miniWindow: true,
  sameTabsEveryWindow: false,
  pictureInPicture: false,
  autoUpdate: true,
  autoUpdateExtensions: true,
  confirmQuit: true,
  askBeforeDownload: true,
  screenshotsInDownloads: false,
  downloadDirectory: null,
  syncFolder: null,
  displayName: '',
  accentColor: DEFAULT_ACCENT,
  dismissedUpdate: '',
  defaultBrowserPromptDismissed: false,
  agentBridge: false,
  agentOrigins: [],
  agentActions: 'ask',
  agentTracing: false,
  agentTerminal: false,
  agentFloating: false,
  recentTabCycling: true,
  pageSwipe: true,
  shortcuts: {},
};

type Toggle = { [Key in keyof Settings]: Settings[Key] extends boolean ? Key : never }[keyof Settings];

const TOGGLES = (Object.keys(DEFAULTS) as (keyof Settings)[]).filter(
  (key): key is Toggle => typeof DEFAULTS[key] === 'boolean',
);
const ENGINE_IDS = new Set<unknown>([...SEARCH_ENGINES.map((engine) => engine.id), 'custom']);
const THEMES = new Set<unknown>(['system', 'light', 'dark'] satisfies ThemeSource[]);
const SECURE_DNS = new Set<unknown>(['off', 'automatic', 'cloudflare', 'google', 'quad9'] satisfies SecureDnsSetting[]);
const STARTUP_BEHAVIORS = new Set<unknown>(['restore', 'new-tab', 'pages'] satisfies Settings['startupBehavior'][]);
const LANGUAGES = new Set<unknown>(['system', 'tr', 'en', 'zh', 'pt'] satisfies InterfaceLanguage[]);
const AGENT_ACTIONS = new Set<unknown>(['off', 'ask', 'allow'] satisfies AgentActionPolicy[]);
const ZOOM_FACTORS = new Set<unknown>(DEFAULT_ZOOM_FACTORS);
const KEPT_MONTHS = new Set<unknown>(HISTORY_MONTHS);

const PROMPT_PERMISSIONS: readonly PromptPermission[] = ['camera', 'microphone', 'geolocation', 'notifications', 'drm'];

function sanitizeBlockedPermissions(value: unknown[]): PromptPermission[] {
  return PROMPT_PERMISSIONS.filter((kind) => value.includes(kind));
}

const MAX_DISPLAY_NAME = 40;

function sanitizeDisplayName(value: string): string {
  const name = [...value.replace(/\s+/g, ' ').trim()].filter(
    (char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127,
  );
  return name.slice(0, MAX_DISPLAY_NAME).join('').trim();
}

export function sanitizeSettings(data: unknown, base: Settings = DEFAULTS): Settings {
  const input = objectOf(data);
  const toggles = Object.fromEntries(
    TOGGLES.map((key) => [key, typeof input[key] === 'boolean' ? input[key] : base[key]]),
  ) as Pick<Settings, Toggle>;
  const oneOf = <Key extends keyof Settings>(key: Key, known: ReadonlySet<unknown>): Settings[Key] =>
    known.has(input[key]) ? (input[key] as Settings[Key]) : base[key];
  const listOf = <Key extends keyof Settings>(key: Key, sanitize: (list: unknown[]) => Settings[Key]): Settings[Key] =>
    Array.isArray(input[key]) ? sanitize(input[key]) : base[key];
  const folder = (key: 'downloadDirectory' | 'syncFolder'): string | null => {
    const value = input[key];
    if (value === null) return null;
    return typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0') ? value : base[key];
  };
  const { customSearchTemplate, discardAfterMinutes, autoArchiveHours, displayName, accentColor, dismissedUpdate } =
    input;
  return {
    version: 2,
    ...toggles,
    // Older versions saved askDownloadLocation, and it keeps prompting for whoever had it on.
    askBeforeDownload: toggles.askBeforeDownload || input.askDownloadLocation === true,
    searchEngine: oneOf('searchEngine', ENGINE_IDS),
    customSearchTemplate:
      customSearchTemplate === null || typeof customSearchTemplate === 'string'
        ? customSearchTemplate?.trim() || null
        : base.customSearchTemplate,
    theme: oneOf('theme', THEMES),
    frameTheme: sanitizeFrameTheme(input.frameTheme, base.frameTheme),
    startupBehavior: oneOf('startupBehavior', STARTUP_BEHAVIORS),
    startupUrls: listOf('startupUrls', sanitizeStartupUrls),
    spaceRules: listOf('spaceRules', sanitizeSpaceRules),
    compactIconSize: isCompactIconSize(input.compactIconSize) ? input.compactIconSize : base.compactIconSize,
    sidebarWidgets: sanitizeSidebarWidgets(input.sidebarWidgets, base.sidebarWidgets),
    sidebarFooterItems: sanitizeSidebarFooterItems(input.sidebarFooterItems, base.sidebarFooterItems),
    discardAfterMinutes: isDiscardAfterMinutes(discardAfterMinutes) ? discardAfterMinutes : base.discardAfterMinutes,
    autoArchiveHours: isAutoArchiveHours(autoArchiveHours) ? autoArchiveHours : base.autoArchiveHours,
    historyMonths: oneOf('historyMonths', KEPT_MONTHS),
    adBlockExceptions: listOf('adBlockExceptions', sanitizeProtectionExceptions),
    thirdPartyCookieExceptions: listOf('thirdPartyCookieExceptions', sanitizeProtectionExceptions),
    darkSitesAlways: listOf('darkSitesAlways', sanitizeProtectionExceptions),
    darkSitesNever: listOf('darkSitesNever', sanitizeProtectionExceptions),
    keepAwakeSites: listOf('keepAwakeSites', sanitizeProtectionExceptions),
    privacyOverrides: sanitizePrivacyOverrides(input.privacyOverrides, base.privacyOverrides),
    blockedPermissionRequests: listOf('blockedPermissionRequests', sanitizeBlockedPermissions),
    secureDns: oneOf('secureDns', SECURE_DNS),
    proxy: sanitizeProxy(input.proxy, base.proxy),
    defaultZoom: oneOf('defaultZoom', ZOOM_FACTORS),
    interfaceLanguage: oneOf('interfaceLanguage', LANGUAGES),
    downloadDirectory: folder('downloadDirectory'),
    syncFolder: folder('syncFolder'),
    displayName: typeof displayName === 'string' ? sanitizeDisplayName(displayName) : base.displayName,
    accentColor: isAccentColor(accentColor) ? accentColor : base.accentColor,
    dismissedUpdate: typeof dismissedUpdate === 'string' ? dismissedUpdate.slice(0, 64) : base.dismissedUpdate,
    agentOrigins: listOf('agentOrigins', sanitizeAgentOrigins),
    agentActions: oneOf('agentActions', AGENT_ACTIONS),
    shortcuts: input.shortcuts === undefined ? base.shortcuts : sanitizeShortcuts(input.shortcuts),
  };
}

// Left out of settings files: AI agent access must be granted on each computer, and the rest are
// tied to this machine (a folder path, the Keychain group, a proxy that may only run here, a dismissed update or
// default-browser prompt).
const LOCAL_ONLY_KEYS = [
  'agentBridge',
  'agentOrigins',
  'agentActions',
  'agentTracing',
  'agentTerminal',
  'agentFloating',
  'downloadDirectory',
  'syncFolder',
  'touchIdPasskeys',
  'dismissedUpdate',
  'defaultBrowserPromptDismissed',
  'privacyOverrides',
  'proxy',
] as const satisfies readonly (keyof Settings)[];

export const SETTINGS_FILE_FORMAT = 'yalqen-settings';

export function withoutLocalKeys(values: Record<string, unknown>): Record<string, unknown> {
  const portable = { ...values };
  for (const key of LOCAL_ONLY_KEYS) delete portable[key];
  return portable;
}

export function settingsFileText(values: SettingsValues): string {
  return JSON.stringify(
    { format: SETTINGS_FILE_FORMAT, version: 1, settings: withoutLocalKeys({ ...values }) },
    null,
    2,
  );
}

export function parseSettingsFile(text: string): Record<string, unknown> | null {
  try {
    const file = JSON.parse(text) as unknown;
    if (typeof file !== 'object' || file === null) return null;
    const { format, settings } = file as Record<string, unknown>;
    if (format !== SETTINGS_FILE_FORMAT || typeof settings !== 'object' || settings === null || Array.isArray(settings))
      return null;
    return withoutLocalKeys(settings as Record<string, unknown>);
  } catch {
    return null;
  }
}

function sameSettings(a: Settings, b: Settings): boolean {
  return (Object.keys(a) as (keyof Settings)[]).every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

export class SettingsStore {
  readonly file: string;
  private readonly json: JsonFile;
  private current: Settings;

  constructor(directory: string) {
    this.file = path.join(directory, 'settings.json');
    this.json = new JsonFile(this.file, 'settings');
    this.current = this.load(DEFAULTS);
  }

  get(): Settings {
    return this.current;
  }

  update(patch: unknown): Settings | null {
    const next = sanitizeSettings({ ...this.current, ...(patch as object) }, this.current);
    if (sameSettings(next, this.current)) return this.current;
    if (!this.json.flush(() => next)) return null;
    this.current = next;
    return next;
  }

  private load(defaults: Settings): Settings {
    const saved = readSaved<Record<string, unknown>>(this.file, (data) => !Array.isArray(data));
    if (!saved) return defaults;
    // Version 1 files saved every setting, so Touch ID passkeys stayed off after 0.5.30 turned them on by default
    // for anyone who had changed any setting before. They get the new default once; choices saved since are kept.
    return sanitizeSettings(saved.version === 1 ? { ...saved, touchIdPasskeys: undefined } : saved, defaults);
  }
}

// The sidebar button, menu and shortcut hide the sidebar fully; only a double-click on it leaves the hover peek on.
export function toggledPanel(
  settings: Settings,
  opensOnHover = false,
): Pick<Settings, 'panelCollapsed' | 'panelOpensOnHover'> {
  return { panelCollapsed: !settings.panelCollapsed, panelOpensOnHover: opensOnHover };
}
