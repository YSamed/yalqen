<script lang="ts" module>
  export type SidebarFlyout = 'history' | 'bookmarks';
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { displayHost } from '../../shared/hosts';
  import { t } from '../../shared/i18n';
  import {
    MAX_SIDEBAR_FOOTER_ITEMS,
    type CommandBarAction,
    type SidebarFooterItem,
    type SidebarMenu,
  } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';
  import ChatsMenu from './ChatsMenu.svelte';
  import DownloadsMenu from './DownloadsMenu.svelte';
  import ExtensionsMenu from './ExtensionsMenu.svelte';
  import TabsMenu from './TabsMenu.svelte';

  const PANEL_WIDTH = 334;
  const MAX_HEIGHT = 522;
  const EDGE = 8;
  const GAP = 6;
  const FLYOUT_WIDTH = 334;
  const FLYOUT_PADDING = 6;
  const FLYOUT_OVERLAP = 2;

  let { menu, zoom, onaction }: { menu: SidebarMenu; zoom: number; onaction: (action: CommandBarAction) => void } =
    $props();
  let query = $state('');
  let input: HTMLInputElement | undefined = $state();
  let body: HTMLElement | undefined = $state();
  let viewport = $state({ width: window.innerWidth, height: window.innerHeight });
  let flyout = $state<{ kind: SidebarFlyout; top: number } | null>(null);
  let flyoutHeight = $state(0);
  let brokenIcons: Record<string, true> = $state({});
  let draggingItem = $state<SidebarFooterItem | null>(null);
  let dropSlot = $state<number | null>(null);
  let draggingExtension = $state<string | null>(null);
  let overPins = $state(false);

  // The menu opens from a footer button, and all of them are equally wide.
  const slotWidth = $derived(menu.anchor.width);
  const footerSlots = Array.from({ length: MAX_SIDEBAR_FOOTER_ITEMS }, (_, index) => index);

  function slotAt(event: DragEvent): number {
    const x = event.clientX - (menu.footer?.rect.x ?? 0);
    return Math.max(0, Math.min(MAX_SIDEBAR_FOOTER_ITEMS - 1, Math.floor(x / slotWidth)));
  }

  function dropOnFooter(event: DragEvent): void {
    event.preventDefault();
    const item = draggingItem;
    draggingItem = null;
    dropSlot = null;
    if (item) onaction({ type: 'place-footer-item', item, index: slotAt(event) });
  }

  function dropOnPins(event: DragEvent): void {
    event.preventDefault();
    const id = draggingExtension;
    draggingExtension = null;
    if (id) onaction({ type: 'pin-extension', id });
  }

  // The tabs menu leaves room for its flyout up front, so the panel never jumps while a row is hovered.
  const reserved = $derived(menu.kind === 'tabs' ? PANEL_WIDTH + FLYOUT_WIDTH - FLYOUT_OVERLAP : PANEL_WIDTH);
  const left = $derived(Math.max(EDGE, Math.min(menu.anchor.x, viewport.width - reserved - EDGE)));
  // Footer buttons open the menu upward; toolbar buttons at the top open it downward.
  const below = $derived(menu.anchor.y + menu.anchor.height / 2 < viewport.height / 2);
  const top = $derived(menu.anchor.y + menu.anchor.height + GAP);
  const bottom = $derived(viewport.height - menu.anchor.y + GAP);
  const maxHeight = $derived(Math.min(MAX_HEIGHT, below ? viewport.height - top - EDGE : menu.anchor.y - GAP - EDGE));

  const flyoutLinks = $derived(flyout ? menu[flyout.kind] : []);
  const flyoutLeft = $derived(
    left + reserved + EDGE <= viewport.width
      ? left + PANEL_WIDTH - FLYOUT_OVERLAP
      : Math.max(EDGE, left - FLYOUT_WIDTH + FLYOUT_OVERLAP),
  );
  const flyoutTop = $derived(
    flyout ? Math.max(EDGE, Math.min(flyout.top - FLYOUT_PADDING, viewport.height - flyoutHeight - EDGE)) : 0,
  );

  function openFlyout(kind: SidebarFlyout | null, row?: HTMLElement): void {
    flyout = kind && row ? { kind, top: row.getBoundingClientRect().top } : null;
  }

  $effect(() => {
    void menu;
    flyout = null;
    query = '';
    void tick().then(() => input?.focus());
  });

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    body?.querySelector<HTMLButtonElement>('.item')?.click();
  }
