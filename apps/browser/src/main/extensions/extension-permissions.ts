import { stringsOf } from '../../shared/untyped.js';
import { extensionGrant } from './extension-cookies.js';
import { anyPath, contentScriptSites, type Manifest, type PermissionSet } from './extension-manifest.js';
import { PERMISSION_NAME } from './permission-text.js';

// Chrome drops these from the optional permissions of a manifest, so no extension can ask for them later.
const NEVER_OPTIONAL = new Set([
  'debugger',
  'declarativeNetRequest',
  'devtools',
  'fontSettings',
  'geolocation',
  'proxy',
  'tts',
  'ttsEngine',
  'unlimitedStorage',
]);

const HOST_PATTERN = /^(\*|https?|wss?|ftp):\/\/(\*|\[[\da-f:.]+\]|(?:\*\.)?[^/:*]+)(?::(\d+|\*))?\//i;

function hostPattern(pattern: string) {
  if (pattern === '<all_urls>') return { scheme: pattern, host: '*', port: '*' };
  const match = HOST_PATTERN.exec(pattern);
  return match && { scheme: match[1]!.toLowerCase(), host: match[2]!.toLowerCase(), port: match[3] ?? '*' };
}

/** Whether a host permission includes every address of another. Paths do not count, as in Chrome. */
export function patternCovers(outer: string, inner: string): boolean {
  const wide = hostPattern(outer);
  const narrow = hostPattern(inner);
  if (!wide || !narrow) return false;
  const scheme =
    wide.scheme === '<all_urls>' ||
    wide.scheme === narrow.scheme ||
    (wide.scheme === '*' && /^https?$/.test(narrow.scheme));
  const host =
    wide.host === '*' ||
    wide.host === narrow.host ||
    (wide.host.startsWith('*.') && (narrow.host === wide.host.slice(2) || narrow.host.endsWith(wide.host.slice(1))));
  return scheme && host && (wide.port === '*' || wide.port === narrow.port);
}

const covered = (hosts: readonly string[], origin: string) => hosts.some((host) => patternCovers(host, origin));

const within = ({ permissions, origins }: PermissionSet, limit: PermissionSet) =>
  permissions.every((name) => limit.permissions.includes(name)) &&
  origins.every((origin) => covered(limit.origins, origin));

const optionalPermissions = (manifest: Manifest): PermissionSet => ({
  permissions: stringsOf(manifest.optional_permissions).filter(
    (name) => PERMISSION_NAME.test(name) && !NEVER_OPTIONAL.has(name),
  ),
  origins: stringsOf(manifest.optional_host_permissions),
});

function requiredPermissions(manifest: Manifest): PermissionSet {
  const { permissions, hosts } = extensionGrant(manifest);
  return { permissions: [...permissions], origins: [...hosts, ...contentScriptSites(manifest)] };
}

function checkListed(manifest: Manifest, wanted: PermissionSet): void {
  const required = requiredPermissions(manifest);
  const optional = optionalPermissions(manifest);
  const listed = {
    permissions: [...required.permissions, ...optional.permissions],
    origins: [...required.origins, ...optional.origins],
  };
  if (!within(wanted, listed)) throw new Error('Only permissions specified in the manifest may be requested.');
}

/** chrome.permissions.contains for an extension that runs with this manifest. */
export function hasPermissions(manifest: Manifest, { permissions, origins }: PermissionSet): boolean {
  const { permissions: names, hosts } = extensionGrant(manifest);
  const scripts = contentScriptSites(manifest);
  const optional = optionalPermissions(manifest).origins;
  return (
    permissions.every((name) => names.includes(name)) &&
    origins.every((origin) => covered(hosts, origin) || (covered(scripts, origin) && !covered(optional, origin)))
  );
}

/** chrome.permissions.getAll for an extension that runs with this manifest. */
export function allPermissions(manifest: Manifest): PermissionSet {
  const { permissions, hosts } = extensionGrant(manifest);
  return {
    permissions: permissions.filter((name) => !hosts.includes(name)),
    origins: [...new Set([...hosts.map(anyPath), ...contentScriptSites(manifest)])],
  };
}

/**
 * What a request adds to the permissions an extension has now. Null when its site access mode holds a part back, which
 * only the user changes, in the settings.
 */
export function missingPermissions(
  wanted: PermissionSet,
  { original, restricted, current }: Record<'original' | 'restricted' | 'current', Manifest>,
): PermissionSet | null {
  checkListed(original, wanted);
  const missing = {
    permissions: wanted.permissions.filter((name) => !hasPermissions(current, { permissions: [name], origins: [] })),
    origins: wanted.origins.filter((origin) => !hasPermissions(current, { permissions: [], origins: [origin] })),
  };
  return within(missing, optionalPermissions(restricted)) ? missing : null;
}

/** The granted permissions that a chrome.permissions.remove call takes away. */
export function removablePermissions(
  unwanted: PermissionSet,
  original: Manifest,
  granted: PermissionSet = { permissions: [], origins: [] },
): PermissionSet {
  checkListed(original, unwanted);
  const required = requiredPermissions(original);
  if (
    unwanted.permissions.some((name) => required.permissions.includes(name)) ||
    unwanted.origins.some((origin) => covered(required.origins, origin))
  )
    throw new Error('You cannot remove required permissions.');
  return {
    permissions: granted.permissions.filter((name) => unwanted.permissions.includes(name)),
    origins: granted.origins.filter((origin) => covered(unwanted.origins, origin)),
  };
}

export const isEmpty = ({ permissions, origins }: PermissionSet): boolean =>
  permissions.length === 0 && origins.length === 0;

export const addPermissions = (set: PermissionSet, added: PermissionSet): PermissionSet => ({
  permissions: [...new Set([...set.permissions, ...added.permissions])],
  origins: [...new Set([...set.origins, ...added.origins])],
});

export const removePermissions = (set: PermissionSet, removed: PermissionSet): PermissionSet => ({
  permissions: set.permissions.filter((name) => !removed.permissions.includes(name)),
  origins: set.origins.filter((origin) => !removed.origins.includes(origin)),
});

/** The manifest with the granted permissions it still lists as optional, or the same object when none are left. */
export function withGranted(manifest: Manifest, granted: PermissionSet | undefined): Manifest {
  if (!granted) return manifest;
  const optional = optionalPermissions(manifest);
  const permissions = granted.permissions.filter((name) => optional.permissions.includes(name));
  const origins = granted.origins.filter((origin) => covered(optional.origins, origin));
  if (isEmpty({ permissions, origins })) return manifest;
  return {
    ...manifest,
    permissions: [...new Set([...stringsOf(manifest.permissions), ...permissions])],
    host_permissions: [...new Set([...stringsOf(manifest.host_permissions), ...origins])],
  };
}
