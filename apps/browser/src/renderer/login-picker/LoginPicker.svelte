<script lang="ts">
  import { accentCss } from '../../shared/accent';
  import { onMount, tick } from 'svelte';
  import type { LoginPickerOpen } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';

  const api = window.yalqenLoginPicker;
  const GAP = 6;
  const EDGE = 8;

  let open = $state<LoginPickerOpen | null>(null);
  let card = $state<HTMLElement>();
  let cardWidth = $state(0);
  let cardHeight = $state(0);
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);

  const position = $derived.by(() => {
    if (!open) return { left: 0, top: 0 };
    const { x, y, width, height } = open.anchor;
    const left = Math.max(EDGE, Math.min(x + width - cardWidth, viewportWidth - cardWidth - EDGE));
    const below = y + height + GAP;
    const above = y - GAP - cardHeight;
    const fitsBelow = below + cardHeight + EDGE <= viewportHeight;
    const top = fitsBelow || above < EDGE ? Math.max(EDGE, Math.min(below, viewportHeight - cardHeight - EDGE)) : above;
    return { left, top };
  });

  function choose(id: string | null): void {
    if (!open) return;
    open = null;
    api.answer(id);
  }

  function rows(): HTMLButtonElement[] {
    return [...(card?.querySelectorAll<HTMLButtonElement>('[data-row]') ?? [])];
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      choose(null);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const all = rows();
    const index = all.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    all[(index + step + all.length) % all.length]?.focus();
  }

  onMount(() =>
    api.onOpen(async (next) => {
      document.documentElement.style.setProperty('--accent', accentCss(next.accent));
      open = next;
      await tick();
      rows()[0]?.focus({ focusVisible: false });
    }),
  );
</script>

<svelte:window onkeydown={onKeydown} bind:innerWidth={viewportWidth} bind:innerHeight={viewportHeight} />

{#if open}
  <div
    class="backdrop"
    role="presentation"
    onpointerdown={(event) => event.target === event.currentTarget && choose(null)}
  >
    <div
      class={['card', open.tint && 'tinted']}
      style:--menu-tint={open.tint}
      style:left="{position.left}px"
      style:top="{position.top}px"
      bind:this={card}
      bind:offsetWidth={cardWidth}
      bind:offsetHeight={cardHeight}
      role="menu"
      aria-label={open.title}
    >
      <header><Icon name="lock" size={13} /><span>{open.title}</span></header>
      {#each open.choices as choice (choice.id)}
        <button type="button" role="menuitem" data-row onclick={() => choose(choice.id)}>
          <span class="avatar" aria-hidden="true">{(choice.username || '?').slice(0, 1).toUpperCase()}</span>
          <span class={['name', !choice.username && 'muted']}>{choice.username || open.noUsername}</span>
          <kbd aria-hidden="true">↵</kbd>
        </button>
      {/each}
      <div class="divider"></div>
      <button type="button" role="menuitem" class="manage" data-row onclick={() => api.manage()}>
        <Icon name="settings" size={14} /><span>{open.manageLabel}</span>
      </button>
    </div>
  </div>
{/if}

<style>
  :global(body) {
    background: transparent;
  }

  .backdrop {
    position: fixed;
    inset: 0;
    color: var(--text);
    font-family: var(--font);
  }

  /* Same surface, edge and rows as the sidebar menus and the confirm dialog. */
  .card {
    --menu-surface: light-dark(#f7f7f8, #26282b);
    --menu-line: light-dark(rgb(16 18 24 / 0.08), rgb(255 255 255 / 0.08));
    position: absolute;
    display: flex;
    flex-direction: column;
    width: max-content;
    min-width: 220px;
    max-width: 320px;
    max-height: calc(100vh - 16px);
    overflow: auto;
    box-sizing: border-box;
    padding: 6px;
    border-radius: 12px;
    background: var(--menu-surface);
    box-shadow:
      0 0 0 0.5px light-dark(rgb(16 18 24 / 0.16), rgb(255 255 255 / 0.16)),
      inset 0 1px 0 light-dark(rgb(255 255 255 / 0.7), rgb(255 255 255 / 0.06)),
      0 12px 32px rgb(0 0 0 / 0.28);
    animation: menu-in 120ms var(--ease-out) both;
  }

  .card.tinted {
    --menu-surface: light-dark(
      color-mix(in srgb, var(--menu-tint) 6%, #f7f7f8),
      color-mix(in srgb, var(--menu-tint) 16%, #222427)
    );
  }

  header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px 6px;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 500;
  }

  header span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  button {
    all: unset;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 36px;
    box-sizing: border-box;
    padding: 5px 8px;
    border-radius: 8px;
    font-size: 13px;
    cursor: default;
  }

  button:hover,
  button:focus {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .avatar {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: light-dark(rgb(16 18 24 / 0.07), rgb(255 255 255 / 0.08));
    font-size: 12px;
    font-weight: 600;
  }

  button:hover .avatar,
  button:focus .avatar {
    background: var(--accent);
    color: #fff;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .muted {
    color: var(--text-muted);
  }

  kbd {
    visibility: hidden;
    padding: 1px 5px;
    border-radius: 4px;
    background: light-dark(rgb(16 18 24 / 0.06), rgb(255 255 255 / 0.06));
    color: var(--text-muted);
    font: inherit;
    font-size: 11px;
  }

  button:focus kbd {
    visibility: visible;
  }

  .divider {
    flex: none;
    height: 1px;
    margin: 4px 8px;
    background: var(--menu-line);
  }

  .manage {
    gap: 8px;
    min-height: 32px;
    color: var(--text-muted);
    font-size: 12px;
  }

  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(-3px) scale(0.985);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .card {
      animation: none;
    }
  }
</style>