</script>

<svelte:window onresize={() => (viewport = { width: window.innerWidth, height: window.innerHeight })} />

<div class="backdrop">
  <div
    class="panel popover-surface"
    class:tinted={menu.tint !== null}
    class:away={draggingExtension !== null}
    role="dialog"
    aria-label={menu.kind === 'chats'
      ? t('sidebarMenu.chats')
      : menu.kind === 'spaces'
        ? t('spaces.switcher')
        : menu.kind === 'downloads'
          ? t('toolbar.downloads')
          : menu.kind === 'extensions'
            ? t('toolbar.extensions')
            : t('sidebarMenu.more')}
    style:left="{left}px"
    style:top={below ? `${top}px` : null}
    style:bottom={below ? null : `${bottom}px`}
    style:max-height="{maxHeight}px"
    style:--menu-tint={menu.tint}
  >
    <label class="search">
      <Icon name="search" size={16} />
      <input
        bind:this={input}
        bind:value={query}
        type="text"
        spellcheck="false"
        autocomplete="off"
        placeholder={t('sidebarMenu.search')}
        onkeydown={onKeydown}
      />
    </label>
    <div class="body" bind:this={body}>
      {#if menu.kind === 'chats'}
        <ChatsMenu chats={menu.chats} {query} {onaction} />
      {:else if menu.kind === 'downloads'}
        <DownloadsMenu {menu} {query} {onaction} />
      {:else if menu.kind === 'extensions'}
        <ExtensionsMenu
          {menu}
          {query}
          {onaction}
          ondragextension={(id) => {
            draggingExtension = id;
            overPins = false;
          }}
        />
      {:else}
        <TabsMenu
          {menu}
          {zoom}
          {query}
          flyout={flyout?.kind ?? null}
          {onaction}
          onflyout={openFlyout}
          ondragitem={(item) => {
            draggingItem = item;
            if (item) flyout = null;
          }}
        />
      {/if}
    </div>
  </div>
  {#if flyout && !query.trim()}
    <div
      bind:clientHeight={flyoutHeight}
      class="panel flyout popover-surface"
      class:tinted={menu.tint !== null}
      role="menu"
      aria-label={flyout.kind === 'history' ? t('toolbar.history') : t('toolbar.bookmarks')}
      style:left="{flyoutLeft}px"
      style:top="{flyoutTop}px"
      style:max-height="{viewport.height - EDGE * 2}px"
      style:--menu-tint={menu.tint}
    >
      <div class="body">
        {#each flyoutLinks as link (link.url)}
          <button
            type="button"
            class="item menu-item"
            role="menuitem"
            onclick={() => onaction({ type: 'open-link', url: link.url })}
          >
            <span class="icon">
              {#if link.faviconUrl && !brokenIcons[link.faviconUrl]}
                <img src={link.faviconUrl} alt="" onerror={() => (brokenIcons[link.faviconUrl!] = true)} />
              {:else}
                <Icon name="globe" />
              {/if}
            </span>
            <span class="label">{link.title || displayHost(link.url)}</span>
          </button>
        {/each}
        {#if flyoutLinks.length > 0}<div class="divider"></div>{/if}
        <button
          type="button"
          class="item menu-item"
          role="menuitem"
          onclick={() => onaction({ type: 'sidebar-command', command: flyout!.kind })}
        >
          <span class="icon"><Icon name={flyout.kind === 'history' ? 'history' : 'bookmarks'} /></span>
          <span class="label">
            {flyout.kind === 'history' ? t('sidebarMenu.showAllHistory') : t('sidebarMenu.showAllBookmarks')}
          </span>
        </button>
      </div>
    </div>
  {/if}
  {#if draggingItem && menu.footer}
    <div
      class="footer-drop"
      role="region"
      aria-label={t('sidebarMenu.footerTools')}
      style:left="{menu.footer.rect.x}px"
      style:top="{menu.footer.rect.y}px"
      style:width="{slotWidth * MAX_SIDEBAR_FOOTER_ITEMS}px"
      style:height="{menu.footer.rect.height}px"
      ondragover={(event) => {
        event.preventDefault();
        dropSlot = slotAt(event);
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      }}
      ondragleave={() => (dropSlot = null)}
      ondrop={dropOnFooter}
    >
      {#each footerSlots as slot (slot)}
        <span class="slot" class:active={dropSlot === slot}></span>
      {/each}
    </div>
  {/if}
  {#if draggingExtension && menu.footer}
    <div
      class="footer-drop pins-drop popover-surface"
      class:tinted={menu.tint !== null}
      class:active={overPins}
      role="region"
      aria-label={t('extensions.pinToSidebar')}
      style:left="{menu.footer.rect.x}px"
      style:top="{menu.footer.rect.y}px"
      style:width="{menu.footer.rect.width}px"
      style:height="{menu.footer.rect.height}px"
      style:--menu-tint={menu.tint}
      ondragover={(event) => {
        event.preventDefault();
        overPins = true;
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      }}
      ondragleave={() => (overPins = false)}
      ondrop={dropOnPins}
    >
      {t('extensions.pinToSidebar')}
    </div>
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
  }

  .panel {
    position: absolute;
    display: flex;
    flex-direction: column;
    width: 334px;
    overflow: hidden;
    border-radius: var(--radius-2xl);
    color: var(--text);
    animation: menu-in 140ms var(--ease-out);
  }

  /* Fades instead of leaving at once: the drag image is taken from a row in this panel. */
  .panel.away {
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-out);
  }

  .search {
    display: flex;
    flex: none;
    align-items: center;
    gap: 10px;
    height: 50px;
    padding: 0 18px;
    color: var(--text-muted);
  }

  .search input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: var(--text-2xl);
    user-select: text;
  }

  .search input::placeholder {
    color: var(--text-muted);
  }

  .body {
    min-height: 0;
    padding: 0 6px 6px;
    overflow-y: auto;
  }

  .flyout {
    width: 334px;
  }

  .flyout .body {
    padding-top: 6px;
  }

  .body :global(.heading) {
    margin: 8px 10px 4px;
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }

  .body :global(.item) {
    font-size: var(--text-lg);
  }

  .body :global(.item:is(:hover, :focus-visible, .open)) {
    outline: none;
    background: var(--menu-hover);
  }

  .body :global(.label) {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .body :global(.trail) {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    color: var(--text-muted);
    font-size: var(--text-md);
    font-weight: var(--weight-regular);
  }

  .body :global(.icon) {
    display: grid;
    flex: none;
    place-items: center;
    width: 16px;
    height: 16px;
    color: var(--text-muted);
  }

  .body :global(.icon img) {
    width: 16px;
    height: 16px;
    border-radius: var(--radius-xs);
  }

  .body :global(.divider) {
    height: 1px;
    margin: 6px 10px;
    background: var(--menu-line);
  }

  .body :global(.empty) {
    margin: 8px 10px 12px;
    color: var(--text-muted);
    font-size: var(--text-md);
  }

  @keyframes menu-in {
    from {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .panel {
      animation: none;
    }
  }

  .footer-drop {
    position: fixed;
    display: flex;
    border-radius: var(--radius-lg);
    outline: 1.5px dashed color-mix(in srgb, var(--text) 35%, transparent);
    outline-offset: -1.5px;
    background: var(--menu-hover);
  }

  .pins-drop {
    align-items: center;
    justify-content: center;
    padding: 0 8px;
    /* Opaque, because the sidebar's own buttons lie under it. */
    background: var(--menu-surface);
    color: var(--text);
    font-size: var(--text-md);
    text-align: center;
  }

  .pins-drop.active {
    background: color-mix(in srgb, var(--text) 16%, var(--menu-surface));
  }

  .slot {
    flex: 1;
    margin: 4px;
    border-radius: var(--radius-md);
  }

  .slot.active {
    background: color-mix(in srgb, var(--text) 16%, transparent);
  }
</style>
