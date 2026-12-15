<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { AutofillPickerOpen, PickerItem, PickerKey } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';

  const api = window.yalqenAutofillPicker;

  let open = $state<AutofillPickerOpen | null>(null);
  let filter = $state('');
  let active = $state(-1);
  let card = $state<HTMLElement>();

  const items = $derived.by(() => {
    if (!open) return [];
    const text = open.filter === undefined ? '' : filter.trim().toLowerCase();
    return text ? open.items.filter((item) => item.title.toLowerCase().includes(text)) : open.items;
  });
  const empty = $derived(items.length === 0 && !open?.emptyLabel);

  function initial(item: PickerItem): string {
    return item.muted ? '?' : (item.title.trim() || '?').slice(0, 1).toUpperCase();
  }

  function choose(id: string | null): void {
    if (!open) return;
    api.answer(open.token, id);
    open = null;
  }

  function onKey(key: PickerKey): void {
    if (!open) return;
    if (key === 'Escape' || key === 'Enter') {
      choose(key === 'Enter' ? (items[active]?.id ?? null) : null);
      return;
    }
    if (!items.length) return;
    const step = key === 'ArrowDown' ? 1 : -1;
    active = active < 0 && step < 0 ? items.length - 1 : (active + step + items.length) % items.length;
    if (open.focus) void focusActive();
  }

  async function focusActive(): Promise<void> {
    await tick();
    card?.querySelectorAll<HTMLButtonElement>('[role="option"]')[active]?.focus({ focusVisible: false });
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!open?.focus || !['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    onKey(event.key as PickerKey);
  }

  onMount(() => {
    const offs = [
      api.onOpen((next) => {
        document.documentElement.style.setProperty('--accent', next.accent);
        filter = next.filter ?? '';
        active = next.focus ? 0 : -1;
        open = next;
        if (next.focus) void focusActive();
      }),
      api.onKey(onKey),
      api.onFilter((text) => {
        filter = text;
        active = -1;
      }),
    ];
    return () => offs.forEach((off) => off());
  });

  // A hidden view runs no ResizeObserver callbacks, so the first size is read directly after each change.
  $effect(() => {
    const token = open?.token;
    // Read so a filter change measures again.
    void items.length;
    if (token === undefined) return;
    if (empty || !card) {
      api.size(token, 0, 0);
      return;
    }
    const target = card;
    api.size(token, target.offsetWidth, target.offsetHeight);
    const observer = new ResizeObserver(() => api.size(token, target.offsetWidth, target.offsetHeight));
    observer.observe(target);
    return () => observer.disconnect();
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#if open && !empty}
  <div
    class={['card', open.tint && 'tinted']}
    style:--menu-tint={open.tint}
    bind:this={card}
    role="listbox"
    aria-label={open.title}
  >
    <header><Icon name="lock" size={13} /><span>{open.title}</span></header>
    {#each items as item, index (item.id)}
      <button
        type="button"
        role="option"
        aria-selected={index === active}
        class:active={index === active}
        onpointerenter={() => (active = index)}
        onclick={() => choose(item.id)}
      >
        <span class="badge" aria-hidden="true">
          {#if item.icon}<Icon name={item.icon} size={14} />{:else}{initial(item)}{/if}
        </span>
        <span class="text">
          <span class={['title', item.muted && 'muted']}>{item.title}</span>
          {#if item.detail}<span class="detail">{item.detail}</span>{/if}
        </span>
        <kbd aria-hidden="true">↵</kbd>
      </button>
    {:else}
      <p class="empty">{open.emptyLabel}</p>
    {/each}
    {#if open.manageLabel}
      <div class="divider"></div>
      <button type="button" class="manage" onclick={() => open && api.manage(open.token)}>
        <Icon name="settings" size={14} /><span>{open.manageLabel}</span>
      </button>
    {/if}
  </div>
{/if}

<style>
  :global(body) {
    margin: 0;
    padding: 16px;
    background: transparent;
    overflow: hidden;
  }

  /* Same surface, edge and rows as the sidebar menus and the confirm dialog. */
  .card {
    --menu-surface: light-dark(#f7f7f8, #26282b);
    --menu-line: light-dark(rgb(16 18 24 / 0.08), rgb(255 255 255 / 0.08));
    display: flex;
    flex-direction: column;
    width: max-content;
    min-width: 220px;
    max-width: 320px;
    max-height: 360px;
    overflow: auto;
    box-sizing: border-box;
    padding: 6px;
    border-radius: var(--radius-xl);
    background: var(--menu-surface);
    color: var(--text);
    font-family: var(--font);
    box-shadow:
      0 0 0 0.5px light-dark(rgb(16 18 24 / 0.16), rgb(255 255 255 / 0.16)),
      inset 0 1px 0 light-dark(rgb(255 255 255 / 0.7), rgb(255 255 255 / 0.06)),
      0 6px 14px rgb(0 0 0 / 0.22);
    animation: menu-in 110ms var(--ease-out) both;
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
    padding: 6px 8px;
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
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
    border-radius: var(--radius-md);
    font-size: var(--text-md);
    cursor: default;
  }

  button.active {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: var(--radius-round);
    background: light-dark(rgb(16 18 24 / 0.07), rgb(255 255 255 / 0.08));
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
  }

  button.active .badge {
    background: var(--accent);
    color: #fff;
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .title,
  .detail {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .detail,
  .muted {
    color: var(--text-muted);
  }

  .detail {
    font-size: var(--text-xs);
  }

  kbd {
    visibility: hidden;
    padding: 1px 5px;
    border-radius: var(--radius-xs);
    background: light-dark(rgb(16 18 24 / 0.06), rgb(255 255 255 / 0.06));
    color: var(--text-muted);
    font: inherit;
    font-size: var(--text-xs);
  }

  button.active kbd {
    visibility: visible;
  }

  .empty {
    margin: 0;
    padding: 8px;
    color: var(--text-muted);
    font-size: var(--text-sm);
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
    font-size: var(--text-sm);
  }

  .manage:hover {
    background: light-dark(rgb(16 18 24 / 0.05), rgb(255 255 255 / 0.06));
  }

  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(-3px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .card {
      animation: none;
    }
  }
</style>
