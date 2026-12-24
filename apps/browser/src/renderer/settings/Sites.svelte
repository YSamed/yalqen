<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../../shared/i18n';
  import type { SiteStorageEntry, SiteStorageView } from '../../shared/site-storage';
  import type { PermissionDecision, PromptPermission, SettingsValues, SitePermissionsView } from '../../shared/types';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import TextField from '../ui/TextField.svelte';
  import SettingRow from './SettingRow.svelte';
  import {
    configuredSites,
    type ExceptionKey,
    type OriginPermission,
    type Site,
    type SiteException,
  } from './site-list';
  import SiteRow from './SiteRow.svelte';
  import SystemAccessRows from './SystemAccessRows.svelte';

  let { values, update }: { values: SettingsValues; update: (patch: Partial<SettingsValues>) => Promise<void> } =
    $props();

  const api = window.yalqenSettings;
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
  let switchedOff = $state<SiteException[]>([]);
  let query = $state('');
  let busy = $state(false);
  let error = $state(false);

  const term = $derived(query.trim().toLowerCase());
  let getDomain = $state.raw<typeof import('tldts').getDomain | null>(null);
  const domainOf = (host: string) => getDomain?.(host, { allowPrivateDomains: true }) ?? host;
  const configured = $derived(
    configuredSites(permissions, values, switchedOff, domainOf).filter((entry) => entry.domain.includes(term)),
  );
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

  async function choose(entry: OriginPermission, decision: PermissionDecision | null): Promise<void> {
    permissions = await api.setSitePermission(entry.origin, entry.kind, decision);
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

{#if permissions?.system}<SystemAccessRows system={permissions.system} />{/if}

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
        <SiteRow
          {site}
          {values}
          stored={site.storage ?? details[site.domain]}
          icon={brokenIcons[site.domain] ? '' : icons[site.domain]}
          {busy}
          onbrokenicon={() => (brokenIcons = { ...brokenIcons, [site.domain]: true })}
          onopen={() => void loadDetails(site)}
          onchoose={choose}
          onexception={setException}
          onforget={() => forget(site)}
          onclear={() => clear(site.domain)}
        />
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

  .pagination {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
  }

  .empty {
    margin: 14px 0 0;
  }
</style>
