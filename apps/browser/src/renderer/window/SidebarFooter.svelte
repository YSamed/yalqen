<script lang="ts">
  import type { DownloadsSummary, ProfileKind, SidebarFooterItem, SidebarMenuKind, TabId } from '../../shared/types';
  import { placeSidebarFooterItem } from '../../shared/types';
  import type { SpaceView } from '../../shared/workspaces';
  import { t } from '../../shared/i18n';
  import Icon from '../ui/Icon.svelte';
  import { anchorRect } from './anchor';
  import { footerButton } from './footer-buttons';
  import { splitExtensionPins, type PinnedExtensionView } from '../../shared/extension-pins';

  let {
    profile,
    spaces,
    activeSpaceId,
    footerItems,
    activeTabId,
    downloads,
    cleanableTabs,
    pinnedExtensions = [],
  }: {
    profile: ProfileKind;
    spaces: SpaceView[];
    activeSpaceId: string;
    footerItems: SidebarFooterItem[];
    pinnedExtensions?: PinnedExtensionView[];
    activeTabId: TabId | null;
    downloads: DownloadsSummary;
    cleanableTabs: number;
  } = $props();

  const send = window.yalqen.send;
  const activeSpace = $derived(spaces.find((space) => space.id === activeSpaceId));
  let moreButton: HTMLButtonElement | undefined = $state();

  // Each finished download plays a short check on the downloads button, so even an instant one is noticed.
  let doneKey = $state(0);
  let seenCompleted: number | null = null;
  $effect(() => {
    const completed = downloads.completed;
    if (seenCompleted !== null && completed > seenCompleted) doneKey++;
    seenCompleted = completed;
  });

  function openSidebarMenu(kind: SidebarMenuKind, from: HTMLElement | undefined = moreButton): void {
    if (!from) return;
    send({
      type: 'open-sidebar-menu',
      kind,
      anchor: anchorRect(from),
      ...(footerTools && row ? { footer: anchorRect(row) } : {}),
    });
  }

  const FOOTER_ITEM_TYPE = 'application/x-yalqen-footer-item';
  const SLOT_WIDTH = 35;
  const MIN_SLOT_WIDTH = 28;
  let footerTools: HTMLElement | undefined = $state();
  // Shows the new order at once instead of waiting for the main process to echo it back.
  let shown = $derived(footerItems);
  let dragged = $state<SidebarFooterItem | null>(null);
  // null while the pointer is outside the footer, where letting go takes the button off.
  let dropSlot = $state<number | null>(null);
  let settling = $state(false);

  const visible = $derived(shown.filter((item) => item !== 'spaces' || spaces.length > 0));
  // The footer buttons, the pinned extensions and the more button share one row and get narrower to fit.
  let row: HTMLElement | undefined = $state();
  let rowWidth = $state(0);
  const extensionPins = $derived(
    splitExtensionPins(pinnedExtensions, Math.floor(rowWidth / MIN_SLOT_WIDTH) - visible.length - 1),
  );
  const slotWidth = $derived.by(() => {
    const pins = extensionPins.shown.length + (extensionPins.overflow.length > 0 ? 1 : 0);
    return rowWidth > 0 ? Math.min(SLOT_WIDTH, rowWidth / (visible.length + pins + 1)) : SLOT_WIDTH;
  });
  const preview = $derived(
    !dragged
      ? visible
      : dropSlot === null
        ? visible.filter((item) => item !== dragged)
        : placeSidebarFooterItem(visible, dragged, dropSlot),
  );

  function shift(item: SidebarFooterItem, index: number): string | undefined {
    const at = preview.indexOf(item);
    return at < 0 || at === index ? undefined : `${(at - index) * slotWidth}px 0`;
  }

  function footerSlot(event: DragEvent): number {
    const left = footerTools?.getBoundingClientRect().left ?? 0;
    return Math.max(0, Math.min(visible.length - 1, Math.floor((event.clientX - left) / slotWidth)));
  }

  function setFooterItems(items: SidebarFooterItem[]): void {
    // The buttons already sit where the preview put them, so the reorder must not animate again.
    settling = true;
    shown = items;
    send({ type: 'set-sidebar-footer-items', items });
    requestAnimationFrame(() => requestAnimationFrame(() => (settling = false)));
  }

  function finishDrag(event: DragEvent): void {
    if (!dragged) return;
    const cancelled = event.dataTransfer?.dropEffect === 'none' && dropSlot !== null;
    const next = [...preview, ...shown.filter((candidate) => !visible.includes(candidate))];
    dragged = null;
    dropSlot = null;
    if (!cancelled) setFooterItems(next);
  }

  function insideFooter(event: DragEvent): boolean {
    const rect = footerTools?.getBoundingClientRect();
    return (
      !!rect &&
      event.clientX >= rect.left &&
      event.clientX < rect.right &&
      event.clientY >= rect.top &&
      event.clientY < rect.bottom
    );
  }

  // Captured on the window, so the tab list's own drag handlers cannot swallow it.
  function trackDrag(event: DragEvent): void {
    if (!dragged) return;
    // Taking every drop stops macOS from sliding the drag image back before the button moves or goes.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    dropSlot = insideFooter(event) ? footerSlot(event) : null;
  }

  // Leaving for the page view sends no more drag events here, so the last word is "outside".
  function leaveWindow(event: DragEvent): void {
    if (dragged && !event.relatedTarget) dropSlot = null;
  }
