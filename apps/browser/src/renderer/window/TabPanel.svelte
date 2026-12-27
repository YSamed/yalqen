<script lang="ts">
  import { onDestroy, type Snippet } from 'svelte';
  import type {
    DownloadsSummary,
    Favorite,
    ProfileKind,
    SidebarFooterItem,
    TabId,
    TabSnapshot,
  } from '../../shared/types';
  import type { MediaInfo } from '../../shared/sidebar-widgets';
  import { t } from '../../shared/i18n';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import SidebarFooter from './SidebarFooter.svelte';
  import { SpaceSwipe } from './space-swipe.svelte';
  import { TabDrag, type SplitSide } from './tab-drag.svelte';
  import { flip } from 'svelte/animate';
  import TabFolder from './TabFolder.svelte';
  import SplitTabRow from './SplitTabRow.svelte';
  import { revealTabRows } from './reveal-tab-rows.svelte';
  import { devStates } from './format';
  import Icon from '../ui/Icon.svelte';
  import NewTabButton from './NewTabButton.svelte';
  import OrganizeHint from './OrganizeHint.svelte';
  import MediaPlayer from './MediaPlayer.svelte';
  import SidebarPet from '../pet/SidebarPet.svelte';
  import LiveFolders from './LiveFolders.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { createHoverPreviews } from './hover-previews';
  import type { TabGroup } from '../../shared/tab-groups';
  import type { LiveFolderKind, LiveFolderView } from '../../shared/live-folders';
  import type { SpaceView } from '../../shared/workspaces';
  import { compactMetrics, type CompactMetrics } from '../../shared/compact-size';
  import { hostOf } from '../../shared/hosts';
  import { createOrderKeeper } from '../../shared/browser-state';
  import { flyIntoFolders, organizeReasonKey } from './organize-motion';
  import { mergeSplitRows, panelFolders } from './tab-panel-rows';

  let {
    tabs,
    listOrder,
    developer,
    activeTabId,
    selectedTabIds,
    splitTabIds,
    splitGroups = [],
    organizableTabs = 0,
    groups,
    slide = 0,
    compact = false,
    railMetrics = compactMetrics(undefined),
    topInset,
    navigation,
    fullWidth,
    profile,
    favorites,
    liveFolders,
    spaces,
    activeSpaceId,
    media,
    pet = false,
    pageRect,
    onSplitDrop,
    agents = { waiting: 0, working: 0 },
    downloads = { active: 0, progress: null, started: 0 },
    footerItems = [],
    tabOf,
  }: {
    tabs: TabSnapshot[];
    listOrder: TabId[];
    developer: boolean;
    activeTabId: TabId | null;
    selectedTabIds: TabId[];
    splitTabIds: TabId[];
    splitGroups?: TabId[][];
    organizableTabs?: number;
    groups: TabGroup[];
    slide?: number;
    compact?: boolean;
    railMetrics?: CompactMetrics;
    topInset: number;
    navigation?: Snippet;
    fullWidth: number;
    profile: ProfileKind;
    favorites: Favorite[];
    liveFolders: LiveFolderView[];
    spaces: SpaceView[];
    activeSpaceId: string;
    media: MediaInfo | null;
    pet?: boolean;
    pageRect?: () => DOMRect | undefined;
    onSplitDrop?: (side: SplitSide | null) => void;
    agents?: { waiting: number; working: number };
    downloads?: DownloadsSummary;
    footerItems?: SidebarFooterItem[];
    /** Looks a tab up through a signal of its own, so a change to one tab re-renders only its row. */
    tabOf?: (id: TabId) => TabSnapshot | undefined;
  } = $props();

  let brokenIcons: Record<string, true> = $state({});
  let renaming: string | null = $state(null);
  let renameValue = $state('');
  let addingLiveFolder = $state(false);

  let liveFolderKind = $state<LiveFolderKind>('feed');
  $effect(() =>
    window.yalqen.onAddLiveFolder((kind) => {
      if (kind) liveFolderKind = kind;
      addingLiveFolder = true;
    }),
  );

  const send = window.yalqen.send;
  const previews = createHoverPreviews(send);
  onDestroy(previews.dismiss);
  const selected = $derived(new Set(selectedTabIds));
  const split = $derived(new Set(splitTabIds));

  function selectTab(event: MouseEvent, id: TabId): void {
    if (event.shiftKey) send({ type: 'select-tab', id, mode: 'range' });
    else if (event.metaKey || event.ctrlKey) send({ type: 'select-tab', id, mode: 'toggle' });
    else send({ type: 'activate-tab', id, animate: event.detail > 0 });
  }

  const reveal = revealTabRows(() => tabs.length);

  const pinned = $derived(tabs.filter((tab) => tab.pinned && !tab.group));
  const tabsById = $derived(new Map(tabs.map((tab) => [tab.id, tab])));
  // Rows read their tab through this, not through tabsById, which every change to any tab replaces.
  const rowTab = (row: TabSnapshot): TabSnapshot => (tabOf ? tabOf(row.id) : tabsById.get(row.id)) ?? row;
  // The animated lists below run over these, so a push that changes no order measures no rows.
  const keepOrder = createOrderKeeper<TabSnapshot>();
  const pinnedRows = $derived(keepOrder('pinned', pinned));
  const visibleEntries = $derived(
    listOrder.flatMap((id) => {
      const tab = tabsById.get(id);
      return tab ? [tab] : [];
    }),
  );
  const cleanableCount = $derived.by(() => {
    const visible = splitGroups.find((group) => activeTabId && group.includes(activeTabId)) ?? [activeTabId];
    return visibleEntries.filter((tab) => !tab.pinned && !tab.isPrivate && !tab.audible && !visible.includes(tab.id))
      .length;
  });
  const mergedSplits = $derived(mergeSplitRows(listOrder, splitGroups, tabsById));
  const orderKey = $derived(`${tabs.map((tab) => tab.id).join(',')}|${listOrder.join(',')}`);
  const folders = $derived(panelFolders(groups));
  const sections = $derived(folders.sections(visibleEntries));

  let organized: Map<string, string> = $state(new Map());
  let organizedTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() =>
    window.yalqen.onTabsOrganized((motion) => {
      if (!motion.undo)
        organized = new Map(
          motion.groups.map((group) => [group.name, group.reason ? t(organizeReasonKey(group.reason)) : '']),
        );
      clearTimeout(organizedTimer);
      organizedTimer = setTimeout(() => (organized = new Map()), 4000);
      flyIntoFolders(motion, prefersReducedMotion.current);
    }),
  );
  onDestroy(() => clearTimeout(organizedTimer));

  const spaceSwipe = new SpaceSwipe((id) => send({ type: 'switch-space', id }));
  $effect(() => spaceSwipe.showSpace(activeSpaceId, spaces));

  function reorder(node: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
    return flip(node, { from, to }, { duration: prefersReducedMotion.current ? 0 : 200, easing: cubicOut });
  }
  const drag = new TabDrag({
    tabs: () => tabs,
    pinned: () => pinned,
    orderKey: () => orderKey,
    activeTabId: () => activeTabId,
    groupOf: (id) => tabsById.get(id)?.group,
    canNestFolder: (name, target) => folders.canDropFolder(name, target),
    canPlaceFolder: (name, target) => folders.canPlaceFolder(name, target),
    pageRect: () => pageRect?.(),
    onSplitDrop: (side) => onSplitDrop?.(side),
    send,
  });
  const draggingPinned = $derived(drag.group === 'pinned');
  const draggingListed = $derived(drag.group === 'listed');
  const draggedTab = $derived(drag.dragId ? tabsById.get(drag.dragId) : undefined);

  const unreadHosts = $derived(
    new Set(tabs.flatMap((tab) => (tab.unread && !tab.isPrivate ? (hostOf(tab.url) ?? []) : []))),
  );

  function favoriteUnread(url: string): boolean {
    const host = hostOf(url);
    return host !== null && unreadHosts.has(host);
  }

  function label(tab: TabSnapshot): string {
    const states = [
      tab.id === activeTabId ? t('tabPanel.stateActive') : null,
      selected.has(tab.id) ? t('tabPanel.stateSelected') : null,
      split.has(tab.id) ? t('tabPanel.stateSplit') : null,
      developer && tab.developer ? t('tabPanel.stateDeveloper') : tab.isPrivate ? t('tabPanel.statePrivate') : null,
      tab.live ? null : t('tabPanel.stateUnloaded'),
      tab.frozen ? t('tabPanel.stateFrozen') : null,
      tab.pinned ? t('tabPanel.statePinned') : null,
      tab.muted ? t('tabPanel.stateMuted') : tab.audible ? t('tabPanel.stateAudible') : null,
      tab.unread ? t('tabPanel.stateUnread') : null,
      ...devStates(tab),
    ].filter(Boolean);
    return states.length > 0 ? `${tab.title} (${states.join(', ')})` : tab.title;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || drag.escape()) return;
    if (selectedTabIds.length > 0) send({ type: 'clear-tab-selection' });
  }
