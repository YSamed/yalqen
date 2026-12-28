<script lang="ts">
  import type { SettingsValues, SettingsView, UpdateStatus } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import Button from '../ui/Button.svelte';
  import SettingToggle from './SettingToggle.svelte';

  let { view, update }: { view: SettingsView; update: (patch: Partial<SettingsValues>) => Promise<void> } = $props();

  const api = window.yalqenSettings;
  const values = $derived(view.values);

  // Progress arrives once a second, so the bar glides between reports and stays until it has filled.
  const FILLED_MS = 1200;
  let filling = $state(false);
  let lastState: UpdateStatus['state'] | null = null;
  // Runs before the page changes, so the finished bar is still the same one and glides to its end.
  $effect.pre(() => {
    const state = view.update.state;
    // The view is replaced on every settings change, so the timer must outlive a rerun of this effect.
    if (lastState === 'downloading' && state === 'ready') {
      filling = true;
      setTimeout(() => (filling = false), FILLED_MS);
    }
    lastState = state;
  });
  const barPercent = $derived(
    view.update.state === 'downloading' ? view.update.percent : view.update.state === 'ready' ? 100 : 0,
  );

  function updateMessage(status: UpdateStatus): string {
    switch (status.state) {
      case 'unavailable':
        return t('settings.updateUnavailable');
      case 'managed':
        return t('settings.updateManaged');
      case 'idle':
        return t('settings.updateIdle');
      case 'checking':
        return t('settings.updateChecking');
      case 'up-to-date':
        return t('settings.updateUpToDate');
      case 'downloading':
        return t('settings.updateDownloading', { version: status.version, percent: status.percent });
      case 'ready':
        return t('settings.updateReady', { version: status.version });
      case 'failed':
        return t('settings.updateFailed');
    }
  }
</script>

<h2>{t('settings.updates')}</h2>
<div class="row">
  <span class="label">
    <span>Yalqen {view.version}</span>
    <span class="hint" class:ready={view.update.state === 'ready'} aria-live="polite">
      {updateMessage(view.update)}
    </span>
    {#if view.update.state === 'downloading' || (filling && view.update.state === 'ready')}
      <span class="progress" role="progressbar" aria-valuenow={barPercent} aria-label={t('settings.download')}>
        <span style:width="{Math.max(2, barPercent)}%"></span>
      </span>
    {/if}
  </span>
  {#if view.update.state === 'ready'}
    <Button variant="primary" onclick={() => api.installUpdate()}>{t('settings.restart')}</Button>
  {:else if view.update.state !== 'unavailable' && view.update.state !== 'managed'}
    <Button
      variant="tonal"
      disabled={view.update.state === 'checking' || view.update.state === 'downloading'}
      onclick={() => api.checkForUpdates()}
    >
      {t('settings.checkNow')}
    </Button>
  {/if}
</div>
{#if view.update.state !== 'managed'}
  <SettingToggle setting="autoUpdate" {values} {update} />
{/if}

<style>
  .label .hint.ready {
    color: var(--text);
  }

  .progress {
    width: 220px;
    height: 4px;
    margin-top: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--well);
  }

  .progress > span {
    /* One report a second: the bar takes that long to reach each new value. */
    --progress-step: 1s;
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--accent);
    transition: width var(--progress-step) linear;
  }
</style>
