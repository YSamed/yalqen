<script lang="ts">
  import { fly } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import { t } from '../../shared/i18n';
  import Icon from '../ui/Icon.svelte';

  const SHOW_FROM = 8;
  const RETURN_AFTER = 5;
  const DISMISSED_KEY = 'yalqen:organize-hint-dismissed';

  let { count, space }: { count: number; space: string } = $props();
  let dismissed: Record<string, number> = $state(readDismissed());
  const dismissedAt = $derived(dismissed[space] ?? -Infinity);

  function readDismissed(): Record<string, number> {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '{}');
      if (!saved || typeof saved !== 'object') return {};
      return Object.fromEntries(Object.entries(saved).filter(([, value]) => Number.isFinite(value)));
    } catch {
      return {};
    }
  }

  function dismiss(): void {
    dismissed = { ...dismissed, [space]: count };
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed));
  }

  // Five more tabs count from the smallest list seen since, so organizing or closing tabs starts the wait over.
  $effect(() => {
    if (count < dismissedAt) dismiss();
  });

  const shown = $derived(count >= SHOW_FROM && count >= dismissedAt + RETURN_AFTER);
  const send = window.yalqen.send;
</script>

{#if shown}
  <div class="organize-hint" transition:fly={{ y: 6, duration: prefersReducedMotion.current ? 0 : 260 }}>
    <button
      type="button"
      class="organize"
      onclick={() => {
        dismiss();
        send({ type: 'organize-tabs' });
      }}
    >
      <Icon name="folder" size={14} />
      <span>{t('tabOrganize.hint', { count })}</span>
    </button>
    <button
      type="button"
      class="dismiss"
      aria-label={t('tabOrganize.hintDismiss')}
      title={t('tabOrganize.hintDismiss')}
      onclick={dismiss}
    >
      <Icon name="close" size={11} />
    </button>
  </div>
{/if}

<style>
  /* The command bar's silver light, run a few turns so a long tab list gets noticed without a steady motion. */
  .organize-hint {
    --hint-silver: light-dark(rgb(16 18 24 / 0.75), #fff);
    /* Sticks to the bottom of a long list, where it would otherwise scroll out of view; rows under it blur. */
    position: sticky;
    bottom: 4px;
    z-index: 1;
    display: flex;
    flex: none;
    align-items: center;
    height: 30px;
    margin: 6px 2px 2px;
    border-radius: 999px;
    background: light-dark(rgb(16 18 24 / 0.04), rgb(255 255 255 / 0.06));
    backdrop-filter: blur(16px);
  }

  .organize-hint::before {
    position: absolute;
    inset: 0;
    padding: 1px;
    border-radius: inherit;
    background:
      conic-gradient(
        from var(--hint-angle),
        transparent 0deg,
        var(--hint-silver) 60deg,
        transparent 120deg,
        transparent 360deg
      ),
      light-dark(rgb(16 18 24 / 0.12), rgb(255 255 255 / 0.14));
    content: '';
    mask:
      linear-gradient(#000 0 0) content-box exclude,
      linear-gradient(#000 0 0);
    pointer-events: none;
  }

  @media (prefers-reduced-motion: no-preference) {
    .organize-hint::before {
      animation: hint-spin 3s linear 3;
    }
  }

  .organize {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 100%;
    padding: 0 4px 0 12px;
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    cursor: default;
  }

  .organize span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .organize:hover {
    background: var(--surface-hover);
  }

  .dismiss {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    height: 22px;
    margin-right: 4px;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--text-muted);
    cursor: default;
  }

  .dismiss:hover {
    background: var(--surface-hover);
    color: var(--text);
  }

  @property --hint-angle {
    syntax: '<angle>';
    inherits: false;
    initial-value: 0deg;
  }

  @keyframes hint-spin {
    to {
      --hint-angle: 360deg;
    }
  }
</style>