</script>

<svelte:window ondragovercapture={trackDrag} ondropcapture={trackDrag} ondragleavecapture={leaveWindow} />

<div class="spaces" bind:this={row} bind:clientWidth={rowWidth} style:--slot="{slotWidth}px">
  {#if profile === 'developer'}
    <button type="button" class="footer-button chats-button" onclick={() => openSidebarMenu('chats')}>
      <Icon name="chats" size={16} />
      <span class="footer-label">{t('sidebarMenu.chats')}</span>
    </button>
  {:else}
    <div
      class="footer-tools"
      class:settling
      role="toolbar"
      tabindex="-1"
      aria-label={t('sidebarMenu.footerTools')}
      bind:this={footerTools}
    >
      {#each visible as item, index (item)}
        {@const button = footerButton(item, send, openSidebarMenu, cleanableTabs)}
        <button
          type="button"
          class="footer-button tool-button"
          class:dragging={dragged === item && dropSlot !== null}
          class:leaving={dragged === item && dropSlot === null}
          style:translate={shift(item, index)}
          aria-label={button.label}
          title={button.label}
          aria-haspopup={button.popup ? 'dialog' : undefined}
          disabled={item === 'screenshot' && !activeTabId}
          draggable="true"
          ondragstart={(e) => {
            dragged = item;
            dropSlot = index;
            e.dataTransfer?.setData(FOOTER_ITEM_TYPE, item);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
          }}
          ondragend={finishDrag}
          onclick={(e) => button.run(e.currentTarget)}
          oncontextmenu={(e) => {
            if (item === 'extensions') {
              e.preventDefault();
              send({ type: 'open-extension-pins-menu', anchor: anchorRect(e.currentTarget) });
            }
            if (item !== 'spaces') return;
            e.preventDefault();
            send({ type: 'open-space-menu', id: activeSpaceId });
          }}
        >
          {#if item === 'spaces' && activeSpace?.icon}<span class="space-icon">
              {activeSpace.icon}
            </span>{:else}<Icon name={button.icon} size={16} />{/if}
          {#if item === 'downloads'}
            {#if downloads.active > 0}
              <svg
                class="ring"
                class:indeterminate={downloads.progress === null}
                viewBox="0 0 28 28"
                aria-hidden="true"
              >
                <circle
                  cx="14"
                  cy="14"
                  r="12.5"
                  pathLength="100"
                  stroke-dasharray="{downloads.progress === null ? 25 : Math.max(2, downloads.progress * 100)} 100"
                />
              </svg>
            {/if}
            {#key doneKey}
              {#if doneKey > 0}
                <span class="done" aria-hidden="true"><Icon name="check" size={12} /></span>
                <span class="done-ripple" aria-hidden="true"></span>
              {/if}
            {/key}
          {/if}
        </button>
      {/each}
    </div>
  {/if}
  {#if pinnedExtensions.length > 0 && profile !== 'developer'}
    <div class="extension-pins" role="toolbar" aria-label={t('toolbar.extensions')}>
      {#each extensionPins.shown as extension (extension.id)}
        <button
          type="button"
          class="footer-button tool-button extension-pin"
          aria-label={extension.title}
          title={extension.badge ? `${extension.title} (${extension.badge})` : extension.title}
          onclick={(e) => send({ type: 'run-pinned-extension', id: extension.id, anchor: anchorRect(e.currentTarget) })}
          oncontextmenu={(e) => {
            e.preventDefault();
            send({ type: 'open-pinned-extension-menu', id: extension.id, anchor: anchorRect(e.currentTarget) });
          }}
        >
          {#if extension.icon}<img src={extension.icon} alt="" width="16" height="16" draggable="false" />{:else}<Icon
              name="extensions"
              size={16}
            />{/if}
        </button>
      {/each}
      {#if extensionPins.overflow.length > 0}
        <button
          type="button"
          class="footer-button tool-button extension-more"
          aria-label={t('extensions.morePinned')}
          title={t('extensions.morePinned')}
          aria-haspopup="menu"
          onclick={(e) =>
            send({
              type: 'open-pinned-extensions-menu',
              ids: extensionPins.overflow.map(({ id }) => id),
              anchor: anchorRect(e.currentTarget),
            })}
          oncontextmenu={(e) => {
            e.preventDefault();
            send({ type: 'open-extension-pins-menu', anchor: anchorRect(e.currentTarget) });
          }}
        >
          <Icon name="forward" size={16} />
        </button>
      {/if}
    </div>
  {/if}
  <button
    bind:this={moreButton}
    type="button"
    class="footer-button more-button"
    aria-label={t('sidebarMenu.more')}
    title={t('sidebarMenu.more')}
    aria-haspopup="dialog"
    onclick={() => openSidebarMenu('tabs')}
  >
    <Icon name="more" size={16} />
    {#if downloads.active > 0 && profile === 'developer'}<span class="download-dot" aria-hidden="true"></span>{/if}
  </button>
</div>

<style>
  .download-dot {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 6px;
    height: 6px;
    border-radius: var(--radius-round);
    background: light-dark(#b07a00, #e6c278);
  }
  /* A full turn of the spinner and the time the check stays up have no step on the duration scale. */
  .tool-button {
    --spin-duration: 1s;
    --done-duration: 1.4s;
  }
  .ring {
    position: absolute;
    inset: 4px;
    width: calc(100% - 8px);
    height: calc(100% - 8px);
    transform: rotate(-90deg);
    pointer-events: none;
  }
  .ring circle {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.8;
    stroke-linecap: round;
    transition: stroke-dasharray var(--duration-base) linear;
  }
  .ring.indeterminate {
    animation: spin var(--spin-duration) linear infinite;
  }
  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
  .done,
  .done-ripple {
    position: absolute;
    border-radius: var(--radius-round);
    pointer-events: none;
  }
  .done {
    inset: 7px;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: #fff;
    animation: done-pop var(--done-duration) var(--ease-out) both;
  }
  .done-ripple {
    inset: 4px;
    border: 1.8px solid var(--accent);
    opacity: 0;
    animation: done-ripple var(--duration-slow) var(--ease-out) var(--duration-fast) both;
  }
  @keyframes done-pop {
    0% {
      transform: scale(0.4);
      opacity: 0;
    }
    18% {
      transform: scale(1.12);
      opacity: 1;
    }
    30% {
      transform: scale(1);
    }
    80% {
      transform: scale(1);
      opacity: 1;
    }
    100% {
      transform: scale(0.8);
      opacity: 0;
    }
  }
  @keyframes done-ripple {
    from {
      transform: scale(0.85);
      opacity: 0.9;
    }
    to {
      transform: scale(1.45);
      opacity: 0;
    }
  }
  @keyframes done-hold {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ring.indeterminate {
      animation: none;
    }
    .done-ripple {
      display: none;
    }
    .done {
      animation: done-hold var(--done-duration) step-end both;
    }
  }
  .footer-button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 35px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-lg);
    background: transparent;
    color: var(--text-muted);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }
  .footer-button:hover {
    background: var(--card-tile);
    color: var(--text);
  }
  .chats-button {
    flex: 1;
    min-width: 0;
  }
  .footer-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more-button {
    position: relative;
    flex: none;
    justify-content: center;
    width: var(--slot);
    padding: 0;
  }
  .footer-tools {
    display: flex;
    flex: 1;
    min-width: 0;
  }
  .tool-button {
    position: relative;
    flex: none;
    justify-content: center;
    width: var(--slot);
    padding: 0;
    transition:
      translate var(--duration-base) var(--ease-out),
      scale var(--duration-base) var(--ease-out),
      opacity var(--duration-base) var(--ease-out);
  }
  .tool-button.dragging {
    opacity: 0.35;
  }
  .tool-button.leaving {
    opacity: 0;
    scale: 0.5;
  }
  .settling .tool-button {
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .tool-button {
      transition: none;
    }
  }
  .tool-button:disabled {
    opacity: 0.4;
    pointer-events: none;
  }
  .space-icon {
    font-size: var(--text-xl);
    line-height: 1;
  }
  .spaces {
    display: flex;
    flex: none;
    align-items: center;
    margin-top: 8px;
  }
  .extension-pins {
    display: flex;
    flex: none;
    align-items: center;
  }
</style>
