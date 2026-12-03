<script lang="ts">
  import type { TabSnapshot } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { isNewTab, siteLabel } from './format';
  import LoadProgress from './LoadProgress.svelte';
  import NavigationButtons from './NavigationButtons.svelte';
  import PanelToggle from './PanelToggle.svelte';

  let { tab, height, leadingInset }: { tab: TabSnapshot | null; height: number; leadingInset: number } = $props();

  const send = window.yalqen.send;
  const blank = $derived(!tab || isNewTab(tab.url));
</script>

<div class="navigation">
  <div class="buttons" style:height="{height}px" style:padding-left="{leadingInset}px">
    <PanelToggle collapsed={false} />
    <NavigationButtons {tab} />
  </div>
  <button
    class="address"
    class:blank
    title={t('toolbar.addressTitle')}
    onclick={() => send({ type: 'open-address' })}
    oncontextmenu={(event) => {
      event.preventDefault();
      if (!blank) send({ type: 'open-site-info' });
    }}
  >
    {#key tab?.id}<LoadProgress loading={tab?.loading ?? false} />{/key}
    <span class="label">{tab && !blank ? siteLabel(tab) : t('commandBar.placeholder')}</span>
  </button>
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

  .buttons :global(.icon-btn) {
    /* Four buttons must fit beside the traffic lights without a wider sidebar. */
    width: 24px;
    height: 24px;
    border-radius: 6px;
    background: transparent;
    box-shadow: none;
    color: rgb(from var(--text) r g b / 0.5);
  }

  .buttons :global(.icon-btn.panel-toggle) {
    margin-right: auto;
    color: rgb(from var(--text) r g b / 0.82);
  }

  .buttons :global(.icon-btn:hover:not(:disabled)) {
    background-color: var(--surface-hover);
  }

  .buttons :global(.icon-btn:disabled) {
    opacity: 0.5;
  }

  .buttons :global(.icon-btn svg) {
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
    border-radius: 10px;
    background: var(--card-tile);
    color: rgb(from var(--text) r g b / 0.8);
    font: inherit;
    font-size: 14px;
    -webkit-app-region: no-drag;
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
