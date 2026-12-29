<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { TabSnapshot } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';

  // The pane a dragged tab would open in, shown while the page beside it makes room.
  let {
    tab,
    side,
    x,
    width,
    top,
    element = $bindable(),
  }: {
    tab: TabSnapshot | null;
    side: 'left' | 'right';
    x: number;
    width: number;
    top?: string;
    element?: HTMLElement;
  } = $props();

  let brokenIcon: string | null = $state(null);

  function settle(_node: Element, { duration }: { duration: number }) {
    return {
      duration: prefersReducedMotion.current ? 0 : duration,
      easing: cubicOut,
      css: (t: number) => `opacity: ${t}; transform: scale(${0.95 + 0.05 * t})`,
    };
  }
</script>

<div
  bind:this={element}
  class="split-drop"
  class:left={side === 'left'}
  style:left="{x}px"
  style:width="{width}px"
  style:top
  aria-hidden="true"
  in:settle|global={{ duration: 260 }}
  out:settle|global={{ duration: 160 }}
>
  {#if tab}
    <span class="tile">
      {#if tab.faviconUrl && tab.faviconUrl !== brokenIcon}
        <img src={tab.faviconUrl} alt="" width="24" height="24" onerror={() => (brokenIcon = tab.faviconUrl)} />
      {:else}
        <Icon name="globe" size={24} />
      {/if}
    </span>
    <span class="name">{tab.title}</span>
  {/if}
</div>

<style>
  .split-drop {
    position: fixed;
    top: var(--card-top);
    bottom: 7px;
    z-index: var(--z-raised);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-6);
    border-radius: var(--radius-xl);
    background:
      linear-gradient(
        color-mix(in srgb, var(--accent) 22%, transparent),
        color-mix(in srgb, var(--accent) 10%, transparent)
      ),
      color-mix(in srgb, var(--page) 72%, transparent);
    box-shadow:
      inset 0 0 0 1.5px color-mix(in srgb, color-mix(in srgb, var(--accent) 75%, var(--text)) 60%, transparent),
      inset 0 0 48px color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--text);
    pointer-events: none;
    transition:
      left var(--pane-glide),
      width var(--pane-glide);
  }

  .tile {
    display: grid;
    place-items: center;
    width: 52px;
    height: 52px;
    border-radius: var(--radius-2xl);
    background: var(--popover-surface);
    box-shadow:
      var(--popover-edge),
      0 8px 24px rgb(0 0 0 / 0.16);
  }

  .tile img {
    border-radius: var(--radius-sm);
  }

  .name {
    max-width: min(70%, 280px);
    overflow: hidden;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