</script>

{#snippet favicon(tab: Pick<TabSnapshot, 'faviconUrl'>, size: number, unread = false)}
  <span class="favicon" style:width="{size}px" style:height="{size}px">
    {#if tab.faviconUrl && !brokenIcons[tab.faviconUrl]}
      <img
        src={tab.faviconUrl}
        alt=""
        draggable="false"
        width={size}
        height={size}
        onerror={() => (brokenIcons[tab.faviconUrl!] = true)}
      />
    {:else}
      <Icon name="globe" {size} />
    {/if}
    {#if unread}<span class="unread-dot" aria-hidden="true"></span>{/if}
  </span>
{/snippet}

{#snippet tabRow(tab: TabSnapshot)}
  {@const tabLabel = label(tab)}
  {@const audio = tab.audible || tab.muted}
  {@const mutes = audio && !compact}
  {@const iconLabel = mutes ? (tab.muted ? t('tabPanel.unmute') : t('tabPanel.mute')) : tabLabel}
  <!-- Every tab row draws these two buttons, so they are plain buttons with IconButton's classes: the component's prop spread cost more than the rest of the row. -->
  <button
    type="button"
    class={['icon-btn lg', tab.id === activeTabId ? 'surface' : 'ghost', mutes ? 'tab-icon audio' : 'tab-icon']}
    aria-label={iconLabel}
    title={iconLabel}
    tabindex={mutes || compact ? 0 : -1}
    aria-pressed={mutes ? tab.muted : selected.has(tab.id)}
    aria-current={compact && tab.id === activeTabId ? 'page' : undefined}
    onclick={(e) => (mutes ? send({ type: 'toggle-mute', id: tab.id }) : selectTab(e, tab.id))}
    onauxclick={(e) => e.button === 1 && send({ type: 'close-tab', id: tab.id })}
  >
    {@render favicon(tab, compact ? railMetrics.icon : 16, compact && tab.unread)}
    {#if mutes}
      <span class="audio-glyph" aria-hidden="true"><Icon name={tab.muted ? 'muted' : 'sound'} size={15} /></span>
    {/if}
    {#if audio}
      <span class="audio-badge" class:muted={tab.muted} aria-hidden="true"></span>
    {/if}
    {#if compact && tab.isPrivate}
      <span class="private-badge" title={t('tabPanel.privateTab')}><Icon name="private" size={12} /></span>
    {/if}
  </button>
  <!-- The compact column has room for the icon only; middle click and the tab menu close the tab there. -->
  {#if !compact}<div class="pill">
      {@render selectButton(tab, tabLabel)}
      {#if tab.unread}<span class="unread-dot trailing" aria-hidden="true"></span>{/if}
      <span class="actions">
        <button
          type="button"
          class="icon-btn sm ghost tone-muted"
          aria-label={t('tabPanel.close')}
          title={t('tabPanel.closeTitle')}
          onclick={() => send({ type: 'close-tab', id: tab.id })}
        >
          <Icon name="close" size={12} />
        </button>
      </span>
    </div>{/if}
{/snippet}

{#snippet selectButton(tab: TabSnapshot, tabLabel: string)}
  <button
    class="select"
    title={tab.url}
    aria-label={tabLabel}
    aria-current={tab.id === activeTabId ? 'page' : undefined}
    aria-pressed={selected.has(tab.id)}
    onclick={(e) => selectTab(e, tab.id)}
    onauxclick={(e) => e.button === 1 && send({ type: 'close-tab', id: tab.id })}
  >
    <span class="title">{tab.title}</span>
    {#if tab.pinned && tab.group}
      <span class="mark" title={t('tabPanel.statePinned')}><Icon name="pin" size={13} /></span>
    {/if}
    {#if split.has(tab.id)}<span class="mark" title={t('tabPanel.splitTab')}><Icon name="split" size={13} /></span>{/if}
    {#if developer && tab.developer}<span class="mark" title={t('tabPanel.developerTab')}>
        <Icon name="gauge" size={13} />
      </span>{:else if tab.isPrivate}<span class="mark" title={t('tabPanel.privateTab')}>
        <Icon name="private" size={13} />
      </span>{/if}
  </button>
{/snippet}

{#snippet sectionBody(section: (typeof sections)[number])}
  {#if !section.group?.collapsed}
    {@const rows = keepOrder(
      section.key,
      section.entries.filter((entry) => !mergedSplits.hidden.has(entry.id)),
    )}
    <ol class="rows" class:shifting={draggingListed}>
      {#each rows as row, index (row.id)}
        {@const tab = rowTab(row)}
        {@const merged = mergedSplits.heads.get(tab.id)}
        <li
          class="row"
          class:private={tab.isPrivate}
          class:active={tab.id === activeTabId || !!merged?.some((member) => member.id === activeTabId)}
          class:split={!!merged}
          class:selected={selected.has(tab.id)}
          class:lifted={draggingListed && tab.id === drag.dragId}
          class:returning={tab.id === drag.returningId}
          class:tearing={drag.tearing && tab.id === drag.dragId}
          class:split-drop={drag.dropTab === tab.id}
          data-tab-id={tab.id}
          data-hover-preview={!tab.isPrivate ? '' : undefined}
          animate:reorder
          style:transform={draggingListed ? drag.style(tab.id) : undefined}
          onpointerenter={(e) => !tab.isPrivate && previews.enter(e.currentTarget, tab.id, tab.url)}
          onpointerleave={previews.leave}
          onpointerdown={(e) => drag.pressTab(e, tab.id, 'listed')}
          oncontextmenu={(e) => {
            e.preventDefault();
            send({ type: 'open-tab-menu', id: tab.id });
          }}
        >
          {#if merged}
            <SplitTabRow members={merged} {activeTabId} {label} {selectTab} {favicon} />
          {:else if index < reveal.limit || tab.id === activeTabId}
            {@render tabRow(tab)}
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
{/snippet}

<svelte:window
  onpointerdowncapture={previews.dismiss}
  onwheelcapture={previews.dismiss}
  onkeydowncapture={previews.dismiss}
  onpointermove={(e) => drag.move(e)}
  onpointerup={(e) => drag.release(e)}
  onpointercancel={() => drag.end()}
  onkeydown={onKeyDown}
  onblur={() => drag.end()}
/>

<aside
  class="panel card"
  class:rail={compact}
  style:--rail-tile={compact ? `${railMetrics.tile}px` : undefined}
  class:dragging={drag.dragId !== null}
  aria-label={t('tabPanel.tabs')}
  onwheel={(event) => spaceSwipe.wheel(event, spaces, activeSpaceId)}
  oncontextmenu={(event) => {
    // Rows open their own menus first; only empty sidebar space gets the sidebar menu.
    if (event.defaultPrevented || (event.target as Element).closest('input, textarea, [contenteditable="true"]'))
      return;
    event.preventDefault();
    send({ type: 'open-sidebar-context-menu' });
  }}
  style:--panel-full-width="{fullWidth}px"
>
  {#if !navigation}<div class="top" style:height="{topInset}px"></div>{/if}

  <div
    class="body"
    class:space-shifting={spaceSwipe.shifting}
    class:space-settling={spaceSwipe.shifting && !spaceSwipe.following}
    style:transform={slide ? `translateX(${slide}px)` : undefined}
    style:--space-shift="{spaceSwipe.shift}px"
    style:--space-fade={1 - Math.min(Math.abs(spaceSwipe.shift) / 120, 0.6)}
  >
    {@render navigation?.()}
    <div class="lists" bind:this={drag.lists}>
      {#if favorites.length > 0}
        <ul class="favorites global" aria-label={t('tabPanel.favorites')}>
          {#each favorites as favorite (favorite.url)}
            <li
              class="favorite"
              class:active={tabsById.get(activeTabId ?? '')?.url === favorite.url}
              data-hover-preview={previews.has(favorite.url) ? '' : undefined}
              onpointerenter={(e) => previews.enter(e.currentTarget, null, favorite.url)}
              onpointerleave={previews.leave}
              oncontextmenu={(e) => {
                e.preventDefault();
                send({ type: 'open-favorite-menu', url: favorite.url });
              }}
            >
              <IconButton
                size="lg"
                variant="surface"
                class="tile"
                label={favorite.title}
                onclick={() => send({ type: 'open-favorite', url: favorite.url })}
              >
                {@render favicon(favorite, 18, favoriteUnread(favorite.url))}
              </IconButton>
            </li>
          {/each}
        </ul>
      {/if}

      {#if pinned.length > 0}
        <ul class="favorites" aria-label={t('tabPanel.pinned')}>
          {#each pinnedRows as row, index (row.id)}
            {@const tab = rowTab(row)}
            <li
              class="favorite"
              class:active={tab.id === activeTabId}
              class:selected={selected.has(tab.id)}
              class:lifted={draggingPinned && tab.id === drag.dragId}
              class:returning={tab.id === drag.returningId}
              class:tearing={drag.tearing && tab.id === drag.dragId}
              class:drop-before={draggingPinned && drag.dropIndex === index}
              class:drop-after={draggingPinned && drag.dropIndex === index + 1 && index === pinned.length - 1}
              class:split-drop={drag.dropTab === tab.id}
              data-drag-index={index}
              data-tab-id={tab.id}
              data-hover-preview={!tab.isPrivate ? '' : undefined}
              animate:reorder
              style:transform={draggingPinned ? drag.style(tab.id) : undefined}
              onpointerenter={(e) => !tab.isPrivate && previews.enter(e.currentTarget, tab.id, tab.url)}
              onpointerleave={previews.leave}
              onpointerdown={(e) => drag.pressTab(e, tab.id, 'pinned')}
              oncontextmenu={(e) => {
                e.preventDefault();
                send({ type: 'open-tab-menu', id: tab.id });
              }}
            >
              <IconButton
                size="lg"
                variant="surface"
                class="tile"
                label={label(tab)}
                aria-current={tab.id === activeTabId ? 'page' : undefined}
                aria-pressed={selected.has(tab.id)}
                onclick={(e) => selectTab(e, tab.id)}
                onauxclick={(e) => e.button === 1 && send({ type: 'close-tab', id: tab.id })}
              >
                {@render favicon(tab, compact ? railMetrics.pinnedIcon : 18, tab.unread)}
                {#if tab.audible && !tab.muted}<span class="audible-dot" aria-hidden="true"></span>{/if}
              </IconButton>
            </li>
          {/each}
        </ul>
      {/if}

      {#if draggedTab?.pinned && draggedTab.group}
        <div class="pin-root" class:drop-target={drag.dropPinRoot} data-pin-root>
          {t('window.moveOutOfFolder')}
        </div>
      {/if}

      {#each sections as section (section.key)}
        {#if section.group}
          <TabFolder
            group={section.group}
            entries={section.entries}
            depth={section.depth}
            reason={organized.get(section.group.name)}
            {compact}
            {drag}
            {favicon}
            bind:renaming
            bind:renameValue
          >
            {@render sectionBody(section)}
          </TabFolder>
        {:else}
          {@render sectionBody(section)}
        {/if}
      {/each}

      <div class="new-tab-row">
        <NewTabButton />
      </div>
    </div>

    <!-- Waits for the first real state, whose empty stand-in would read as a shrunken list. -->
    {#if profile !== 'private' && tabs.length > 0 && !compact}<OrganizeHint
        count={organizableTabs}
        space={activeSpaceId}
      />{/if}

    {#if profile !== 'private' && (!compact || addingLiveFolder)}
      <LiveFolders folders={liveFolders} bind:adding={addingLiveFolder} bind:kind={liveFolderKind} />
    {/if}

    {#if pet}
      <SidebarPet playing={tabs.some((tab) => tab.audible && !tab.muted)} downloading={downloads.active > 0} />
    {:else}
      <div class="spacer"></div>
    {/if}

    {#if media}
      <MediaPlayer {media} />
    {/if}

    {#if agents.waiting + agents.working > 0}
      <button
        type="button"
        class="agents"
        class:waiting={agents.waiting > 0}
        onclick={() => send({ type: 'toggle-agent-panel' })}
      >
        <span class="orb" aria-hidden="true"></span>
        {#if agents.waiting > 0}<span class="agents-waiting">
            {t('tabPanel.agentsWaiting', { count: agents.waiting })}
          </span>{/if}
        <span class="agents-count">{t('tabPanel.agentsWorking', { count: agents.waiting + agents.working })}</span>
        <Icon name="up" size={12} />
      </button>
    {/if}

    {#if spaces.length > 0}
      <SidebarFooter
        {profile}
        {spaces}
        {activeSpaceId}
        {footerItems}
        {activeTabId}
        {downloads}
        {compact}
        cleanableTabs={cleanableCount}
      />
    {/if}
  </div>
</aside>

<style>
  .pin-root.drop-target,
  .split-drop {
    outline: 2px solid var(--accent);
  }
  /* Rows fill the scrolling list, which clips anything drawn past their sides. */
  .split-drop {
    outline-offset: -2px;
  }
  .pin-root {
    flex: none;
    margin: 2px 2px 8px;
    padding: 6px;
    border: 1px dashed var(--page-divider);
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    font-size: var(--text-sm);
    text-align: center;
  }
  .panel {
    position: relative;
    display: flex;
    grid-area: panel;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 0 6px 8px;
    overflow-x: clip;
  }

  .top {
    flex: none;
    -webkit-app-region: drag;
  }

  .lists {
    display: flex;
    flex: 0 1 auto;
    flex-direction: column;
    min-height: 0;
    padding-top: 4px;
    overflow-y: auto;
    scrollbar-width: none;
  }

  .space-shifting .lists > :global(:not(.global)),
  .space-shifting > :global(.organize-hint) {
    opacity: var(--space-fade);
    transform: translateX(var(--space-shift));
  }

  .space-settling .lists > :global(:not(.global)),
  .space-settling > :global(.organize-hint) {
    transition:
      transform var(--duration-slow) var(--ease-out),
      opacity var(--duration-slow) var(--ease-out);
  }

  .lists::-webkit-scrollbar {
    display: none;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .favorites:not(.rows) {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));
    gap: 6px;
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
  }

  .favorite {
    position: relative;
  }

  .favorite.selected :global(.icon-btn) {
    box-shadow: inset 0 0 0 1.5px var(--accent);
    background-color: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .audible-dot {
    position: absolute;
    bottom: 3px;
    left: 50%;
    width: 4px;
    height: 4px;
    margin-left: -2px;
    border-radius: var(--radius-round);
    background: var(--accent);
  }

  .favorite.drop-before::before,
  .favorite.drop-after::after {
    content: '';
    position: absolute;
    top: 4px;
    bottom: 4px;
    width: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  .favorite.drop-before::before {
    left: -2px;
  }

  .favorite.drop-after::after {
    right: -2px;
  }

  .row {
    position: relative;
    display: flex;
    align-items: center;
    min-width: 0;
    height: 36px;
    border-radius: var(--radius-lg);
    color: var(--text);
    transition: background var(--transition);
  }

  .pill {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    height: 100%;
    border-radius: var(--radius-md);
  }

  .card .favorites:not(.rows) :global(.tile) {
    width: 100%;
    height: 41px;
    border-radius: var(--radius-lg);
    background: var(--card-tile);
    box-shadow: none;
  }

  .card .favorites:not(.rows) :global(.tile:hover) {
    background: var(--surface-hover);
  }

  .card .favorite.active :global(.tile) {
    background: var(--card-active);
    box-shadow: var(--card-shadow);
  }

  .panel.card .row :global(.tab-icon) {
    background: transparent;
    box-shadow: none;
  }

  .panel.card .body {
    width: calc(var(--panel-full-width) - 12px);
  }

  .card:not(.dragging) .row:not(.active):hover {
    background: var(--surface-hover);
  }

  .panel.card .row.active {
    background: var(--card-active);
    box-shadow: var(--card-shadow);
  }

  .panel.card .row.selected {
    box-shadow: inset 0 0 0 1.5px var(--accent);
    background-color: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  /* The select button spans only the title, so the ring goes on the whole row. */
  .select:focus-visible {
    outline: none;
  }

  .row:has(.select:focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }

  /* Shift counts as keyboard input, so a shift-click would add a focus ring inside the selection ring. */
  .panel.card .row.selected:has(.select:focus-visible) {
    outline: none;
  }

  .unread-dot.trailing {
    position: static;
    flex: none;
    width: 6px;
    height: 6px;
    margin: 0 10px;
    background: var(--text-muted);
    box-shadow: none;
  }

  .agents {
    --agents-gold: light-dark(#8a5a00, #e6c278);
    display: flex;
    flex: none;
    align-items: center;
    gap: 9px;
    height: 32px;
    margin-top: 8px;
    padding: 0 12px 0 8px;
    white-space: nowrap;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--card-tile);
    color: color-mix(in srgb, var(--agents-gold) 75%, transparent);
    font-size: var(--text-lg);
  }

  .agents.waiting {
    background: color-mix(in srgb, var(--agents-gold) 12%, var(--card-tile));
  }

  .agents:hover {
    background: var(--surface-hover);
  }

  .agents-waiting {
    color: var(--agents-gold);
  }

  .agents-count {
    margin-left: auto;
  }

  .orb {
    --orb-light: light-dark(#7a6a40, #f4e2b0);
    --orb-dark: light-dark(#3a3020, #6b5a30);
    display: block;
    flex: none;
    width: 18px;
    height: 18px;
    border-radius: var(--radius-round);
    background: radial-gradient(circle at 35% 30%, var(--orb-light), var(--orb-dark) 75%);
    mask: radial-gradient(circle, #000 0.85px, transparent 1.1px) 0 0 / 2.4px 2.4px;
  }

  .panel.card .row.split:not(.active) {
    background: var(--card-tile);
  }

  .new-tab-row {
    flex: none;
    margin-top: 4px;
  }

  .new-tab-row :global(.btn.new-tab-wide) {
    height: 36px;
    gap: 9px;
    padding-left: 9px;
    border-radius: var(--radius-md);
    background: transparent;
    box-shadow: none;
    color: var(--text-muted);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .new-tab-row :global(.btn.new-tab-wide:hover) {
    background: var(--surface-hover);
    color: var(--text);
  }

  .select {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 10px;
    min-width: 0;
    height: 100%;
    padding: 0 6px 0 0;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: inherit;
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    text-align: left;
  }

  .favicon {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    color: var(--text-muted);
  }

  .favicon img {
    width: 100%;
    height: 100%;
    border-radius: var(--radius-xs);
  }

  .unread-dot {
    position: absolute;
    top: -2px;
    right: -2px;
    width: 7px;
    height: 7px;
    border-radius: var(--radius-round);
    background: var(--accent);
    box-shadow: 0 0 0 1.5px var(--surface-strong);
    pointer-events: none;
  }

  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row.private .title {
    font-style: italic;
  }

  .mark {
    display: grid;
    flex: none;
    place-items: center;
    margin-left: auto;
    color: var(--text-muted);
  }
  .mark + .mark {
    margin-left: 4px;
  }

  .actions {
    display: flex;
    padding-right: 4px;
  }

  .row:not(:hover, :focus-within) .actions {
    display: none;
  }

  .row :global(.tab-icon.audio) {
    position: relative;
  }

  .audio-glyph {
    position: absolute;
    inset: 0;
    display: none;
    place-items: center;
    color: var(--text);
  }

  :global(.tab-icon.audio:is(:hover, :focus-visible)) .audio-glyph {
    display: grid;
  }

  :global(.tab-icon.audio:is(:hover, :focus-visible)) .favicon,
  :global(.tab-icon.audio:is(:hover, :focus-visible)) .audio-badge {
    visibility: hidden;
  }

  .audio-badge {
    position: absolute;
    right: 5px;
    bottom: 5px;
    width: 6px;
    height: 6px;
    border-radius: var(--radius-round);
    background: var(--accent);
  }

  .audio-badge.muted {
    background: var(--text-muted);
  }

  /* The icon column has no title to set in italics, so a private tab wears a mask and a dashed outline. */
  .private-badge {
    position: absolute;
    top: 0;
    left: 0;
    display: grid;
    place-items: center;
    padding: var(--space-1);
    border-radius: var(--radius-round);
    background: var(--card-active);
    color: var(--text);
    box-shadow: var(--card-shadow);
  }

  .rail .row.private :global(.tab-icon) {
    outline: 1px dashed var(--text-muted);
    outline-offset: -2px;
  }

  .dragging,
  .dragging :global(*) {
    cursor: grabbing;
  }

  .lifted {
    z-index: 1;
    pointer-events: none;
  }

  .lifted.tearing {
    opacity: 0;
  }

  @media (prefers-reduced-motion: no-preference) {
    .lifted {
      transition:
        background var(--transition),
        opacity var(--duration-fast) var(--ease-out);
    }

    .lifted.tearing {
      transition:
        background var(--transition),
        opacity var(--duration-base) var(--ease-out);
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    .returning,
    .rows.shifting > .row:not(.lifted) {
      transition: transform 200ms var(--ease-out);
    }
  }

  .row.lifted .actions {
    display: none;
  }

  .spacer {
    flex: 1;
  }

  /* Compact mode: one column of icons. */
  .rail .row:not(.split) {
    justify-content: center;
  }

  .rail .row:not(.split) {
    height: var(--rail-tile);
  }

  .rail .row :global(.tab-icon) {
    position: relative;
    width: 100%;
    height: 100%;
  }

  .rail .row:has(:global(.tab-icon:focus-visible)) {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }

  .rail .row.split {
    height: auto;
  }

  .rail .agents > :not(.orb),
  .rail :global(.player :is(.text, .timeline)) {
    display: none;
  }

  .rail .favorites:not(.rows) {
    grid-template-columns: minmax(0, 1fr);
  }

  .rail .favorites:not(.rows) :global(.tile) {
    height: var(--rail-tile);
  }

  /* A line under the pinned tiles shows where the open tabs start. */
  .rail .favorites:not(.rows):not(.global) {
    padding-bottom: var(--space-4);
    border-bottom: 1px solid color-mix(in srgb, var(--text-muted) 45%, transparent);
  }

  /* Only the tab on screen looks raised. */
  .rail .favorite:not(.active) :global(.tile) {
    background: transparent;
  }

  .rail .favorite:not(.active) :global(.tile:hover) {
    background: var(--surface-hover);
  }

  .rail .pin-root {
    height: 28px;
    overflow: hidden;
    font-size: 0;
  }

  .rail .new-tab-row :global(.btn.new-tab-wide) {
    justify-content: center;
    gap: 0;
    padding: 0;
    font-size: 0;
  }

  .rail .agents {
    justify-content: center;
    padding: 0;
  }

  .rail :global(.player) {
    padding: 6px 0;
  }

  .rail :global(.player .head) {
    flex-direction: column;
    gap: 6px;
  }
</style>
