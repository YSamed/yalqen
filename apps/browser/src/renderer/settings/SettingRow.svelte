<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../ui/Icon.svelte';

  let {
    title,
    hint,
    detail,
    detailError = false,
    labelFor,
    stacked = false,
    group,
    children,
  }: {
    title: string;
    hint?: string;
    detail?: string;
    detailError?: boolean;
    labelFor?: string;
    stacked?: boolean;
    /** Rows with the same name only make sense together, so a search that finds one shows them all. */
    group?: string;
    children: Snippet;
  } = $props();
  const hintId = $props.id();
</script>

{#snippet text()}
  <span class="title">
    <span>{title}</span>
    {#if hint}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
      <span class="info" tabindex="0" role="note" aria-describedby={hintId} onclick={(event) => event.preventDefault()}>
        <Icon name="info" size={14} />
        <span class="popover" id={hintId}>{hint}</span>
      </span>
    {/if}
  </span>
  {#if detail}<span class={detailError ? 'error' : 'hint'}>{detail}</span>{/if}
{/snippet}

<div class="row" class:stacked data-group={group}>
  {#if labelFor}
    <label for={labelFor} class="label">{@render text()}</label>
  {:else}
    <span class="label">{@render text()}</span>
  {/if}
  {@render children()}
</div>

<style>
  .title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .info {
    position: relative;
    display: inline-flex;
    color: var(--text-muted);
    border-radius: var(--radius-round);
    cursor: help;
  }

  .info:focus-visible {
    outline: 2px solid var(--focus, var(--accent));
    outline-offset: 1px;
  }

  .popover {
    position: absolute;
    z-index: var(--z-overlay);
    top: calc(100% + 6px);
    left: -8px;
    width: max-content;
    max-width: 340px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: var(--surface-menu, var(--surface-strong));
    box-shadow: var(--page-shadow);
    color: var(--text);
    font-size: var(--font-size-small);
    line-height: 1.4;
    white-space: normal;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition:
      opacity var(--transition),
      visibility var(--transition);
  }

  .info:hover .popover,
  .info:focus-visible .popover {
    opacity: 1;
    visibility: visible;
  }

  @media (prefers-reduced-motion: reduce) {
    .popover {
      transition: none;
    }
  }
</style>
