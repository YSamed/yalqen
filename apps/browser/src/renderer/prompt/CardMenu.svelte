<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { CardMenuOpen, CardMenuRow } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';

  const PANEL_WIDTH = 320;
  const EDGE = 8;
  const GAP = 6;

  const api = window.yalqenSitePrompt;

  let open = $state<CardMenuOpen | null>(null);
  let trail = $state<CardMenuRow[]>([]);
  let panel = $state<HTMLElement>();
  let panelHeight = $state(0);
  let viewport = $state({ width: window.innerWidth, height: window.innerHeight });

  const anchor = $derived(open?.anchor ?? { x: 0, y: 0, width: 0, height: 0 });
  // Anchors on the right half open leftward from their right edge, like the toolbar buttons they hang from.
  const start = $derived(
    anchor.x + anchor.width / 2 > viewport.width / 2 ? anchor.x + anchor.width - PANEL_WIDTH : anchor.x,
  );
  const left = $derived(Math.max(EDGE, Math.min(start, viewport.width - PANEL_WIDTH - EDGE)));
  const below = $derived(anchor.y + anchor.height / 2 < viewport.height / 2);
  const top = $derived(below ? anchor.y + anchor.height + GAP : Math.max(EDGE, anchor.y - GAP - panelHeight));
  const page = $derived(trail.at(-1));
  const rows = $derived(page?.items ?? open?.items ?? []);

  async function focusFirst(): Promise<void> {
    await tick();
    panel?.querySelector<HTMLButtonElement>('.item:not(:disabled)')?.focus({ focusVisible: false });
  }

  function dismiss(): void {
    if (!open) return;
    open = null;
    api.dismiss();
  }

  function choose(row: CardMenuRow): void {
    if (row.type === 'submenu') {
      trail = [...trail, row];
      void focusFirst();
      return;
    }
    open = null;
    api.pick(row.id);
  }

  function back(): void {
    trail = trail.slice(0, -1);
    void focusFirst();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key === 'Escape' || (event.key === 'ArrowLeft' && page)) {
      event.preventDefault();
      if (page) back();
      else dismiss();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(panel?.querySelectorAll<HTMLButtonElement>('.item:not(:disabled)') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
    event.preventDefault();
  }

  onMount(() =>
    api.onMenu((next) => {
      trail = [];
      open = next;
      void focusFirst();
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
      role="menu"
      style:width="{PANEL_WIDTH}px"
      style:left="{left}px"
      style:top="{top}px"
      style:--menu-tint={open.tint}
    >
      {#if page}
        <button type="button" class="item menu-item back" onclick={back}>
          <span class="icon"><Icon name="back" /></span>
          <span class="label">{page.label}</span>
        </button>
        <div class="divider"></div>
      {/if}
      {#each rows as row, index (row.id)}
        {#if row.type === 'separator'}
          {#if index > 0 && index < rows.length - 1}<div class="divider"></div>{/if}
        {:else if !row.enabled && row.type === 'normal'}
          <div class="info" class:head={!page && index === 0}>{row.label}</div>
        {:else}
          <button
            type="button"
            class="item menu-item"
            role={row.type === 'checkbox' ? 'menuitemcheckbox' : row.type === 'radio' ? 'menuitemradio' : 'menuitem'}
            aria-checked={row.type === 'checkbox' || row.type === 'radio' ? row.checked === true : undefined}
            disabled={!row.enabled}
            onclick={() => choose(row)}
          >
            <span class="label">{row.label}</span>
            {#if row.checked}<span class="trail check"><Icon name="check" /></span>{/if}
            {#if row.type === 'submenu'}<span class="trail"><Icon name="forward" size={14} /></span>{/if}
          </button>
        {/if}
      {/each}
    </div>
  </div>
{/if}

<style>
  .panel {
    padding-top: 6px;
  }

  .info {
    padding: 6px 10px;
    color: var(--text-muted);
    font-size: var(--text-sm);
    line-height: 16px;
    overflow-wrap: anywhere;
  }

  .info.head {
    color: var(--text);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .item:disabled {
    background: transparent;
    color: var(--text-muted);
  }

  .check {
    color: var(--accent);
  }

  .back .label {
    font-weight: var(--weight-semibold);
  }
</style>
