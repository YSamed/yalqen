<script lang="ts">
  import type { TabSnapshot } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import IconButton from '../ui/IconButton.svelte';

  let { tab, size = 'md' }: { tab: TabSnapshot; size?: 'sm' | 'md' } = $props();

  const status = $derived(tab.translation.status);
  const label = $derived.by(() => {
    if (status === 'translating') return t('toolbar.translating');
    if (status === 'translated') return t('window.showOriginalPage');
    if (status === 'failed') return t('toolbar.translateFailed');
    return t('window.translatePage');
  });
</script>

{#if tab.translation.available}
  <IconButton
    {size}
    icon="translate"
    tone={status === 'translated' ? 'accent' : status === 'failed' ? 'warn' : 'muted'}
    class={['translate', status === 'translating' && 'translating']}
    {label}
    aria-busy={status === 'translating'}
    disabled={status === 'translating'}
    onclick={() => window.yalqen.send({ type: 'toggle-translation' })}
  />
{/if}

<style>
  :global(.icon-btn.translate) {
    flex: none;
    -webkit-app-region: no-drag;
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(.icon-btn.translating svg) {
      animation: translating calc(3 * var(--duration-slow)) ease-in-out infinite alternate;
    }
  }

  @keyframes -global-translating {
    to {
      opacity: 0.3;
    }
  }
</style>
