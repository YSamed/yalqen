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
    <span class="light" aria-hidden="true"></span>
  </div>
{/if}

<style>
  /* The command bar's silver light, run a few turns so a long tab list gets noticed without a steady motion. */
  .organize-hint {
    --hint-silver: light-dark(rgb(16 18 24 / 0.75), #fff);
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    height: 36px;
    margin: 4px 0 2px;
    border-radius: var(--radius-lg);
    background: light-dark(rgb(16 18 24 / 0.04), rgb(255 255 255 / 0.06));
  }

  .organize-hint:hover {
    background-image: linear-gradient(var(--surface-hover) 0 0);
  }

  .light {
    position: absolute;
    inset: 0;
    padding: 1px;
    border-radius: inherit;
    background: light-dark(rgb(16 18 24 / 0.12), rgb(255 255 255 / 0.14));
    container-type: size;
    mask:
      linear-gradient(#000 0 0) content-box exclude,
      linear-gradient(#000 0 0);
    pointer-events: none;
  }

  /* A turning square, not a turning gradient angle: the compositor keeps it moving while the interface is busy. */
  .light::before {
    position: absolute;
    top: 50%;
    left: 50%;
    width: calc(100cqw + 100cqh);
    aspect-ratio: 1;
    background: conic-gradient(transparent 0deg, var(--hint-silver) 60deg, transparent 120deg);
    content: '';
    opacity: 0;
    translate: -50% -50%;
  }

  @media (prefers-reduced-motion: no-preference) {
    .light::before {
      animation: hint-light 9s linear;
    }
  }

  .organize {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 10px;
    min-width: 0;
    height: 100%;
    padding: 0 0 0 10px;
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    cursor: default;
  }

  .organize span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dismiss {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    height: 22px;
    /* Reaches over the text's end, so a three-digit count still fits the fixed sidebar width. */
    margin: 0 2px 0 -4px;
    border: 0;
    border-radius: var(--radius-round);
    background: transparent;
    color: var(--text-muted);
    cursor: default;
  }

  .dismiss:hover {
    background: var(--surface-hover);
    color: var(--text);
  }

  @keyframes hint-light {
    4%,
    88% {
      opacity: 1;
    }
    100% {
      opacity: 0;
      rotate: 3turn;
    }
  }
</style>
