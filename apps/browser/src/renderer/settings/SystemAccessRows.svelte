<script lang="ts">
  import { t } from '../../shared/i18n';
  import type { SitePermissionsView, SystemAccess, SystemDevice } from '../../shared/types';
  import Button from '../ui/Button.svelte';
  import Icon, { type IconName } from '../ui/Icon.svelte';

  let { system }: { system: NonNullable<SitePermissionsView['system']> } = $props();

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
</script>

<h2>{t('sitePermissions.systemTitle')}</h2>
{#each devices as { device, label, icon } (device)}
  {@const access = system[device]}
  <div class="row device" title={accessText[access]}>
    <span class="device-name"><Icon name={icon} size={16} />{label}</span>
    <span class="device-status">
      {#if access === 'denied' || access === 'unknown'}
        <Button size="sm" variant="tonal" onclick={() => window.yalqenSettings.openSystemSettings(device)}>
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
</style>
