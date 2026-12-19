<script lang="ts">
  import type { TabSnapshot } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { anchorRect } from './anchor';
  import { isNewTab, siteLabel } from './format';
  import LoadProgress from './LoadProgress.svelte';
  import CaptionButtons from './CaptionButtons.svelte';
  import NavigationButtons from './NavigationButtons.svelte';
  import PanelToggle from './PanelToggle.svelte';
  import PromptChip from './PromptChip.svelte';
  import TranslateButton from './TranslateButton.svelte';

  let {
    tab,
    height,
    leadingInset,
    caption = false,
    maximized = false,
  }: {
    tab: TabSnapshot | null;
    height: number;
    leadingInset: number;
    caption?: boolean;
    maximized?: boolean;
  } = $props();

  const send = window.yalqen.send;
  const blank = $derived(!tab || isNewTab(tab.url));
</script>

<div class="navigation">
  <div class="buttons" class:drawn-caption={caption} style:height="{height}px" style:padding-left="{leadingInset}px">
    <PanelToggle collapsed={false} />
    {#if caption}<CaptionButtons {maximized} />{:else}<NavigationButtons {tab} />{/if}
  </div>
  <div class="address-row" class:with-navigation={caption} data-prompt-anchor>
    {#if caption}<span class="inline-navigation"><NavigationButtons {tab} /></span>{/if}
    <button
      class="address"
      class:blank
      class:translatable={!blank && tab?.translation.available}
      title={t('toolbar.addressTitle')}
      onclick={() => send({ type: 'open-address' })}
      oncontextmenu={(event) => {
        event.preventDefault();
        if (!blank) send({ type: 'open-site-info', anchor: anchorRect(event.currentTarget) });
      }}
    >
      {#key tab?.id}<LoadProgress loading={tab?.loading ?? false} since={tab?.loadingSince} />{/key}
      <span class="label">{tab && !blank ? siteLabel(tab) : t('commandBar.placeholder')}</span>
    </button>
    {#if tab && !blank}
      <span class="slot">
        {#if tab.prompt}<PromptChip badge={tab.prompt} />{/if}
        <TranslateButton {tab} size="sm" />
      </span>
    {/if}
  </div>
</div>

<style>
  .navigation {
    flex: none;
    -webkit-app-region: drag;
  }

  .buttons {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-top: var(--card-top);
  }

  /* The drawn row lines up with the app menu button, which has no card offset. */
  .buttons.drawn-caption {
    padding-top: 0;
  }

  .buttons :global(.icon-btn),
  .inline-navigation :global(.icon-btn) {
    /* Four buttons must fit beside the traffic lights without a wider sidebar. */
    width: 24px;
    height: 24px;
    border-radius: var(--radius-sm);
    background: transparent;
    box-shadow: none;
    color: rgb(from var(--text) r g b / 0.5);
  }

  .buttons :global(.icon-btn.panel-toggle) {
    margin-right: auto;
    color: rgb(from var(--text) r g b / 0.82);
  }

  .buttons :global(.icon-btn:hover:not(:disabled)),
  .inline-navigation :global(.icon-btn:hover:not(:disabled)) {
    background-color: var(--surface-hover);
  }

  .buttons :global(.icon-btn:disabled),
  .inline-navigation :global(.icon-btn:disabled) {
    opacity: 0.5;
  }

  .buttons :global(.icon-btn svg),
  .inline-navigation :global(.icon-btn svg) {
    stroke-width: 1.15;
  }

  .address {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    height: 36px;
    margin: 1px 0 4px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--radius-lg);
    background: var(--card-tile);
    color: rgb(from var(--text) r g b / 0.8);
    font: inherit;
    font-size: var(--text-lg);
    -webkit-app-region: no-drag;
  }

  .address-row {
    position: relative;
  }

  /* Windows and Linux keep the window buttons on the top row, so navigation moves into the address field. */
  .address-row.with-navigation {
    display: flex;
    align-items: center;
    height: 36px;
    margin: 1px 0 4px;
    padding-left: 4px;
    border-radius: var(--radius-lg);
    background: var(--card-tile);
  }

  .inline-navigation {
    display: flex;
    flex: none;
    -webkit-app-region: no-drag;
  }

  .with-navigation .address {
    min-width: 0;
    height: 100%;
    margin: 0;
    padding-left: 6px;
    background: transparent;
  }

  .address.translatable {
    padding-right: 34px;
  }

  .slot :global(.translate) {
    transition: opacity var(--transition);
  }

  .address-row:not(:hover, :focus-within) .slot :global(.translate) {
    opacity: 0;
  }

  .slot {
    position: absolute;
    display: flex;
    top: 8px;
    right: 7px;
  }

  .address:hover {
    background-image: linear-gradient(var(--surface-hover) 0 0);
  }

  .address.blank {
    color: var(--text-muted);
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
