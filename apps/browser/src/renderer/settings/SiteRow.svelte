<script lang="ts">
  import { t } from '../../shared/i18n';
  import type { SiteStorageEntry } from '../../shared/site-storage';
  import type { PermissionDecision, SettingsValues, SitePermission } from '../../shared/types';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import Switch from '../ui/Switch.svelte';
  import { permissionLabel, sizeLabel, type ExceptionKey, type OriginPermission, type Site } from './site-list';

  type Choice = PermissionDecision | 'ask';

  let {
    site,
    values,
    stored,
    icon,
    busy,
    onbrokenicon,
    onopen,
    onchoose,
    onexception,
    onforget,
    onclear,
  }: {
    site: Site;
    values: Pick<SettingsValues, ExceptionKey>;
    // Undefined while the stored data is still being read, null when the site keeps none.
    stored: SiteStorageEntry | null | undefined;
    icon: string | undefined;
    busy: boolean;
    onbrokenicon(): void;
    onopen(): void;
    onchoose(entry: OriginPermission, decision: PermissionDecision | null): void;
    onexception(key: ExceptionKey, origin: string, allowed: boolean): void;
    onforget(): void;
    onclear(): void;
  } = $props();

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
</script>

{#snippet storageText(entry: SiteStorageEntry)}
  {t('siteStorage.counts', { cookies: entry.cookies, origins: entry.origins })} ·
  {entry.databaseBytes === null ? t('siteStorage.unknown') : sizeLabel(entry.databaseBytes)}
{/snippet}

<li data-domain={site.domain}>
  <details
    ontoggle={(event) => {
      if (event.currentTarget.open) onopen();
    }}
  >
    <summary>
      <span class="icon" aria-hidden="true">
        {#if icon}
          <img src={icon} alt="" width="16" height="16" referrerpolicy="no-referrer" onerror={onbrokenicon} />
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
        {#if site.storage?.databaseBytes}<span class="pill">{sizeLabel(site.storage.databaseBytes)}</span>{/if}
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
              onchange={(choice) => onchoose(entry, choice === 'ask' ? null : choice)}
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
              onchange={(checked) => onexception(item.key, item.origin, checked)}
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
          <Button size="sm" variant="tonal" onclick={onforget}>{t('sites.resetPermissions')}</Button>
        {/if}
        <Button size="sm" variant="tonal" data-action="clear-data" disabled={busy} onclick={onclear}>
          {t('siteStorage.clear')}
        </Button>
      </div>
    </div>
  </details>
</li>

<style>
  li:not(:first-child) {
    border-top: 1px solid var(--border);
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

  @media (prefers-reduced-motion: reduce) {
    .chevron {
      transition: none;
    }
  }
</style>
