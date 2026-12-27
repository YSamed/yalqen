<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { t } from '../../shared/i18n';
  import type { BrowserState, CompactPointer } from '../../shared/types';
  import { slotRect } from '../../shared/split-layout';
  import type { TabGroup } from '../../shared/tab-groups';
  import type { LiveFolderView } from '../../shared/live-folders';
  import { reuseBrowserState } from '../../shared/browser-state';
  import { accentHex, DEFAULT_ACCENT } from '../../shared/accent';
  import { syncRootTheme } from '../chrome/root-theme.svelte';
  import { onBrowserState } from '../chrome/browser-state';
  import { BrowserFields } from '../chrome/browser-fields.svelte';
  import { deviceSize, isNewTab } from './format';
  import { moveSidebar } from './sidebar-motion';
  import { SidebarPeek } from './sidebar-peek.svelte';
  import DeviceControls from './DeviceControls.svelte';
  import BookmarksPanel from './BookmarksPanel.svelte';
  import DevToolsDivider from './DevToolsDivider.svelte';
  import SidebarNavigation from './SidebarNavigation.svelte';
  import TabPanel from './TabPanel.svelte';
  import Toolbar from './Toolbar.svelte';
  import MenuButton from './MenuButton.svelte';
  import CaptionButtons from './CaptionButtons.svelte';
  import type AgentPanel from '../agent/AgentPanel.svelte';
  import {
    EMPTY_AGENT_SESSION,
    EMPTY_AGENT_CHAT,
    EMPTY_PROJECT_RUN,
    DEFAULT_AGENT_PANEL_WIDTH,
    MIN_AGENT_PANEL_WIDTH,
    MIN_AGENT_PAGE_WIDTH,
    fitAgentPanelWidth,
    isChatWorking,
  } from '../../shared/agent-panel';
  import Button from '../ui/Button.svelte';
  import { IS_MAC, IS_WINDOWS } from '../platform';
  import { compactMetrics } from '../../shared/compact-size';

  const CONTROL_SIZE = 34;
  const MAC_TLIGHTS_WIDTH = 88;
  const BOOKMARKS_PANEL_WIDTH = 300;
  const PAGE_INSET = 8;
  const FULL_PANEL_WIDTH = 190;
  // A maximized window keeps a sliver of chrome to rest the pointer on.
  const COMPACT_EDGE = 4;
  const PAGE_RADIUS = 4;
  const CARD_PAGE_INSET = 7;
  const CORNER_CAPTION_WIDTH = 96;
  const AGENT_SLOT_MARGIN = IS_WINDOWS ? 0 : 8;
  // Windows draws square caption buttons into the window's top right corner, so the cards there fill it.
  const CARD_TOP = IS_WINDOWS ? 0 : 6;
  const CHROME_HEIGHT = 47;
  const DEVICE_BEZEL = 10;
  // Measured from Dia: the full-width sidebar slides out and back in, with no squeeze or fade.
  const TUCK_ANIMATION_MS = 160;
  const PEEK_ANIMATION_MS = 280;
  const NO_GROUPS: TabGroup[] = [];
  const NO_LIVE_FOLDERS: LiveFolderView[] = [];
  const NO_SPLIT_GROUPS: NonNullable<BrowserState['splitGroups']> = [];

  let browser: BrowserState = $state.raw({
    tabs: [],
    listOrder: [],
    developer: false,
    activeTabId: null,
    selectedTabIds: [],
    splitTabIds: [],
    pageFullScreen: false,
    windowFullScreen: false,
    panelCollapsed: false,
    favorites: [],
    spaces: [],
    activeSpaceId: '',
    sidebarVisible: true,
    media: null,
    sidebarFooterItems: [],
    material: 'opaque',
    accent: accentHex(DEFAULT_ACCENT),
    device: null,
    zoom: 1,
    defaultZoom: 1,
    downloads: { active: 0, progress: null, started: 0 },
    profile: 'personal',
    agentPanelOpen: false,
    agentSession: { ...EMPTY_AGENT_SESSION },
    agentChat: { ...EMPTY_AGENT_CHAT },
    agentProviders: ['claude'],
    projectRun: { ...EMPTY_PROJECT_RUN },
    agentElements: [],
    agentTerminal: false,
    agentProjects: [],
    agentProjectId: '',
    agentConversationId: '',
    agentBackgroundChats: [],
  });
  const fields = new BrowserFields(untrack(() => browser));
  let stateReceived = $state(false);
  let windowWidth = $state(window.innerWidth);
  let requestedAgentWidth = $state(DEFAULT_AGENT_PANEL_WIDTH);
  let AgentPanelComponent: typeof AgentPanel | null = $state(null);
  let agentPanelLoading = $state(false);
  let agentPanelLoadFailed = $state(false);

  const tabs = $derived(fields.get('tabs'));
  const listOrder = $derived(fields.get('listOrder'));
  const activeTabId = $derived(fields.get('activeTabId'));
  const selectedTabIds = $derived(fields.get('selectedTabIds'));
  let pageElement: HTMLElement | undefined = $state();
  let splitDrop: 'left' | 'right' | null = $state(null);
  const tabGroups = $derived(fields.get('tabGroups') ?? NO_GROUPS);
  const activeTab = $derived(tabs.find((tab) => tab.id === activeTabId) ?? null);
  const developer = $derived(fields.get('developer'));
  const profile = $derived(fields.get('profile'));
  const media = $derived(fields.get('media'));
  const pet = $derived(fields.get('pet'));
  const favorites = $derived(fields.get('favorites'));
  const spaces = $derived(fields.get('spaces'));
  const activeSpaceId = $derived(fields.get('activeSpaceId'));
  const sidebarVisible = $derived(fields.get('sidebarVisible'));
  const downloads = $derived(fields.get('downloads'));
  const device = $derived(fields.get('device'));
  const agentPanelOpen = $derived(fields.get('agentPanelOpen'));
  const agentSession = $derived(fields.get('agentSession'));
  const agentChat = $derived(fields.get('agentChat'));
  const agentProviders = $derived(fields.get('agentProviders'));
  const projectRun = $derived(fields.get('projectRun'));
  const agentElements = $derived(fields.get('agentElements'));
  const agentTerminal = $derived(fields.get('agentTerminal'));
  const agentProjectId = $derived(fields.get('agentProjectId'));
  const agentConversationId = $derived(fields.get('agentConversationId'));
  const agentBackgroundChats = $derived(fields.get('agentBackgroundChats'));
  const agentProjects = $derived(fields.get('agentProjects'));
  const agents = $derived({
    waiting: agentProjects.filter((project) => project.waiting).length,
    working: agentProjects.filter((project) => project.busy && !project.waiting).length,
  });
  const splitTabIds = $derived(fields.get('splitTabIds'));
  const splitGroups = $derived(fields.get('splitGroups') ?? NO_SPLIT_GROUPS);
  const organizableTabs = $derived(fields.get('organizableTabs') ?? 0);
  const splitWeights = $derived(fields.get('splitWeights'));
  const liveFolders = $derived(fields.get('liveFolders') ?? NO_LIVE_FOLDERS);
  const footerItems = $derived(fields.get('sidebarFooterItems'));
  const devToolsDivider = $derived(fields.get('devToolsDivider'));
  const agentStatus = $derived(
    agentChat.status === 'error'
      ? 'error'
      : isChatWorking(agentChat.status) || agentChat.status === 'ready'
        ? 'running'
        : agentSession.status,
  );
  const pageFullScreen = $derived(fields.get('pageFullScreen'));
  const floatingAgent = $derived(fields.get('agentFloating') ?? false);
  const agentVisible = $derived(agentPanelOpen && !pageFullScreen && !floatingAgent);
  const compact = $derived((fields.get('compactMode') ?? false) && sidebarVisible);
  const railMetrics = $derived(compactMetrics(fields.get('compactIconSize')));
  const panelFullWidth = $derived(compact ? railMetrics.rail : FULL_PANEL_WIDTH);
  const addressInSidebar = $derived((fields.get('addressInSidebar') ?? false) && sidebarVisible && !compact);
  const drawnCaption = $derived(fields.get('drawnCaption') ?? false);
  const windowMaximized = $derived(fields.get('windowMaximized') ?? false);
  const tooNarrowForPanel = $derived(
    agentVisible && windowWidth < panelFullWidth + MIN_AGENT_PANEL_WIDTH + MIN_AGENT_PAGE_WIDTH + CARD_PAGE_INSET * 2,
  );
  const collapsed = $derived(fields.get('panelCollapsed') || tooNarrowForPanel);
  const bookmarksPanel = $derived(fields.get('bookmarksPanel') ?? null);
  const bookmarksVisible = $derived(bookmarksPanel !== null && !pageFullScreen && !agentVisible);
  const sideVisible = $derived(agentVisible || bookmarksVisible);
  const windowFullScreen = $derived(fields.get('windowFullScreen'));
  const windowMenu = $derived(fields.get('windowMenu') ?? false);
  // Card style tucks a collapsed sidebar away entirely; the traffic lights then sit inside the page card's toolbar.
  // A maximized Windows or Linux window has no border or rounded corners, so the page meets the screen edge.
  // On Windows the page always meets the window edge; compact mode finds the edges by polling the pointer instead.
  const edgeInset = $derived(
    IS_WINDOWS ? 0 : !IS_MAC && windowMaximized ? (compact && collapsed ? COMPACT_EDGE : 0) : CARD_PAGE_INSET,
  );
  const sidebarPeek = new SidebarPeek(() => window.yalqen.sidebarPeekHeld());
  const canPeek = $derived(
    ((fields.get('sidebarHoverOpen') ?? true) || compact) &&
      sidebarVisible &&
      collapsed &&
      !tooNarrowForPanel &&
      !pageFullScreen,
  );
  // The native caption buttons cannot leave the window, so the toolbar only hides where the app draws its own.
  const canTuckToolbar = $derived(
    compact &&
      !(fields.get('compactKeepToolbar') ?? false) &&
      drawnCaption &&
      collapsed &&
      !tooNarrowForPanel &&
      !pageFullScreen,
  );
  const toolbarPeek = new SidebarPeek(() => window.yalqen.sidebarPeekHeld());
  const toolbarTucked = $derived(canTuckToolbar && !toolbarPeek.open);
  const tucked = $derived(collapsed && !(canPeek && sidebarPeek.open));
  const panelWidth = $derived(sidebarVisible && !tucked ? panelFullWidth : edgeInset);
  const agentWidth = $derived(fitAgentPanelWidth(requestedAgentWidth, windowWidth, panelWidth));
  const sideMargin = IS_WINDOWS ? 0 : CARD_PAGE_INSET;
  const agentReservedWidth = $derived(
    agentVisible ? agentWidth + sideMargin : bookmarksVisible ? BOOKMARKS_PANEL_WIDTH + sideMargin : 0,
  );
  const sidePanelWidth = $derived(fields.get('sidePanelWidth') ?? 0);
  const pageRightInset = $derived(IS_WINDOWS ? (sideVisible ? CARD_PAGE_INSET : 0) : edgeInset);
  let shownWidth = $state(untrack(() => panelFullWidth));
  let panelSlide = $state(0);
  // The slide of the page view, sent one frame ahead of the interface's own.
  let pageSlide = $state(0);
  // A hover peek resizes the page every frame so its right edge stays put while the sidebar slides in.
  let panelReflow = $state(false);
  let panelMode = '';
  let modeCollapsed = false;
  let animateModeChanges = false;
  let stopPanelMotion = (): void => {};
  let contentCollapsed = $state(untrack(() => browser.panelCollapsed));

  let wcoVisible = $state(false);
  let wcoTbRect = $state({ x: 0, y: 0, width: 0, height: 0 });

  $effect(() => {
    const wco = navigator.windowControlsOverlay;
    if (!wco) return;

    const updateRect = () => {
      wcoVisible = wco.visible;
      const { x, y, width, height } = wco.getTitlebarAreaRect();
      wcoTbRect = { x, y, width, height };
    };

    updateRect();

    wco.addEventListener('geometrychange', updateRect);
    window.addEventListener('resize', updateRect);
    return () => {
      wco.removeEventListener('geometrychange', updateRect);
      window.removeEventListener('resize', updateRect);
    };
  });

  let wcoTbUsable = $derived(wcoVisible && wcoTbRect.width > 0);
  let wcoTbleftInset = $derived(wcoTbUsable ? wcoTbRect.x : IS_MAC ? MAC_TLIGHTS_WIDTH : 0);

  $effect(() => {
    if (!agentVisible || AgentPanelComponent || agentPanelLoading || agentPanelLoadFailed) return;
    agentPanelLoading = true;
    void import('../agent/AgentPanel.svelte')
      .then((module) => {
        AgentPanelComponent = module.default;
      })
      .catch(() => {
        agentPanelLoadFailed = true;
      })
      .finally(() => {
        agentPanelLoading = false;
      });
  });

  function resizeAgentPanel(width: number): void {
    requestedAgentWidth = fitAgentPanelWidth(width, windowWidth, panelWidth);
    try {
      localStorage.setItem('yalqen:agent-panel-width', String(requestedAgentWidth));
    } catch {}
  }

  $effect.pre(() => {
    const target = panelWidth;
    const mode = `${tucked}|${sidebarVisible}`;
    const modeChanged = mode !== panelMode;
    const byPeek = modeChanged && collapsed === modeCollapsed;
    panelMode = mode;
    modeCollapsed = collapsed;
    stopPanelMotion();
    const from = untrack(() => shownWidth);
    if (!modeChanged || !animateModeChanges || untrack(() => prefersReducedMotion.current) || from === target) {
      shownWidth = target;
      panelSlide = pageSlide = 0;
      panelReflow = false;
      contentCollapsed = tucked;
      return;
    }
    const slides = untrack(() => device === null);
    const slideAt = (width: number) => (slides ? width - target : 0);
    panelSlide = pageSlide = slideAt(from);
    panelReflow = byPeek;
    if (!tucked) contentCollapsed = false;
    stopPanelMotion = moveSidebar({
      from,
      to: target,
      duration: byPeek ? PEEK_ANIMATION_MS : TUCK_ANIMATION_MS,
      ease: byPeek ? (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2) : (t) => 1 - (1 - t) ** 3,
      draw: (width) => {
        shownWidth = width;
        panelSlide = slideAt(width);
      },
      send: (width) => (pageSlide = slideAt(width)),
      done: () => {
        panelReflow = false;
        contentCollapsed = tucked;
      },
    });
  });
  const spanToolbar = $derived(sidebarVisible);
  const pageLeft = $derived(panelWidth + panelSlide);
  const splitPanes = $derived.by(() => {
    if (!spanToolbar || pageFullScreen || !activeTabId) return [];
    const groupIndex = splitGroups.findIndex((group) => group.includes(activeTabId));
    const ids: (string | null)[] = [...(splitGroups[groupIndex] ?? [activeTabId])];
    const weights = splitDrop ? undefined : (splitWeights?.[groupIndex] ?? undefined);
    if (splitDrop === 'left') ids.unshift(null);
    else if (splitDrop === 'right') ids.push(null);
    if (ids.length < 2) return [];
    const bounds = {
      x: pageLeft,
      y: 0,
      width: Math.max(0, windowWidth - pageLeft + (panelReflow ? 0 : panelSlide) - pageRightInset - agentReservedWidth),
      height: 0,
    };
    return ids.map((id, index) => {
      const { x, width } = slotRect(bounds, { index, count: ids.length, weights });
      return { tab: tabs.find((tab) => tab.id === id) ?? null, x, width };
    });
  });
  // Like Arc, a split keeps the sidebar address, which follows the focused pane.
  const navigationInSidebar = $derived(addressInSidebar && !collapsed);
  const toolbarHidden = $derived(navigationInSidebar || toolbarTucked);
  const cornerCaption = $derived(drawnCaption && !toolbarHidden && !pageFullScreen);
  let wcoTbrightInset = $derived(
    wcoTbUsable ? Math.max(0, windowWidth - wcoTbRect.x - wcoTbRect.width) : cornerCaption ? CORNER_CAPTION_WIDTH : 0,
  );
  let toolbarTone = $state<'light' | 'dark' | null>(null);
  // The buttons sit on the toolbar, which takes the page's color, unless a side panel fills that corner.
  const captionTone = $derived(sideVisible ? null : toolbarTone);
  const titlebarControls = $derived(`${Math.max(0, wcoTbrightInset - AGENT_SLOT_MARGIN)}px`);
  const chromeHeight = $derived(toolbarHidden ? edgeInset : CHROME_HEIGHT);
  const menuVisible = $derived(windowMenu && !pageFullScreen && !(sidebarVisible && (compact ? tucked : collapsed)));
  const menuInset = $derived(menuVisible ? CARD_PAGE_INSET + CONTROL_SIZE + 8 : 0);
  const blank = $derived(activeTab !== null && isNewTab(activeTab.url));
  syncRootTheme(
    () => browser,
    () => activeTab,
  );

  $effect.pre(() => {
    if (!stateReceived) return;
    window.yalqen.setLayout({
      panelWidth,
      panelSlide: pageSlide,
      chromeHeight,
      pageInset: edgeInset,
      pageRightInset,
      pageRadius: PAGE_RADIUS,
      agentPanelWidth: agentReservedWidth,
      reflow: panelReflow,
    });
  });

  $effect(() => {
    if (!canPeek) sidebarPeek.close();
    if (!canTuckToolbar) toolbarPeek.close();
  });

  // A double-click on empty sidebar space keeps a peeked sidebar, and it hands a kept sidebar back to the hover peek,
  // which stays open until the pointer leaves. The sidebar button instead hides the sidebar with no hover peek.
  function toggleSidebarByDoubleClick(event: MouseEvent): void {
    if (!sidebarVisible || tooNarrowForPanel || pageFullScreen || event.clientX >= shownWidth) return;
    if (
      (event.target as Element | null)?.closest(
        '.row, button, [role="button"], a, input, textarea, [contenteditable="true"]',
      )
    )
      return;
    if (tucked) return;
    if (!collapsed) sidebarPeek.hold();
    window.yalqen.send({ type: 'toggle-panel', opensOnHover: true });
  }

  function followCompactPointer({ leftEdge, topEdge, sidebar, toolbar }: CompactPointer): void {
    if (leftEdge && canPeek && !sidebarPeek.open) sidebarPeek.approach();
    else if (!leftEdge) sidebarPeek.retreat();
    if (topEdge && canTuckToolbar && !toolbarPeek.open) toolbarPeek.approach();
    else if (!topEdge) toolbarPeek.retreat();
    sidebarPeek.pointerAt(sidebar);
    toolbarPeek.pointerAt(toolbar);
  }

  onMount(() => {
    const offPointer = window.yalqen.onCompactPointer(followCompactPointer);
    const offState = onBrowserState((next) => {
      browser = reuseBrowserState(browser, next);
      fields.set(browser);
      if (stateReceived) return;
      stateReceived = true;
      requestAnimationFrame(() => (animateModeChanges = true));
    });
    try {
      const savedWidth = Number(localStorage.getItem('yalqen:agent-panel-width'));
      if (Number.isFinite(savedWidth) && savedWidth >= MIN_AGENT_PANEL_WIDTH) requestedAgentWidth = savedWidth;
    } catch {}
    return () => {
      offPointer();
      offState();
    };
  });
