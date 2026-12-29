<script lang="ts">
  import { t } from '../../shared/i18n';
  import type { CommandBarAction, SidebarMenu } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';

  let {
    menu,
    query,
    onaction,
    ondragextension,
  }: {
    menu: SidebarMenu;
    query: string;
    onaction: (action: CommandBarAction) => void;
    ondragextension: (id: string | null) => void;
  } = $props();

  const needle = $derived(query.trim().toLocaleLowerCase());
  const shown = $derived(
    needle ? menu.extensions.filter(({ title }) => title.toLocaleLowerCase().includes(needle)) : menu.extensions,
  );

  function startDrag(event: DragEvent, id: string): void {
    const transfer = event.dataTransfer;
    if (transfer) {
      transfer.setData('application/x-yalqen-extension', id);
      transfer.effectAllowed = 'copy';
      const icon = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.icon');
      if (icon) transfer.setDragImage(icon, icon.offsetWidth / 2, icon.offsetHeight / 2);
    }
    ondragextension(id);
  }
</script>

{#each shown as extension (extension.id)}
  <div class="extension">
    <button
      type="button"
      class="item menu-item"
      class:off={!extension.enabled}
      aria-disabled={!extension.enabled}
      draggable={menu.footer !== null}
      onclick={() => extension.enabled && onaction({ type: 'run-extension', id: extension.id })}
      oncontextmenu={(event) => {
        event.preventDefault();
        onaction({ type: 'open-extension-menu', id: extension.id });
      }}
      ondragstart={(event) => startDrag(event, extension.id)}
      ondragend={() => ondragextension(null)}
    >
      <span class="icon">
        {#if extension.icon}<img src={extension.icon} alt="" draggable="false" />{:else}<Icon name="extensions" />{/if}
      </span>
      <span class="label">{extension.title}</span>
    </button>
    <IconButton
      icon="more"
      tone="muted"
      label={t('extensionsPanel.moreLabel', { name: extension.title })}
      onclick={() => onaction({ type: 'open-extension-menu', id: extension.id })}
    />
  </div>
{:else}
  <p class="empty">{needle ? t('sidebarMenu.noResults') : t('extensionsPanel.empty')}</p>
{/each}
{#if !needle}
  <div class="divider"></div>
  <button
    type="button"
    class="item menu-item"
    onclick={() => onaction({ type: 'sidebar-command', command: 'extensions-store' })}
  >
    <span class="icon"><Icon name="extensions" /></span>
    <span class="label">{t('extensions.openStore')}</span>
  </button>
  <button
    type="button"
    class="item menu-item"
    onclick={() => onaction({ type: 'sidebar-command', command: 'extensions-manage' })}
  >
    <span class="icon"><Icon name="settings" /></span>
    <span class="label">{t('extensions.manage')}</span>
  </button>
{/if}

<style>
  .extension {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .extension .item {
    flex: 1;
    min-width: 0;
  }

  .item.off .label,
  .item.off .icon {
    opacity: 0.5;
  }
</style>
