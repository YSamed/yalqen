<script lang="ts">
  import { onMount } from 'svelte';
  import { getLocale, t } from '../../shared/i18n';
  import type { SiteStorageEntry, SiteStorageView } from '../../shared/site-storage';
  import type {
    PermissionDecision,
    PromptPermission,
    SettingsValues,
    SitePermission,
    SitePermissionsView,
    SystemAccess,
    SystemDevice,
  } from '../../shared/types';
  import Button from '../ui/Button.svelte';
  import Icon, { type IconName } from '../ui/Icon.svelte';
  import Select from '../ui/Select.svelte';
  import Switch from '../ui/Switch.svelte';
  import TextField from '../ui/TextField.svelte';
  import SettingRow from './SettingRow.svelte';

  let { values, update }: { values: SettingsValues; update: (patch: Partial<SettingsValues>) => Promise<void> } =
    $props();

  type Choice = PermissionDecision | 'ask';
  type ExceptionKey = 'adBlockExceptions' | 'thirdPartyCookieExceptions' | 'keepAwakeSites';
  interface Permission {
    origin: string;
    host: string;
    kind: SitePermission;
    decision: PermissionDecision;
  }
  interface Site {
    domain: string;
    permissions: Permission[];
    exceptions: { key: ExceptionKey; origin: string }[];
    storage?: SiteStorageEntry;
  }

  const api = window.yalqenSettings;
  const devices: { device: SystemDevice; label: string; icon: IconName }[] = [
    { device: 'camera', label: t('permissions.camera'), icon: 'camera' },
    { device: 'microphone', label: t('permissions.microphone'), icon: 'microphone' },
    { device: 'screen', label: t('sitePermissions.screen'), icon: 'display' },
  ];
  const accessText: Record<SystemAccess, string> = {
    granted: t('sitePermissions.systemGranted'),
    denied: t('sitePermissions.systemDenied'),
    restricted: t('sitePermissions.systemRestricted'),
    'not-determined': t('sitePermissions.systemNotAsked'),
    unknown: t('sitePermissions.systemDenied'),
  };
  const accessStatus: Record<SystemAccess, string> = {
    granted: t('sites.systemAllowed'),
    denied: t('sites.systemOff'),
    restricted: t('sites.systemRestricted'),
    'not-determined': t('sites.systemNotAsked'),
    unknown: t('sites.systemOff'),
  };
  const exceptionLabels: Record<ExceptionKey, { title: string; chip: string }> = {
    adBlockExceptions: { title: t('sites.allowAds'), chip: t('sites.adsChip') },
    thirdPartyCookieExceptions: { title: t('sites.allowCookies'), chip: t('sites.cookiesChip') },
    keepAwakeSites: { title: t('sites.keepAwake'), chip: t('sites.keepAwakeChip') },
  };
  const choices = (kind: SitePermission): { value: Choice; label: string }[] => [
    { value: 'ask', label: kind === 'popups' ? t('siteInfo.defaultBlock') : t('siteInfo.ask') },
    { value: 'allow', label: t('siteInfo.allow') },
    { value: 'deny', label: t('siteInfo.block') },
  ];

  const promptKinds: PromptPermission[] = ['notifications', 'geolocation', 'camera', 'microphone', 'drm'];
  const defaultChoices = [
    { value: 'ask' as const, label: t('siteInfo.ask') },
    { value: 'deny' as const, label: t('siteInfo.block') },
  ];
  function setDefault(kind: PromptPermission, choice: 'ask' | 'deny'): void {
    const others = values.blockedPermissionRequests.filter((item) => item !== kind);
    void update({ blockedPermissionRequests: choice === 'deny' ? [...others, kind] : others });
  }

  let permissions = $state<SitePermissionsView | null>(null);
  let storage = $state<SiteStorageView | null>(null);
  let details = $state<Record<string, SiteStorageEntry | null>>({});
  let icons = $state<Record<string, string>>({});
  let brokenIcons = $state<Record<string, boolean>>({});
  let switchedOff = $state<{ key: ExceptionKey; origin: string }[]>([]);
  let query = $state('');
  let busy = $state(false);
  let error = $state(false);

  const term = $derived(query.trim().toLowerCase());
  let getDomain = $state.raw<typeof import('tldts').getDomain | null>(null);
  const domainOf = (host: string) => getDomain?.(host, { allowPrivateDomains: true }) ?? host;
  const hostOf = (origin: string) => new URL(origin).host;
  const hostnameOf = (origin: string) => new URL(origin).hostname;

  const configured = $derived.by(() => {
    const sites: Record<string, Site> = {};
    const site = (origin: string) => {
      const domain = domainOf(hostnameOf(origin));
      return (sites[domain] ??= { domain, permissions: [], exceptions: [] });
    };
    for (const { origin, permissions: list } of permissions?.sites ?? []) {
      for (const { kind, decision } of list)
        site(origin).permissions.push({ origin, host: hostOf(origin), kind, decision });
    }
    for (const key of ['adBlockExceptions', 'thirdPartyCookieExceptions', 'keepAwakeSites'] as const) {
      const origins = [
        ...values[key],
        ...switchedOff
          .filter((item) => item.key === key && !values[key].includes(item.origin))
          .map((item) => item.origin),
      ];
      for (const origin of origins) site(origin).exceptions.push({ key, origin });
    }
    return Object.values(sites)
      .filter((entry) => entry.domain.includes(term))
      .sort((a, b) => a.domain.localeCompare(b.domain));
  });
  const others = $derived(
    (storage?.sites ?? [])
      .filter((entry) => !configured.some((site) => site.domain === entry.domain))
      .map((entry): Site => ({ domain: entry.domain, permissions: [], exceptions: [], storage: entry })),
  );
  const sites = $derived(getDomain ? [...configured, ...others] : []);

  $effect(() => {
    const missing = sites.map((site) => site.domain).filter((domain) => !(domain in icons));
    if (missing.length === 0) return;
    void api.siteIcons(missing).then((found) => {
      icons = { ...icons, ...Object.fromEntries(missing.map((domain) => [domain, found[domain] ?? ''])) };
    });
  });

  async function loadStorage(offset = 0): Promise<void> {
    busy = true;
    error = false;
    try {
      const next = await api.siteStorage(term, offset);
      if (next) storage = next;
      else error = true;
    } catch {
      error = true;
    } finally {
      busy = false;
    }
  }

  async function loadDetails(site: Site): Promise<void> {
    if (site.storage || site.domain in details) return;
    const view = await api.siteStorage(site.domain, 0).catch(() => null);
    details = { ...details, [site.domain]: view?.sites.find((entry) => entry.domain === site.domain) ?? null };
  }

  async function clear(domain: string | null): Promise<void> {
    busy = true;
    error = false;
    try {
      if (await api.clearSiteStorage(domain)) {
        details = {};
        await loadStorage(storage?.offset ?? 0);
      }
    } catch {
      error = true;
    } finally {
      busy = false;
    }
  }

  async function choose(entry: Permission, choice: Choice): Promise<void> {
    permissions = await api.setSitePermission(entry.origin, entry.kind, choice === 'ask' ? null : choice);
  }

  async function forget(site: Site): Promise<void> {
    for (const origin of new Set(site.permissions.map((entry) => entry.origin)))
      permissions = await api.forgetSitePermissions(origin);
  }

  function setException(key: ExceptionKey, origin: string, allowed: boolean): void {
    if (!allowed && !switchedOff.some((item) => item.key === key && item.origin === origin))
      switchedOff = [...switchedOff, { key, origin }];
    const rest = values[key].filter((entry) => entry !== origin);
    void update({ [key]: allowed ? [...rest, origin] : rest });
  }

  function size(value: number): string {
    let unit = 0;
    while (value >= 1024 && unit < 3) {
      value /= 1024;
      unit++;
    }
    return `${value.toLocaleString(getLocale(), { maximumFractionDigits: unit ? 1 : 0 })} ${['B', 'KB', 'MB', 'GB'][unit]}`;
  }

  function permissionLabel(entry: Permission, domain: string): string {
    const kind = t(`permissions.${entry.kind}`);
    const host = entry.host.replace(/:\d+$/, '');
    const subdomain = host === domain ? '' : host.slice(0, -domain.length - 1);
    return subdomain ? `${kind} · ${subdomain}` : kind;
  }

  const refreshPermissions = () => api.sitePermissions().then((next) => (permissions = next));

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  function search(): void {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void loadStorage(), 250);
  }

  onMount(() => {
    void import('tldts').then(
      (module) => (getDomain = module.getDomain),
      () => (error = true),
    );
    void refreshPermissions();
    void loadStorage();
    const onFocus = () => void refreshPermissions();
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(searchTimer);
      window.removeEventListener('focus', onFocus);
    };
  });
