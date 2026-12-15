<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { SitePromptOpen } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';

  const PANEL_WIDTH = 300;
  const EDGE = 8;
  const GAP = 6;

  const api = window.yalqenSitePrompt;

  let open = $state<SitePromptOpen | null>(null);
  let panel = $state<HTMLElement>();
  let panelHeight = $state(0);
  let brokenFavicon = $state(false);
  let viewport = $state({ width: window.innerWidth, height: window.innerHeight });

  const anchor = $derived(open?.anchor ?? { x: 0, y: 0, width: 0, height: 0 });
  const left = $derived(Math.max(EDGE, Math.min(anchor.x, viewport.width - PANEL_WIDTH - EDGE)));
  const below = $derived(anchor.y + anchor.height / 2 < viewport.height / 2);
  const top = $derived(below ? anchor.y + anchor.height + GAP : Math.max(EDGE, anchor.y - GAP - panelHeight));
  const warning = $derived(open?.badge.includes('warning') ?? false);

  function dismiss(): void {
    if (!open) return;
    open = null;
    api.dismiss();
  }

  function answer(action: string): void {
    open = null;
    api.answer(action);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(panel?.querySelectorAll<HTMLButtonElement>('.item') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
    event.preventDefault();
  }

  onMount(() =>
    api.onOpen(async (next) => {
      brokenFavicon = false;
      open = next;
      await tick();
      // Keyboard users still get the ring once they press a key; a fresh bubble should not open with one.
      panel?.querySelector<HTMLButtonElement>('.item')?.focus({ focusVisible: false });
    }),
  );
</script>

<svelte:window
  onkeydown={onKeydown}
  onresize={() => (viewport = { width: window.innerWidth, height: window.innerHeight })}
/>

{#if open}
  <div
    class="backdrop"
    role="presentation"
    onpointerdown={(event) => event.target === event.currentTarget && dismiss()}
  >
    <div
      bind:this={panel}
      bind:clientHeight={panelHeight}
      class="panel popover-surface"
      class:tinted={open.tint !== null}
      role="dialog"
      aria-labelledby="site-prompt-title"
      style:left="{left}px"
      style:top="{top}px"
      style:--menu-tint={open.tint}
    >
      <header>
        <span class="tile" class:warning>
          {#if warning}
            <Icon name="warning" size={18} />
          {:else if open.favicon && !brokenFavicon}
            <img class="favicon" src={open.favicon} alt="" onerror={() => (brokenFavicon = true)} />
            {#if open.badge[0]}<span class="badge"><Icon name={open.badge[0]} size={11} /></span>{/if}
          {:else}
            <Icon name={open.badge[0] ?? 'globe'} size={18} />
          {/if}
        </span>
        <div class="heading">
          <h1 id="site-prompt-title">{open.title}</h1>
          {#if open.detail}<p>{open.detail}</p>{/if}
        </div>
      </header>
      <div class="divider"></div>
      {#each open.actions as action, index (action.id)}
        <button type="button" class="item menu-item" class:default={index === 0} onclick={() => answer(action.id)}>
          <span class="icon"><Icon name={action.icon} /></span>
          <span class="label">{action.label}</span>
        </button>
      {/each}
      {#if open.settingsLabel}
        <div class="divider"></div>
        <button type="button" class="item menu-item" onclick={() => api.openSettings()}>
          <span class="icon"><Icon name="sliders" /></span>
          <span class="label">{open.settingsLabel}</span>
          <span class="trail"><Icon name="forward" size={14} /></span>
        </button>
      {/if}
    </div>
  </div>
{/if}

<style>
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 8px 8px;
  }

  .tile {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 9px;
    background: var(--menu-hover);
  }

  .tile.warning {
    color: var(--warn);
  }

  .badge {
    position: absolute;
    right: -4px;
    bottom: -4px;
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    border-radius: var(--radius-round);
    background: light-dark(#e6e6e9, #3a3d42);
    box-shadow: 0 0 0 2px var(--menu-surface);
  }

  .heading {
    min-width: 0;
  }

  h1 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    line-height: 16px;
    overflow-wrap: anywhere;
    text-wrap: pretty;
  }

  p {
    margin: 2px 0 0;
    color: var(--text-muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .favicon {
    width: 20px;
    height: 20px;
    border-radius: 5px;
  }

  .item.default .icon {
    color: var(--accent);
  }
</style>
