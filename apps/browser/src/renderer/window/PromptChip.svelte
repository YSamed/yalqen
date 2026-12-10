<script lang="ts">
  import type { SitePromptBadge } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import Icon from '../ui/Icon.svelte';
  import { anchorRect } from './anchor';

  let { badge }: { badge: SitePromptBadge } = $props();

  const send = window.yalqen.send;
  let chip = $state<HTMLButtonElement>();

  const anchor = () => anchorRect(chip!.closest('[data-prompt-anchor]') ?? chip!);

  // Every state push hands over a new badge object, so the effect follows the request id alone.
  const id = $derived(badge.id);

  // A new request opens its bubble once; afterwards the chip reopens it.
  $effect(() => {
    void id;
    if (!chip) return;
    send({ type: 'open-site-prompt', anchor: anchor(), auto: true });
    return () => send({ type: 'close-site-prompt' });
  });
</script>

<button
  bind:this={chip}
  type="button"
  class="prompt-chip"
  class:open={badge.open}
  aria-label={t('sitePrompt.pending')}
  title={t('sitePrompt.pending')}
  onclick={(event) => {
    event.stopPropagation();
    send({ type: 'open-site-prompt', anchor: anchor(), auto: false });
  }}
>
  {#each [...new Set(badge.icons)] as icon (icon)}
    <Icon name={icon} size={13} />
  {/each}
</button>

<style>
  .prompt-chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 3px;
    height: 22px;
    padding: 0 6px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--text-muted);
    cursor: default;
    -webkit-app-region: no-drag;
  }

  .prompt-chip:hover {
    background: var(--surface-hover);
  }

  .prompt-chip.open {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
  }

  .prompt-chip:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
</style>