</script>

<svelte:window
  onresize={() => (windowWidth = window.innerWidth)}
  onpointermove={(event) => {
    sidebarPeek.pointerAt(event.clientX < shownWidth || event.buttons !== 0);
    toolbarPeek.pointerAt(event.clientY < chromeHeight || event.buttons !== 0);
  }}
  onpointerup={(event) => {
    sidebarPeek.pointerAt(event.clientX < shownWidth);
    toolbarPeek.pointerAt(event.clientY < chromeHeight);
  }}
  ondblclick={toggleSidebarByDoubleClick}
/>
<svelte:document
  onmouseleave={() => {
    sidebarPeek.pointerAt(false);
    toolbarPeek.pointerAt(false);
  }}
/>

{#snippet sidebarNavigation()}
  <SidebarNavigation
    tab={activeTab}
    height={CHROME_HEIGHT}
    leadingInset={Math.max(wcoTbleftInset, menuInset) - PAGE_INSET}
    caption={drawnCaption}
    maximized={windowMaximized}
  />
{/snippet}

<div
  class="shell"
  style:--page-right-inset="{pageRightInset}px"
  style:--card-top="{CARD_TOP}px"
  class:fills-corner={IS_WINDOWS}
  class:page-fills-corner={IS_WINDOWS && !sideVisible}
  class:fullscreen={pageFullScreen}
  class:with-agent={sideVisible}
  style:grid-template-columns={pageFullScreen
    ? 'minmax(0, 1fr)'
    : `${shownWidth}px minmax(0, 1fr)${sideVisible ? ` ${agentReservedWidth}px` : ''}`}
  style:grid-template-rows={pageFullScreen ? 'minmax(0, 1fr)' : `${chromeHeight}px minmax(0, 1fr)`}
>
  {#if !pageFullScreen}
    {#if sidebarVisible && !(tucked && contentCollapsed)}
      <TabPanel
        {tabs}
        {listOrder}
        {organizableTabs}
        {developer}
        {activeTabId}
        {selectedTabIds}
        {splitTabIds}
        {splitGroups}
        pageRect={() => pageElement?.getBoundingClientRect()}
        onSplitDrop={(next) => (splitDrop = next)}
        groups={tabGroups}
        slide={shownWidth - panelFullWidth}
        topInset={CHROME_HEIGHT}
        navigation={navigationInSidebar ? sidebarNavigation : undefined}
        {compact}
        {railMetrics}
        fullWidth={panelFullWidth}
        {agents}
        {downloads}
        {profile}
        {footerItems}
        {favorites}
        {liveFolders}
        {spaces}
        {activeSpaceId}
        {media}
        {pet}
        tabOf={(id) => fields.tab(id)}
      />
    {/if}
    {#if toolbarTucked}{:else if toolbarHidden}
      <div class="drag-strip"></div>
    {:else}
      <Toolbar
        bind:tone={toolbarTone}
        panelCollapsed={collapsed}
        panes={splitPanes}
        {developer}
        modeSwitch={browser.modeSwitch ?? false}
        sidePanelVisible={sideVisible}
        {activeTab}
        ready={stateReceived}
        agentAvailable={profile === 'developer'}
        {agentPanelOpen}
        {agentStatus}
        span={spanToolbar}
        leadingWidth={shownWidth - Math.max(wcoTbleftInset, menuInset) - PAGE_INSET}
        leadingInset={spanToolbar
          ? Math.max(wcoTbleftInset, menuInset)
          : Math.max(Math.max(0, wcoTbleftInset - shownWidth), menuInset)}
        alignLeading={!sidebarVisible && !IS_MAC}
        trailingInset={pageRightInset + (sideVisible ? 0 : wcoTbrightInset)}
        centerOffset={spanToolbar ? 0 : -shownWidth / 2}
      />
    {/if}
  {/if}
  {#if IS_MAC && windowFullScreen && !pageFullScreen}
    <!-- Full screen hides the native window buttons; Dia keeps them, so draw them where macOS puts them. -->
    <div class="traffic-lights">
      <button
        type="button"
        class="light close"
        aria-label={t('menu.closeWindow')}
        title={t('menu.closeWindow')}
        onclick={() => window.yalqen.send({ type: 'window-control', control: 'close' })}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true"><path d="m4.5 4.5 5 5m0-5-5 5" /></svg>
      </button>
      <span class="light minimize" aria-hidden="true"></span>
      <button
        type="button"
        class="light full-screen"
        aria-label={t('window.exitFullScreen')}
        title={t('window.exitFullScreen')}
        onclick={() => window.yalqen.send({ type: 'window-control', control: 'exit-full-screen' })}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7.6 3.8h2.6v2.6zM6.4 10.2H3.8V7.6z" /></svg>
      </button>
    </div>
  {/if}
  {#if cornerCaption}
    <div
      class="caption-corner"
      class:surface-light={captionTone === 'light'}
      class:surface-dark={captionTone === 'dark'}
      style:height="{CHROME_HEIGHT}px"
    >
      <CaptionButtons maximized={windowMaximized} />
    </div>
  {/if}
  {#if menuVisible}
    <div class="menu-button" style:height="{CHROME_HEIGHT}px"><MenuButton /></div>
  {/if}
  {#if canPeek && !sidebarPeek.open && edgeInset > 0}
    <div
      class="peek-edge"
      style:top="{chromeHeight}px"
      style:width="{edgeInset}px"
      aria-hidden="true"
      onpointerenter={(event) => {
        if (event.buttons === 0) sidebarPeek.approach();
      }}
      onpointerleave={() => sidebarPeek.retreat()}
    ></div>
  {/if}
  {#if toolbarTucked}
    <div
      class="peek-edge top"
      style:height="{tucked ? edgeInset : CHROME_HEIGHT}px"
      style:right={tucked ? '0' : undefined}
      style:width={tucked ? undefined : `${shownWidth}px`}
      aria-hidden="true"
      onpointerenter={(event) => {
        if (event.buttons === 0) toolbarPeek.approach();
      }}
      onpointerleave={() => toolbarPeek.retreat()}
    ></div>
    {#if !tucked}
      <div
        class="peek-edge top"
        style:height="{edgeInset}px"
        style:right="0"
        style:left="{shownWidth}px"
        aria-hidden="true"
        onpointerenter={(event) => {
          if (event.buttons === 0) toolbarPeek.approach();
        }}
        onpointerleave={() => toolbarPeek.retreat()}
      ></div>
    {/if}
  {/if}
  {#if devToolsDivider}<DevToolsDivider rect={devToolsDivider} />{/if}
  {#each splitPanes as pane, index (index)}
    {#if pane.tab?.id === activeTabId}
      <div
        class="pane-ring"
        style:left="{pane.x}px"
        style:width="{pane.width}px"
        style:top={toolbarHidden ? `${chromeHeight}px` : undefined}
        aria-hidden="true"
      ></div>
    {/if}
  {/each}
  {#if !splitDrop}
    {#each splitPanes.slice(0, -1) as pane, index (index)}
      <div
        class="split-divider"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('window.resizeSplit')}
        style:left="{pane.x + pane.width}px"
        onpointerdown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onpointermove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            window.yalqen.send({ type: 'resize-split', index, x: event.clientX });
        }}
        onpointerup={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
      ></div>
    {/each}
  {/if}
  <section
    bind:this={pageElement}
    class="page"
    class:blank
    class:split={splitPanes.length > 1}
    style:margin={pageFullScreen ? '0' : `0 ${pageRightInset + sidePanelWidth}px ${edgeInset}px 0`}
    style:border-radius={pageFullScreen || splitPanes.length > 1
      ? '0'
      : blank && !toolbarHidden
        ? `0 0 ${PAGE_RADIUS}px ${PAGE_RADIUS}px`
        : `${PAGE_RADIUS}px`}
  >
    {#each splitPanes as pane, index (index)}
      <div
        class="pane-bg"
        style:left="{pane.x - pageLeft}px"
        style:width="{pane.width}px"
        style:border-radius={toolbarHidden ? `${PAGE_RADIUS}px` : `0 0 ${PAGE_RADIUS}px ${PAGE_RADIUS}px`}
      ></div>
    {/each}
    <div class="viewport" aria-hidden="true">
      {#if splitDrop}<div class="split-drop" class:left={splitDrop === 'left'}></div>{/if}
      {#if device}
        {#if !device.resizable}
          <div
            class="device-label"
            style:left="{device.x - DEVICE_BEZEL}px"
            style:top="{device.y - DEVICE_BEZEL - 20}px"
            style:width="{device.viewWidth + 2 * DEVICE_BEZEL}px"
          >
            {device.label} · {deviceSize(device)}
          </div>
        {/if}
        <div
          class="device"
          style:left="{device.x - DEVICE_BEZEL}px"
          style:top="{device.y - DEVICE_BEZEL}px"
          style:width="{device.viewWidth + 2 * DEVICE_BEZEL}px"
          style:height="{device.viewHeight + 2 * DEVICE_BEZEL}px"
          style:border-radius="{Math.round(device.cornerRadius * device.scale) + DEVICE_BEZEL}px"
        ></div>
      {/if}
    </div>
    {#if device?.resizable}
      <DeviceControls {device} bezel={DEVICE_BEZEL} />
    {/if}
  </section>
  {#if bookmarksVisible && bookmarksPanel}
    <div class="agent-slot" id="bookmarks-panel" style:--titlebar-controls={titlebarControls}>
      <BookmarksPanel view={bookmarksPanel} {tabs} {activeTabId} />
    </div>
  {/if}
  <div class="agent-slot" id="agent-panel" hidden={!agentVisible} style:--titlebar-controls={titlebarControls}>
    <!-- A floating panel lives in its own view; mounting it here too would run a second chat and terminal. -->
    {#if floatingAgent}{:else if AgentPanelComponent}
      <AgentPanelComponent
        open={agentVisible}
        session={agentSession}
        chat={agentChat}
        providers={agentProviders}
        run={projectRun}
        elements={agentElements}
        terminal={agentTerminal}
        projectId={agentProjectId}
        conversationId={agentConversationId}
        backgroundChats={agentBackgroundChats}
        {tabs}
        {developer}
        {activeTab}
        width={agentWidth}
        onresize={resizeAgentPanel}
      />
    {:else}
      <div class="agent-loading" role="status">
        <p>{t(agentPanelLoadFailed ? 'agentPanel.loadFailed' : 'agentPanel.loading')}</p>
        {#if agentPanelLoadFailed}
          <Button size="sm" onclick={() => (agentPanelLoadFailed = false)}>{t('agentPanel.retry')}</Button>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .shell {
    position: relative;
    display: grid;
    grid-template-areas:
      'panel bar'
      'panel page';
    height: 100%;
    background: var(--chrome-base);
    transition: background-color var(--transition);
  }

  :global(:root:not([data-mode='private'])) .shell {
    isolation: isolate;
    background-image: linear-gradient(to bottom, var(--card-sidebar-top), var(--card-sidebar-bottom));
  }

  :global(:root[data-frame]:not([data-mode='private'])) .shell {
    background-image: var(--frame-gradient);
  }

  :global(:root:not([data-mode='private'])) .shell::before {
    position: absolute;
    z-index: -1;
    inset: 0;
    pointer-events: none;
  }

  :global(:root[data-frame-texture='grain']:not([data-mode='private'])) .shell::before {
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    content: '';
    mix-blend-mode: overlay;
    opacity: calc(var(--frame-texture-strength) * 0.6);
  }

  :global(:root[data-frame-texture='dots']:not([data-mode='private'])) .shell::before {
    background: radial-gradient(circle, rgb(from var(--text) r g b / 0.5) 0.8px, transparent 1.4px) 0 0 / 8px 8px;
    content: '';
    opacity: var(--frame-texture-strength);
  }

  :global(:root[data-material='glass']:not([data-mode='private'])) .shell {
    background-color: transparent;
  }

  .caption-corner {
    position: absolute;
    top: 0;
    right: 8px;
    display: flex;
    align-items: center;
    z-index: var(--z-raised);
  }

  .caption-corner.surface-light {
    --text: #1a1b1e;
  }

  .caption-corner.surface-dark {
    --text: #f3f3f4;
  }

  .peek-edge {
    position: absolute;
    left: 0;
    bottom: 0;
    z-index: var(--z-raised);
    -webkit-app-region: no-drag;
  }

  .peek-edge.top {
    top: 0;
    bottom: auto;
  }

  .menu-button {
    position: absolute;
    top: 0;
    left: 8px;
    display: flex;
    align-items: center;
    z-index: var(--z-raised);
  }

  .menu-button :global(.icon-btn) {
    border-radius: var(--radius-md);
  }

  /* Like Dia, the side panel is a full-height card beside the page, with its header on the toolbar row. */
  .shell.with-agent {
    grid-template-areas:
      'panel bar agent'
      'panel page agent';
  }

  .traffic-lights {
    position: absolute;
    z-index: 3;
    /* Same circles as the native buttons at WINDOW_CONTROLS_INSET in window.ts. */
    top: 20px;
    left: 18px;
    display: flex;
    gap: 9px;
    -webkit-app-region: no-drag;
  }

  .light {
    display: grid;
    place-items: center;
    width: 14px;
    height: 14px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-round);
    box-shadow: inset 0 0 0 0.5px rgb(0 0 0 / 0.2);
  }

  .light svg {
    width: 14px;
    height: 14px;
    fill: rgb(0 0 0 / 0.55);
    stroke: rgb(0 0 0 / 0.55);
    stroke-width: 1.2;
    stroke-linecap: round;
    opacity: 0;
  }

  .traffic-lights:hover .light svg {
    opacity: 1;
  }

  .light.close {
    background: #ff5f57;
  }

  .light.close svg {
    fill: none;
  }

  .light.minimize {
    background: #febc2e;
  }

  .light.full-screen {
    background: #28c840;
  }

  .light.full-screen svg {
    stroke: none;
  }

  .drag-strip {
    grid-area: bar;
    -webkit-app-region: drag;
  }

  .agent-slot {
    grid-area: agent;
    min-width: 0;
    min-height: 0;
    margin: 0 8px 8px 0;
  }

  .shell.with-agent:not(.fullscreen) .agent-slot {
    margin-top: var(--card-top);
  }

  .shell.fills-corner .agent-slot {
    --card-right-radius: 0;
    margin-right: 0;
  }

  .agent-slot[hidden] {
    display: none;
  }

  .agent-loading {
    display: grid;
    place-content: center;
    height: 100%;
    padding: 20px;
    border-radius: 16px var(--card-right-radius, 16px) var(--card-right-radius, 16px) 16px;
    background: var(--page);
    box-shadow: var(--page-shadow);
    color: var(--text-muted);
    text-align: center;
  }

  :global([data-material='glass']) .agent-loading {
    background: transparent;
    box-shadow: none;
  }

  .shell.fullscreen {
    grid-template-areas: 'page';
  }

  .page {
    position: relative;
    display: flex;
    grid-area: page;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--page);
  }

  .page.split {
    background: transparent;
  }

  /* Outside the toolbar on purpose: a ring inside its drag region would turn page clicks into window drags. */
  .pane-ring {
    position: fixed;
    top: var(--card-top);
    bottom: 7px;
    z-index: var(--z-raised);
    border-radius: var(--radius-lg);
    box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--accent) 70%, transparent);
    pointer-events: none;
  }

  .split-divider {
    position: fixed;
    top: var(--card-top);
    bottom: 7px;
    z-index: var(--z-sticky);
    width: 6px;
    cursor: col-resize;
    -webkit-app-region: no-drag;
  }

  .split-divider::after {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 2px;
    height: 32px;
    border-radius: 1px;
    background: var(--text-muted);
    content: '';
    opacity: 0;
    transform: translate(-50%, -50%);
    transition: opacity var(--transition);
  }

  .split-divider:hover::after {
    opacity: 0.6;
  }

  .pane-bg {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--page);
  }

  .page.blank {
    background: var(--page-veil);
  }

  :global(:root[data-mode='developer']) .page {
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--accent) 85%, transparent),
      0 0 18px -2px color-mix(in srgb, var(--accent) 60%, transparent),
      0 0 42px -6px color-mix(in srgb, var(--accent) 35%, transparent);
  }

  .page.split .viewport,
  .page.blank .viewport {
    background: transparent;
  }

  .split-drop {
    position: absolute;
    inset: 0 0 0 50%;
    border-radius: inherit;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    box-shadow: inset 0 0 0 2px var(--accent);
  }

  .split-drop.left {
    inset: 0 50% 0 0;
  }

  .viewport {
    position: relative;
    flex: 1;
    min-height: 0;
    background: var(--page-empty);
  }

  .device {
    position: absolute;
    background: #1d1d1b;
    box-shadow:
      0 8px 32px rgb(0 0 0 / 0.18),
      0 0 0 1px rgb(0 0 0 / 0.2);
  }

  .device-label {
    position: absolute;
    height: 16px;
    overflow: hidden;
    color: var(--text-muted);
    font-size: var(--font-size-small);
    line-height: 16px;
    text-align: center;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
