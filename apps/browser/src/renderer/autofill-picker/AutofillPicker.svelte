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
    class="card popover-surface"
    style:--field-width="{open.width}px"
    bind:this={card}
    role="listbox"
    aria-label={open.title}
  >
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
      </button>
    {:else}
      <p class="empty">{open.emptyLabel}</p>
    {/each}
    {#if open.manageLabel}
      <div class="divider"></div>
      <button type="button" class="manage" onclick={() => open && api.manage(open.token)}>
        <span>{open.manageLabel}</span><Icon name="forward" size={14} />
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

  /* As wide as the field; a narrow field gets a readable list and a very wide one a compact list. */
  .card {
    display: flex;
    flex-direction: column;
    width: max-content;
    min-width: clamp(220px, var(--field-width), 480px);
    max-width: max(320px, min(var(--field-width), 480px));
    max-height: 360px;
    overflow: auto;
    box-sizing: border-box;
    padding: 6px;
    border-radius: var(--radius-xl);
    color: var(--text);
    font-family: var(--font);
    box-shadow:
      var(--popover-edge),
      var(--popover-sheen),
      0 6px 14px rgb(0 0 0 / 0.22);
    animation: menu-in 110ms var(--ease-out) both;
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
    background: var(--menu-hover);
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: var(--radius-sm);
    background: light-dark(rgb(16 18 24 / 0.07), rgb(255 255 255 / 0.08));
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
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
    justify-content: space-between;
    min-height: 32px;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  .manage:hover {
    background: var(--menu-hover);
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
