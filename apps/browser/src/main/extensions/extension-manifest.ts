import fs from 'node:fs';
import path from 'node:path';
import type { ExtensionSiteAccess } from '../../shared/types.js';
import { parseExtensionAccess } from '../../shared/extension-sites.js';
import { listOf, objectOf, stringsOf } from '../../shared/untyped.js';

export type Manifest = Record<string, unknown>;
export type Messages = Record<string, string>;

export interface PermissionSet {
  permissions: string[];
  origins: string[];
}

export interface SavedExtension {
  path: string;
  enabled: boolean;
  access?: ExtensionSiteAccess;
  /** The optional permissions the user allowed after the install. */
  granted?: PermissionSet;
  /** Whether the button of the extension opens its side panel, as the extension last asked for. */
  sidePanelOnAction?: boolean;
}

const MAX_EXTENSIONS = 100;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function readManifest(directory: string): Manifest | null {
  return readJson(path.join(directory, 'manifest.json')) as Manifest | null;
}

// Host permissions cover every path, so Chrome reports them all with the same one.
export const anyPath = (pattern: string): string => pattern.replace(/^([^/]+:\/\/[^/]+)\/.*$/, '$1/*');

export function permissionSet(value: unknown): PermissionSet {
  const { permissions, origins } = objectOf(value);
  return { permissions: stringsOf(permissions), origins: stringsOf(origins).map(anyPath) };
}

export const contentScriptSites = (manifest: Manifest): string[] =>
  listOf(manifest.content_scripts).flatMap((script) => stringsOf(objectOf(script).matches));

export function sanitizeSavedExtensions(raw: unknown): SavedExtension[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.slice(0, MAX_EXTENSIONS).flatMap((item) => {
    const entry = record(item);
    const directory = nonEmpty(entry?.path);
    if (!entry || !directory || !path.isAbsolute(directory) || seen.has(directory)) return [];
    seen.add(directory);
    return [
      {
        path: directory,
        enabled: entry.enabled !== false,
        ...(entry.access === undefined
          ? {}
          : { access: parseExtensionAccess(entry.access) ?? { mode: 'click' as const, sites: [] } }),
        ...(entry.granted === undefined ? {} : { granted: permissionSet(entry.granted) }),
        ...(entry.sidePanelOnAction === true ? { sidePanelOnAction: true } : {}),
      },
    ];
  });
}

function action(manifest: Manifest): Record<string, unknown> | null {
  return record(manifest.action) ?? record(manifest.browser_action) ?? record(manifest.page_action);
}

export function popupPage(manifest: Manifest): string | null {
  return nonEmpty(action(manifest)?.default_popup);
}

export function sidePanelPage(manifest: Manifest): string | null {
  return nonEmpty(record(manifest.side_panel)?.default_path);
}

export function optionsPage(manifest: Manifest): string | null {
  return nonEmpty(record(manifest.options_ui)?.page) ?? nonEmpty(manifest.options_page);
}

export function actionTitle(manifest: Manifest, fallback: string): string {
  return nonEmpty(action(manifest)?.default_title) ?? fallback;
}

export function sizedIcon(icons: Record<string, unknown> | null, size: number): string | null {
  const sized = Object.entries(icons ?? {})
    .flatMap(([key, file]) => {
      const pixels = Number(key);
      return Number.isFinite(pixels) && nonEmpty(file) ? [{ pixels, file: file as string }] : [];
    })
    .sort((a, b) => a.pixels - b.pixels);
  return (sized.find((icon) => icon.pixels >= size) ?? sized.at(-1))?.file ?? null;
}

export function iconFile(manifest: Manifest, size: number): string | null {
  const actionIcon = action(manifest)?.default_icon;
  return sizedIcon(record(manifest.icons), size) ?? nonEmpty(actionIcon) ?? sizedIcon(record(actionIcon), size) ?? null;
}

export function resolveInside(root: string, relative: string): string | null {
  const resolved = path.resolve(root, relative.replace(/^\/+/, ''));
  return resolved.startsWith(root + path.sep) ? resolved : null;
}

export function extensionFile(root: string, extensionId: string, raw: string): string | null {
  try {
    const url = new URL(raw, `chrome-extension://${extensionId}/`);
    if (url.protocol !== 'chrome-extension:' || url.host !== extensionId) return null;
    return resolveInside(root, decodeURIComponent(url.pathname));
  } catch {
    return null;
  }
}

export function extensionPage(baseUrl: string, page: string | null): string | null {
  if (!page) return null;
  try {
    return new URL(page.replace(/^\/+/, ''), baseUrl).toString();
  } catch {
    return null;
  }
}

export function parseMessages(raw: unknown): Messages {
  const messages: Messages = {};
  for (const [key, value] of Object.entries(record(raw) ?? {})) {
    const message = nonEmpty(record(value)?.message);
    if (message) messages[key.toLowerCase()] = message;
  }
  return messages;
}

export function localize(text: string, messages: Messages): string {
  return text.replace(/__MSG_(\w+)__/g, (match, key: string) => messages[key.toLowerCase()] ?? match);
}

export function manifestText(manifest: Manifest, key: string, messages: Messages): string {
  const value = manifest[key];
  return typeof value === 'string' ? localize(value, messages).trim() : '';
}

export function withManifestKey(text: string, key: string): string | null {
  try {
    const manifest = record(JSON.parse(text.replace(/^\uFEFF/, '')));
    if (!manifest) return null;
    return JSON.stringify({ key, ...manifest, ...(nonEmpty(manifest.key) ? {} : { key }) }, null, 2);
  } catch {
    return null;
  }
}
