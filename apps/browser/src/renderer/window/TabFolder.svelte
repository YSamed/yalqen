<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  import { t } from '../../shared/i18n';
  import type { TabGroup } from '../../shared/tab-groups';
  import type { TabSnapshot } from '../../shared/types';
  import type { TabDrag } from './tab-drag.svelte';
  import Icon from '../ui/Icon.svelte';

  let {
    group,
    entries,
    depth,
    reason,
    drag,
    favicon,
    renaming = $bindable(),
    renameValue = $bindable(),
    children,
  }: {
    group: TabGroup;
    entries: TabSnapshot[];
    depth: number;
    reason: string | undefined;
    drag: TabDrag;
    favicon: Snippet<[TabSnapshot, number]>;
    renaming: string | null;
    renameValue: string;
    children: Snippet;
  } = $props();
  const send = window.yalqen.send;

  function startRename(name: string): void {
    renaming = name;
    renameValue = name;
  }

  function commitRename(): void {
    if (renaming === null) return;
    const name = renaming;
    renaming = null;
    if (renameValue.trim() && renameValue !== name) send({ type: 'rename-tab-group', name, next: renameValue });
  }

  function focusSelect(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }
</script>

<div
  class="folder"
  class:open={!group.collapsed}
  class:organized={reason !== undefined}
  class:slot-before={drag.folderSlot?.target === group.name && !drag.folderSlot.after}
  class:slot-after={drag.folderSlot?.target === group.name && drag.folderSlot.after}
  data-folder-card={group.name}
  data-folder-parent={group.parent ?? undefined}
  style:margin-inline-start={depth ? `${depth * 12}px` : undefined}
>
  {#if reason !== undefined}<span class="organize-ring" aria-hidden="true"></span>{/if}
  {#if renaming === group.name}
    <input
      class="group-rename"
      aria-label={t('tabPanel.renameFolder')}
      maxlength="80"
      bind:value={renameValue}
      use:focusSelect
      onblur={commitRename}
      onkeydown={(e) => {
        if (e.key === 'Enter') commitRename();
        else if (e.key === 'Escape') renaming = null;
        e.stopPropagation();
      }}
    />
  {:else}
    <button
      class="group-heading"
      class:drop-target={drag.dropFolder === group.name}
      data-folder={group.name}
      title={group.name}
      aria-label={`${group.name} (${group.count})`}
      aria-expanded={!group.collapsed}
      onclick={() => send({ type: 'toggle-tab-group', name: group.name })}
      ondblclick={() => startRename(group.name)}
      onpointerdown={(e) => drag.pressFolder(e, group.name)}
      oncontextmenu={(e) => {
        e.preventDefault();
        send({ type: 'open-folder-menu', name: group.name });
      }}
      onkeydown={(e) => e.key === 'F2' && startRename(group.name)}
    >
      <Icon name="folder" size={15} />
      <span class="folder-name">{group.name}</span>
      <Icon name={group.collapsed ? 'down' : 'up'} size={12} />
      {#if group.collapsed}
        <span class="folder-peek" aria-hidden="true">
          {#each entries.slice(0, 3) as tab (tab.id)}{@render favicon(tab, 14)}{/each}
        </span>
        <small>{group.count}</small>
      {/if}
    </button>
    {#if reason}
      <p class="folder-reason" role="status" out:fade={{ duration: 400 }}>
        {reason}
      </p>
    {/if}
  {/if}
  {@render children()}
</div>

<style>
  .group-heading {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    justify-content: space-between;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text-muted);
    padding: 6px;
    font-size: var(--text-sm);
    margin: 6px 0 3px;
  }
  .group-heading.drop-target,
  .group-rename:focus {
    outline: 2px solid var(--accent);
  }
  .group-rename {
    flex: none;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    padding: 6px;
    font-size: var(--text-sm);
    margin: 6px 0 3px;
  }
  .group-heading span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .group-heading small {
    font-size: var(--text-2xs);
  }

  .folder {
    position: relative;
    flex: none;
    margin: 4px 0;
    padding: 2px 4px 4px;
    border-radius: var(--radius-xl);
    background: var(--card-tile);
  }

  /* The same silver light as the command bar's ChatGPT mode runs once around a folder the organizer just made. */
  .organize-ring {
    --organize-silver: light-dark(rgb(16 18 24 / 0.75), #fff);
    position: absolute;
    inset: 0;
    z-index: 1;
    padding: 1.5px;
    border-radius: inherit;
    background: light-dark(rgb(16 18 24 / 0.1), rgb(255 255 255 / 0.12));
    container-type: size;
    mask:
      linear-gradient(#000 0 0) content-box exclude,
      linear-gradient(#000 0 0);
    pointer-events: none;
    animation: organize-ring 3.6s ease-in-out forwards;
  }
  /* Turns as a whole, like the organize hint's light, so a busy interface does not stop it. */
  .organize-ring::before {
    position: absolute;
    top: 50%;
    left: 50%;
    width: calc(100cqw + 100cqh);
    aspect-ratio: 1;
    background: conic-gradient(transparent 0deg, var(--organize-silver) 50deg, transparent 110deg);
    content: '';
    translate: -50% -50%;
  }

  .folder-reason {
    margin: -3px 8px 4px 0;
    padding-inline-start: 29px;
    overflow: hidden;
    color: color-mix(in srgb, var(--text) 85%, transparent);
    font-size: var(--text-xs);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .folder-reason::first-letter {
    text-transform: uppercase;
  }

  @media (prefers-reduced-motion: no-preference) {
    .organize-ring::before {
      animation: organize-spin 1.4s linear infinite;
    }
    .folder.organized .folder-name {
      animation: organize-write 520ms 180ms ease-out both;
    }
    .folder-reason {
      animation: organize-write 420ms 520ms ease-out both;
    }
  }

  @keyframes organize-spin {
    to {
      rotate: 1turn;
    }
  }

  @keyframes organize-ring {
    0% {
      opacity: 0;
    }
    10%,
    75% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }

  @keyframes organize-write {
    from {
      clip-path: inset(0 100% 0 0);
    }
    to {
      clip-path: inset(0 0 0 0);
    }
  }

  .folder.slot-before::before,
  .folder.slot-after::after {
    content: '';
    position: absolute;
    right: 4px;
    left: 4px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  .folder.slot-before::before {
    top: -4px;
  }

  .folder.slot-after::after {
    bottom: -4px;
  }

  .folder:not(.open) {
    padding-bottom: 2px;
  }

  .folder .group-heading {
    justify-content: flex-start;
    gap: 8px;
    width: 100%;
    margin: 0;
    padding: 8px 6px;
    background: transparent;
    color: var(--text);
    font-size: var(--text-lg);
  }

  .folder .folder-name {
    flex: 0 1 auto;
  }

  .folder-peek {
    display: flex;
    gap: 3px;
    margin-left: auto;
  }

  .group-heading :global(svg),
  .folder-peek,
  .group-heading small {
    flex: none;
  }

  .folder .group-heading small {
    color: var(--text-muted);
    font-size: var(--text-md);
  }
</style>
