<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '../../shared/i18n';
  import type { TabId, TabSnapshot } from '../../shared/types';
  import IconButton from '../ui/IconButton.svelte';

  let {
    members,
    activeTabId,
    label,
    selectTab,
    favicon,
  }: {
    members: TabSnapshot[];
    activeTabId: TabId | null;
    label(tab: TabSnapshot): string;
    selectTab(event: MouseEvent, id: TabId): void;
    favicon: Snippet<[TabSnapshot, number, boolean]>;
  } = $props();
  const send = window.yalqen.send;
</script>

<div class="split-row" class:compact={members.length > 2} style:--split-count={members.length}>
  {#each members as member (member.id)}
    <div class="split-half">
      <button
        class="split-select"
        title={member.url}
        aria-label={label(member)}
        aria-current={member.id === activeTabId ? 'page' : undefined}
        onclick={(e) => selectTab(e, member.id)}
        onauxclick={(e) => e.button === 1 && send({ type: 'close-tab', id: member.id })}
      >
        {@render favicon(member, 16, member.unread)}
        <span class="title">{member.title}</span>
      </button>
      <IconButton
        size="sm"
        tone="muted"
        icon="close"
        class="split-close"
        label={t('tabPanel.close')}
        title={t('tabPanel.closeTitle')}
        onclick={() => send({ type: 'close-tab', id: member.id })}
      />
    </div>
  {/each}
  <IconButton
    size="sm"
    variant="surface"
    icon="separate"
    class="split-separate"
    label={t('toolbar.separateTabs')}
    onclick={() => send({ type: 'unsplit-tab', id: members[0].id })}
  />
</div>

<style>
  .split-row {
    position: relative;
    display: flex;
    flex: 1;
    min-width: 0;
    height: 100%;
  }

  .split-half {
    position: relative;
    display: flex;
    flex: 1 1 0;
    min-width: 0;
  }

  .split-select {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 0 8px;
    border: 0;
    border-radius: var(--radius-lg);
    background: transparent;
    color: inherit;
    font-size: var(--text-lg);
    text-align: left;
  }

  .split-select .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .split-row.compact .split-select {
    justify-content: center;
    padding: 0;
  }

  .split-row.compact .title {
    display: none;
  }

  .split-half :global(.split-close) {
    position: absolute;
    top: 50%;
    left: 5px;
    transform: translateY(-50%);
    opacity: 0;
    pointer-events: none;
  }

  .split-row.compact .split-half :global(.split-close) {
    left: 50%;
    transform: translate(-50%, -50%);
  }

  /* Between the first two tabs, clear of the second one's close button. */
  .split-row :global(.split-separate) {
    position: absolute;
    top: 50%;
    left: calc(100% / var(--split-count));
    transform: translate(-85%, -50%);
    opacity: 0;
    pointer-events: none;
  }

  :global(.row:is(:hover, :has(:focus-visible))) .split-row :global(.split-separate) {
    opacity: 1;
    pointer-events: auto;
  }

  :global(.row:is(:hover, :has(:focus-visible))) .split-half :global(.split-close) {
    opacity: 1;
    pointer-events: auto;
  }

  :global(.row:is(:hover, :has(:focus-visible))) .split-select :global(.favicon) {
    visibility: hidden;
  }

  :global(.row.private) .title {
    font-style: italic;
  }
</style>
