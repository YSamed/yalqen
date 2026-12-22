<script lang="ts">
  import type { TabSnapshot, UiAction } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import IconButton from '../ui/IconButton.svelte';

  let { tab, send = window.yalqen.send }: { tab: TabSnapshot | null; send?: (action: UiAction) => void } = $props();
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
<IconButton
  size="lg"
  variant="surface"
  icon={tab?.loading ? 'close' : 'nav-reload'}
  label={t(tab?.loading ? 'toolbar.stop' : 'toolbar.reload')}
  title={t(tab?.loading ? 'toolbar.stopTitle' : 'toolbar.reloadTitle')}
  onclick={() => send({ type: tab?.loading ? 'stop' : 'reload' })}
/>
