<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { accentCss } from '../../shared/accent';
  import { displayHost } from '../../shared/hosts';
  import { PEEK_HEADER, peekLayout } from '../../shared/link-peek';
  import type { PeekState } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { platformKeys } from '../../shared/tooltip';
  import { IS_MAC } from '../platform';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import LoadProgress from '../window/LoadProgress.svelte';

  const OPEN_MS = 260;
  const CLOSE_MS = 180;
  const SEED = 72;

  const api = window.yalqenPeek;
  const query = new URLSearchParams(location.search);
  const docked = query.has('docked');
  const origin = { x: Number(query.get('x')), y: Number(query.get('y')) };
  const animated = !docked && !matchMedia('(prefers-reduced-motion: reduce)').matches;

  let current = $state<PeekState | null>(null);
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  let scrim: HTMLElement;
  let cardElement: HTMLElement;
  let header: HTMLElement;
  let seed: HTMLElement;

  const card = $derived(peekLayout(width, height, docked ? 0 : undefined).card);

  async function grow(direction: 'normal' | 'reverse'): Promise<void> {
    if (!animated) return;
    const timing = {
      duration: direction === 'normal' ? OPEN_MS : CLOSE_MS,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      direction,
      fill: 'both',
    } as const;
    const box = (x: number, y: number, w: number, h: number) => ({
      left: `${x}px`,
      top: `${y}px`,
      width: `${w}px`,
      height: `${h}px`,
    });
    const animations = [
      cardElement.animate(
        [
          { ...box(origin.x - SEED / 2, origin.y - SEED / 2, SEED, SEED), opacity: 0 },
          { opacity: 1, offset: 0.15 },
          { ...box(card.x, card.y, card.width, card.height), opacity: 1 },
        ],
        timing,
      ),
      scrim.animate([{ opacity: 0 }, { opacity: 1 }], timing),
      header.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], timing),
      seed.animate([{ opacity: 1 }, { opacity: 0, offset: 0.6 }, { opacity: 0 }], timing),
    ];
    await Promise.all(animations.map((animation) => animation.finished));
    // A finished fill would pin the card to this size when the window is resized.
    if (direction === 'normal') for (const animation of animations) animation.cancel();
  }

  async function update(next: PeekState): Promise<void> {
    const first = current === null;
    current = next;
    if (next.closing) {
      await grow('reverse');
      api.send('closed');
    } else if (first) {
      await tick();
      await grow('normal');
      api.send('opened');
    }
  }

  function onKeydown(event: KeyboardEvent): void {
    if (docked || event.key !== 'Escape') return;
    event.preventDefault();
    api.send('close');
  }

  onMount(() => api.onUpdate((next) => void update(next)));
</script>

<svelte:head><title>{t('linkPeek.pageTitle')}</title></svelte:head>

<svelte:window onkeydown={onKeydown} bind:innerWidth={width} bind:innerHeight={height} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="scrim" class:docked class:waiting={!current} bind:this={scrim} onclick={() => api.send('close')}></div>
<div
  class="card"
  class:docked
  class:tinted={!!current?.tint}
  class:waiting={!current}
  style:--accent={current && accentCss(current.accent)}
  style:--frame-primary={current?.tint}
  role="dialog"
  aria-label={t('linkPeek.pageTitle')}
  style:left="{card.x}px"
  style:top="{card.y}px"
  style:width="{card.width}px"
  style:height="{card.height}px"
  bind:this={cardElement}
>
  <header style:height="{PEEK_HEADER}px" bind:this={header}>
    <IconButton
      icon="nav-back"
      label={t('toolbar.back')}
      disabled={!current?.canGoBack}
      onclick={() => api.send('back')}
    />
    <IconButton
      icon="nav-forward"
      label={t('toolbar.forward')}
      disabled={!current?.canGoForward}
      onclick={() => api.send('forward')}
    />
    <IconButton
      icon="nav-reload"
      label={t('toolbar.reload')}
      title={platformKeys(t('toolbar.reloadTitle'), IS_MAC)}
      onclick={() => api.send('reload')}
    />
    <div class="address" title={current?.url}>
      {#if docked}<span class="title">{current?.title}</span>{/if}
      <span class="url">{current ? displayHost(current.url) : ''}</span>
    </div>
    {#if !docked}
      <IconButton
        icon="split"
        label={t('window.openInSplitView')}
        disabled={!current?.canSplit}
        onclick={() => api.send('split')}
      />
    {/if}
    <IconButton
      icon={docked ? 'external' : 'expand'}
      label={t(docked ? 'linkPeek.moveToMain' : 'linkPeek.promote')}
      title={docked ? undefined : platformKeys(t('linkPeek.promoteTitle'), IS_MAC)}
      onclick={() => api.send('promote')}
    />
    <IconButton
      icon="close"
      label={t('linkPeek.close')}
      title={t('linkPeek.closeTitle')}
      onclick={() => api.send('close')}
    />
    <LoadProgress loading={current?.loading ?? false} />
  </header>
  <div class="seed" aria-hidden="true" bind:this={seed}><Icon name="link" size={36} /></div>
</div>

<style>
  :global(body) {
    background: transparent;
  }

  .scrim {
    position: fixed;
    inset: 0;
    background: rgb(255 255 255 / 0.5);
  }

  .waiting {
    visibility: hidden;
  }

  .card {
    --card: #fff;
    --hair: rgb(16 18 24 / 0.1);
    position: fixed;
    box-sizing: border-box;
    overflow: hidden;
    /* Electron rounds all four corners of a page view or none, so the card stands on the bottom edge with square ones. */
    border-radius: 12px 12px 0 0;
    background: var(--card);
    color: var(--text);
    font-family: var(--font);
    box-shadow:
      0 0 0 0.5px var(--hair),
      0 30px 80px rgb(0 0 0 / 0.35),
      0 2px 6px rgb(0 0 0 / 0.15);
  }

  .scrim.docked {
    display: none;
  }

  .card.docked {
    border-radius: 0;
    box-shadow: none;
  }

  @media (prefers-color-scheme: dark) {
    .scrim {
      background: rgb(5 5 7 / 0.55);
    }

    .card {
      --card: #1c1c1f;
      --hair: rgb(255 255 255 / 0.1);
    }
  }

  .card.tinted {
    --card: light-dark(
      color-mix(in srgb, var(--frame-primary) 4%, #fff),
      color-mix(in srgb, var(--frame-primary) 12%, #1c1c1f)
    );
  }

  header {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    box-sizing: border-box;
    padding: 0 8px;
  }

  .seed {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--text-muted);
    opacity: 0;
    pointer-events: none;
  }

  .address {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: 0 6px;
    line-height: 1.25;
  }

  .title,
  .url {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .title {
    font-size: var(--font-size);
    font-weight: 600;
  }

  .url {
    font-size: 12px;
  }

  .title + .url {
    color: var(--text-muted);
    font-size: 11px;
  }
</style>
