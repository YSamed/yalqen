<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../../shared/i18n';
  import { WHATS_NEW, itemsFor, stepDot } from '../../shared/whats-new';
  import { PLATFORM } from '../platform';
  import Button from '../ui/Button.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import WhatsNewArt from './WhatsNewArt.svelte';

  const api = window.yalqenWhatsNew;
  const query = new URLSearchParams(location.search);
  const version = query.get('version');
  let colors = $state({ accent: query.get('accent') ?? '', tint: query.get('tint') });
  api.onColors((next) => (colors = next));
  const update = query.get('kind') === 'update';
  const items = itemsFor(
    WHATS_NEW.find((release) => release.version === version),
    PLATFORM,
  );

  $effect.pre(() => document.documentElement.style.setProperty('--accent', colors.accent));

  let step = $state(0);
  let card = $state<HTMLElement>();
  const item = $derived(items[step]);
  const last = $derived(step === items.length - 1);

  function go(index: number): void {
    step = Math.min(Math.max(index, 0), items.length - 1);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') api.close();
    else if (event.key === 'ArrowRight') go(step + 1);
    else if (event.key === 'ArrowLeft') go(step - 1);
    else return;
    event.preventDefault();
  }

  onMount(() => card?.focus());
</script>

<svelte:head><title>{t('whatsNew.title')}</title></svelte:head>

<svelte:window onkeydown={onKeydown} />

{#if update}
  <div
    class={['card', 'popover-surface', colors.tint && 'tinted']}
    style:--menu-tint={colors.tint}
    role="dialog"
    aria-labelledby="update-title"
    aria-describedby="update-text"
    tabindex="-1"
    bind:this={card}
  >
    <div class="art"><WhatsNewArt name="update" /></div>
    <div class="text">
      <span class="step">{t('whatsNew.updateReady')}</span>
      <h1 id="update-title">{t('whatsNew.updateTitle', { version: version ?? '' })}</h1>
      <p id="update-text">{t('whatsNew.updateBody')}</p>
    </div>
    <div class="actions">
      <Button size="lg" onclick={() => api.close()}>{t('whatsNew.updateLater')}</Button>
      <Button variant="primary" size="lg" onclick={() => api.installUpdate()}>{t('whatsNew.updateInstall')}</Button>
    </div>
  </div>
{:else if item}
  <div
    class={['card', 'popover-surface', colors.tint && 'tinted']}
    style:--menu-tint={colors.tint}
    role="dialog"
    aria-label={t('whatsNew.title')}
    tabindex="-1"
    bind:this={card}
  >
    <div class="art">
      {#key item.art}<WhatsNewArt name={item.art} />{/key}
    </div>
    <div class="text" aria-live="polite" aria-atomic="true">
      <span class="step">{t('whatsNew.title')} · {step + 1} / {items.length}</span>
      <h1>{t(item.title)}</h1>
      <p>{t(item.body)}</p>
    </div>
    <div class="actions">
      <div class="dots">
        {#each items as { art }, index (art)}
          <button
            class={['dot', stepDot(index, step, items.length)]}
            aria-label={t('whatsNew.step', { current: index + 1, total: items.length })}
            aria-current={index === step ? 'step' : undefined}
            onclick={() => go(index)}
          ></button>
        {/each}
      </div>
      <Button variant="primary" size="lg" onclick={() => (last ? api.close() : go(step + 1))}>
        {t(last ? 'whatsNew.done' : 'whatsNew.next')}
      </Button>
    </div>
    <IconButton class="close" icon="close" label={t('whatsNew.close')} onclick={() => api.close()} />
  </div>
{/if}

<style>
  :global(body) {
    background: transparent;
  }

  /* The view is this much larger than the card on each side: SHADOW in whats-new-card.ts. */
  :global(#app) {
    padding: 20px;
  }

  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    height: 100%;
    outline: none;
    box-shadow:
      var(--popover-edge),
      var(--popover-sheen),
      0 4px 16px rgb(0 0 0 / 0.2);
    font-family: var(--font);
    animation: card-in calc(var(--duration-slow) * 1.5) var(--ease-out) both;
  }

  .art {
    flex: 1;
    min-height: 0;
    margin: var(--popover-padding) var(--popover-padding) 0;
    border-radius: calc(var(--radius-2xl) - var(--popover-padding));
  }

  .text {
    flex: none;
    padding: var(--space-6) var(--space-8) 0;
  }

  .step {
    color: var(--text-muted);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }

  h1 {
    margin: var(--space-1) 0 var(--space-2);
    font-size: var(--text-2xl);
    font-weight: var(--weight-semibold);
    line-height: var(--leading-tight);
  }

  p {
    min-height: calc(2em * var(--leading-relaxed));
    margin: 0;
    color: var(--text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    text-wrap: pretty;
  }

  .actions {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-5) var(--space-8) var(--space-8) var(--space-6);
  }

  .dots {
    display: flex;
  }

  .dot {
    display: grid;
    place-items: center;
    height: var(--control-sm);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    transition:
      padding var(--control-press),
      visibility var(--control-press);
  }

  .dot.hidden {
    padding: 0;
    visibility: hidden;
  }

  .dot::before {
    width: 6px;
    height: 6px;
    border-radius: var(--radius-pill);
    background: var(--text);
    content: '';
    opacity: 0.22;
    transition:
      width var(--control-press),
      scale var(--control-press),
      opacity var(--control-press);
  }

  .dot.edge::before {
    scale: 0.6;
  }

  .dot.hidden::before {
    width: 0;
    opacity: 0;
  }

  .dot:hover::before {
    opacity: 0.45;
  }

  .dot[aria-current]::before {
    width: 18px;
    background: var(--accent);
    opacity: 1;
  }

  .card :global(.close),
  .card :global(.close:hover:not(:disabled)) {
    position: absolute;
    top: var(--space-6);
    right: var(--space-6);
    background-color: var(--menu-surface);
    box-shadow: var(--popover-edge);
  }

  @keyframes card-in {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .card {
      animation: none;
    }
  }
</style>
