<script lang="ts">
  import type { TabSnapshot } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import IconButton from '../ui/IconButton.svelte';

  let { tab }: { tab: TabSnapshot | null } = $props();

  const send = window.yalqen.send;
</script>

<IconButton
  size="lg"
  variant="surface"
  icon="nav-back"
  label={t('toolbar.back')}
  disabled={!tab?.canGoBack}
  onclick={() => send({ type: 'go-back' })}
/>
<IconButton
  size="lg"
  variant="surface"
  icon="nav-forward"
  label={t('toolbar.forward')}
  disabled={!tab?.canGoForward}
  onclick={() => send({ type: 'go-forward' })}
/>
{#if tab?.loading}
  <IconButton
    size="lg"
    variant="surface"
    icon="close"
    label={t('toolbar.stop')}
    title={t('toolbar.stopTitle')}
    onclick={() => send({ type: 'stop' })}
  />
{:else}
  <IconButton
    size="lg"
    variant="surface"
    icon="nav-reload"
    label={t('toolbar.reload')}
    title={t('toolbar.reloadTitle')}
    onclick={() => send({ type: 'reload' })}
  />
{/if}
