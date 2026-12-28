<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { displayHost } from '../../shared/hosts';
  import {
    PEEK_HEADER,
    peekLayout,
    resizePeek,
    type PeekBox,
    type PeekEdge,
    type PeekFrame,
  } from '../../shared/link-peek';
  import type { PeekState } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { platformKeys } from '../../shared/tooltip';
  import { IS_MAC } from '../platform';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { anchorRect } from '../window/anchor';
  import LoadProgress from '../window/LoadProgress.svelte';

  const OPEN_MS = 260;
  const CLOSE_MS = 180;
  const SEED = 72;
  const SIZE_KEY = 'yalqen:peek-size';
  const EDGES: PeekEdge[] = ['w', 'e', 's', 'sw', 'se'];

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

  let frame = $state.raw<PeekFrame>({ x: 0, y: 0, ...(docked ? {} : savedSize()) });
  let opened = $state(false);
  let grab: { x: number; y: number; card: PeekBox; frame: PeekFrame; edge: PeekEdge | null } | null = null;

  const inset = docked ? 0 : undefined;
  const card = $derived(peekLayout(width, height, inset, frame).card);

  function savedSize(): Pick<PeekFrame, 'width' | 'height'> {
    try {
      const { width, height } = JSON.parse(localStorage.getItem(SIZE_KEY) ?? '{}');
      return {
        width: Number.isFinite(width) ? width : undefined,
        height: Number.isFinite(height) ? height : undefined,
      };
    } catch {
      return {};
    }
  }

  function saveSize(): void {
    try {
      localStorage.setItem(SIZE_KEY, JSON.stringify({ width: frame.width, height: frame.height }));
    } catch {}
  }

  function setFrame(next: PeekFrame): void {
    frame = next;
    api.setFrame(next);
  }

  function startDrag(event: PointerEvent & { currentTarget: HTMLElement }, edge: PeekEdge | null): void {
    if (docked || event.button !== 0 || (!edge && (event.target as Element).closest('button'))) return;
    grab = { x: event.clientX, y: event.clientY, card, frame, edge };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function drag(event: PointerEvent): void {
    if (!grab) return;
    const by = { x: event.clientX - grab.x, y: event.clientY - grab.y };
    if (grab.edge) {
      setFrame(resizePeek(grab.frame, grab.card, grab.edge, by, { width, height }));
      return;
    }
    const home = peekLayout(width, height, inset, { ...grab.frame, x: 0, y: 0 }).card;
    setFrame({ ...grab.frame, x: grab.card.x - home.x + by.x, y: grab.card.y - home.y + by.y });
  }

  function endDrag(): void {
    if (grab?.edge) saveSize();
    grab = null;
  }

  function resizeByKeyboard(event: KeyboardEvent, edge: PeekEdge): void {
    const step = event.shiftKey ? 40 : 10;
    const by = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    }[event.key];
    if (!by) return;
    event.preventDefault();
    setFrame(resizePeek(frame, card, edge, by, { width, height }));
    saveSize();
  }

  function resetFrame(): void {
    setFrame({ x: 0, y: 0 });
    saveSize();
  }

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
      opened = false;
      await grow('reverse');
      api.send('closed');
    } else if (first) {
      await tick();
      await grow('normal');
      opened = true;
      api.send('opened');
    }
  }

  function onKeydown(event: KeyboardEvent): void {
    if (docked || event.key !== 'Escape') return;
    event.preventDefault();
    api.send('close');
  }

  onMount(() => {
    if (!docked) api.setFrame(frame);
    return api.onUpdate((next) => void update(next));
  });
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
  style:--accent={current && current.accent}
  style:--frame-primary={current?.tint}
  role="dialog"
  aria-label={t('linkPeek.pageTitle')}
  style:left="{card.x}px"
  style:top="{card.y}px"
  style:width="{card.width}px"
  style:height="{card.height}px"
  bind:this={cardElement}
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <header
    class:titlebar={docked && IS_MAC}
    style:height="{PEEK_HEADER}px"
    bind:this={header}
    onpointerdown={(event) => startDrag(event, null)}
    onpointermove={drag}
    onlostpointercapture={endDrag}
  >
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
    {#if current?.hasExtensions}
      <IconButton
        icon="extensions"
        label={t('toolbar.extensions')}
        aria-haspopup="menu"
        onclick={(event) => api.openExtensions(anchorRect(event.currentTarget))}
      />
    {/if}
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
{#if opened && !docked}
  {#each EDGES as edge (edge)}
    <button
      type="button"
      class="resize {edge}"
      style:--accent={current && current.accent}
      style:--left="{card.x}px"
      style:--top="{card.y}px"
      style:--width="{card.width}px"
      style:--height="{card.height}px"
      tabindex={edge.length > 1 ? -1 : 0}
      aria-label={t('linkPeek.resize')}
      onpointerdown={(event) => startDrag(event, edge)}
      onpointermove={drag}
      onlostpointercapture={endDrag}
      ondblclick={resetFrame}
      onkeydown={(event) => resizeByKeyboard(event, edge)}
    ></button>
  {/each}
{/if}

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
    /* Electron rounds all four corners of a page view or none, so the card keeps square bottom corners. */
    border-radius: 12px 12px 0 0;
    background: var(--card);
    color: var(--text);
    font-family: var(--font);
    box-shadow:
      0 0 0 0.5px var(--hair),
      0 30px 80px rgb(0 0 0 / 0.35),
      0 2px 6px rgb(0 0 0 / 0.15);
  }

  /* The page view covers the card, so the grips sit in the margin around it. */
  .resize {
    position: fixed;
    top: var(--top);
    left: calc(var(--left) - 8px);
    width: 8px;
    height: var(--height);
    padding: 0;
    border: 0;
    background: transparent;
    cursor: ew-resize;
  }

  .resize:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -3px;
  }

  .resize.e {
    left: calc(var(--left) + var(--width));
  }

  .resize.s {
    top: calc(var(--top) + var(--height));
    left: var(--left);
    width: var(--width);
    height: 8px;
    cursor: ns-resize;
  }

  .resize.sw,
  .resize.se {
    top: calc(var(--top) + var(--height) - 12px);
    height: 20px;
    cursor: nesw-resize;
  }

  .resize.se {
    left: calc(var(--left) + var(--width));
    cursor: nwse-resize;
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
    user-select: none;
  }

  header.titlebar {
    padding-left: 78px;
    -webkit-app-region: drag;
  }

  .card:not(.docked) header {
    cursor: grab;
  }

  .card:not(.docked) header:active {
    cursor: grabbing;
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
    font-weight: var(--weight-semibold);
  }

  .url {
    font-size: var(--text-sm);
  }

  .title + .url {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
</style>