</script>

{#snippet storageText(entry: SiteStorageEntry)}
  {t('siteStorage.counts', { cookies: entry.cookies, origins: entry.origins })} ·
  {entry.databaseBytes === null ? t('siteStorage.unknown') : size(entry.databaseBytes)}
{/snippet}

{#if permissions?.system}
  <h2>{t('sitePermissions.systemTitle')}</h2>
  {#each devices as { device, label, icon } (device)}
    {@const access = permissions.system[device]}
    <div class="row device" title={accessText[access]}>
      <span class="device-name"><Icon name={icon} size={16} />{label}</span>
      <span class="device-status">
        {#if access === 'denied' || access === 'unknown'}
          <Button size="sm" variant="tonal" onclick={() => api.openSystemSettings(device)}>
            {t('permissionHandlers.openSystemSettings')}
          </Button>
        {/if}
        <span
          class="status"
          class:ok={access === 'granted'}
          class:warn={access === 'denied' || access === 'restricted' || access === 'unknown'}
        >
          {accessStatus[access]}
        </span>
      </span>
    </div>
  {/each}
{/if}

<h2>{t('sites.defaultPermissions')}</h2>
{#each promptKinds as kind (kind)}
  <SettingRow
    title={t(`permissions.${kind}`)}
    hint={t(kind === 'drm' ? 'sites.drmHint' : 'sites.defaultPermissionsHint')}
    labelFor={`default-${kind}`}
  >
    <Select
      controlled
      id={`default-${kind}`}
      options={defaultChoices}
      value={values.blockedPermissionRequests.includes(kind) ? 'deny' : 'ask'}
      onchange={(choice) => setDefault(kind, choice)}
    />
  </SettingRow>
{/each}

<h2>{t('sites.list')}</h2>
<section class="sites-section" aria-label={t('sites.list')} aria-busy={busy}>
  <div class="tools">
    <TextField
      bind:value={query}
      type="search"
      maxlength={200}
      placeholder={t('siteStorage.search')}
      aria-label={t('siteStorage.search')}
      oninput={search}
    />
    <Button variant="ghost" disabled={busy} onclick={() => clear(null)}>{t('siteStorage.clearAll')}</Button>
  </div>
  {#if error}<p class="error" role="alert">{t('siteStorage.failed')}</p>{/if}
  {#if storage?.limited}<p role="status" class="hint">{t('siteStorage.limited')}</p>{/if}

  {#if sites.length}
    <ul class="sites">
      {#each sites as site (site.domain)}
        {@const stored = site.storage ?? details[site.domain]}
        <li data-domain={site.domain}>
          <details
            ontoggle={(event) => {
              if (event.currentTarget.open) void loadDetails(site);
            }}
          >
            <summary>
              <span class="icon" aria-hidden="true">
                {#if icons[site.domain] && !brokenIcons[site.domain]}
                  <img
                    src={icons[site.domain]}
                    alt=""
                    width="16"
                    height="16"
                    referrerpolicy="no-referrer"
                    onerror={() => (brokenIcons = { ...brokenIcons, [site.domain]: true })}
                  />
                {:else}
                  {site.domain.charAt(0).toUpperCase()}
                {/if}
              </span>
              <span class="name">
                <strong>{site.domain}</strong>
                {#if site.storage}
                  <span class="hint">
                    {t('siteStorage.counts', { cookies: site.storage.cookies, origins: site.storage.origins })}
                  </span>
                {/if}
              </span>
              <span class="chips">
                {#each [...new Set(site.permissions.map((entry) => `${entry.kind} ${entry.decision}`))] as chip (chip)}
                  {@const [kind, decision] = chip.split(' ') as [SitePermission, PermissionDecision]}
                  <span class="pill" class:ok={decision === 'allow'} class:warn={decision === 'deny'}>
                    {t(decision === 'allow' ? 'sites.allowedChip' : 'sites.blockedChip', {
                      permission: t(`permissions.${kind}`),
                    })}
                  </span>
                {/each}
                {#each [...new Set(site.exceptions
                      .filter((item) => values[item.key].includes(item.origin))
                      .map((item) => item.key))] as key (key)}
                  <span class="pill">{exceptionLabels[key].chip}</span>
                {/each}
                {#if site.storage?.databaseBytes}<span class="pill">{size(site.storage.databaseBytes)}</span>{/if}
              </span>
              <span class="chevron" aria-hidden="true"></span>
            </summary>

            <div class="body">
              {#if site.permissions.length}
                <h3>{t('sites.permissions')}</h3>
                {#each site.permissions as entry (`${entry.origin} ${entry.kind}`)}
                  <div class="line">
                    <span>{permissionLabel(entry, site.domain)}</span>
                    <Select
                      options={choices(entry.kind)}
                      value={entry.decision as Choice}
                      aria-label={t('sitePermissions.choiceLabel', {
                        permission: t(`permissions.${entry.kind}`),
                        host: entry.host,
                      })}
                      onchange={(choice) => choose(entry, choice)}
                    />
                  </div>
                {/each}
              {/if}
              {#if site.exceptions.length}
                <h3>{t('sites.exceptions')}</h3>
                {#each site.exceptions as item (`${item.key} ${item.origin}`)}
                  <div class="line">
                    <span class="label">
                      <span>{exceptionLabels[item.key].title}</span>
                      <span class="hint">{item.origin}</span>
                    </span>
                    <Switch
                      label={`${exceptionLabels[item.key].title}: ${item.origin}`}
                      checked={values[item.key].includes(item.origin)}
                      onchange={(checked) => setException(item.key, item.origin, checked)}
                    />
                  </div>
                {/each}
              {/if}
              <h3>{t('sites.data')}</h3>
              <div class="line">
                <span class="hint">
                  {#if stored}{@render storageText(stored)}{:else if stored === null}{t('sites.noData')}{:else}…{/if}
                </span>
              </div>
              <div class="actions">
                {#if site.permissions.length}
                  <Button size="sm" variant="tonal" onclick={() => forget(site)}>{t('sites.resetPermissions')}</Button>
                {/if}
                <Button
                  size="sm"
                  variant="tonal"
                  data-action="clear-data"
                  disabled={busy}
                  onclick={() => clear(site.domain)}
                >
                  {t('siteStorage.clear')}
                </Button>
              </div>
            </div>
          </details>
        </li>
      {/each}
    </ul>
  {:else if getDomain && (storage || error)}
    <p class="hint empty">{t('siteStorage.empty')}</p>
  {/if}

  {#if storage && (storage.offset > 0 || storage.more)}
    <div class="pagination">
      <Button
        size="sm"
        disabled={busy || storage.offset === 0}
        onclick={() => loadStorage(Math.max(0, storage!.offset - 20))}
      >
        {t('siteStorage.previous')}
      </Button>
      <Button size="sm" disabled={busy || !storage.more} onclick={() => loadStorage(storage!.offset + 20)}>
        {t('siteStorage.next')}
      </Button>
    </div>
  {/if}
</section>

<style>
  .device-name {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .device-name :global(svg) {
    color: var(--text-muted);
  }

  .device-status {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .status {
    color: var(--text-muted);
    font-size: var(--font-size-small);
  }

  .status.ok {
    color: var(--success);
  }

  .status.warn {
    color: var(--warn);
  }

  .pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: var(--radius-pill);
    background: var(--surface-hover);
    color: var(--text-muted);
    font-size: var(--font-size-small);
    white-space: nowrap;
  }

  .pill.ok {
    background: color-mix(in srgb, var(--success) 14%, transparent);
    color: var(--success);
  }

  .pill.warn {
    background: color-mix(in srgb, var(--warn) 14%, transparent);
    color: var(--warn);
  }

  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .tools :global(input) {
    flex: 1;
    min-width: 0;
  }

  .sites {
    margin: 14px 0 0;
    padding: 0;
    overflow: hidden;
    border-radius: var(--radius-xl);
    background: var(--surface);
    list-style: none;
  }

  .sites > li + li {
    border-top: 1px solid var(--border);
  }

  summary {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) auto 12px;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    list-style: none;
    cursor: pointer;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  summary:hover {
    background: var(--surface-hover);
  }

  summary:focus-visible {
    outline: 2px solid var(--focus, var(--accent));
    outline-offset: -2px;
  }

  .icon {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: var(--radius-md);
    background: var(--surface-hover);
    color: var(--text-muted);
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
  }

  .name {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .name strong {
    overflow: hidden;
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
  }

  .chevron {
    width: 6px;
    height: 6px;
    border-right: 1.5px solid var(--text-muted);
    border-bottom: 1.5px solid var(--text-muted);
    transform: rotate(-45deg);
    transition: transform 0.15s;
  }

  details[open] .chevron {
    transform: rotate(45deg);
  }

  .body {
    display: flex;
    flex-direction: column;
    padding: 0 14px 14px 54px;
  }

  .body h3 {
    margin: 12px 0 2px;
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }

  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 36px;
  }

  .line .label {
    display: flex;
    flex-direction: column;
    padding: 4px 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }

  .pagination {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
  }

  .empty {
    margin: 14px 0 0;
  }

  @media (prefers-reduced-motion: reduce) {
    .chevron {
      transition: none;
    }
  }
</style>
