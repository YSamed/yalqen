<script lang="ts">
  import { displayHost } from '../../shared/hosts';
  import { t } from '../../shared/i18n';
  import type { AgentChatImage, AgentElementRef } from '../../shared/agent';
  import type { TabId, TabSnapshot } from '../../shared/types';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import ElementChip from './ElementChip.svelte';

  let {
    images,
    attachments,
    elements,
    pageContext,
    imageRejected,
    attachmentChanged,
    onremoveimage,
    onremovetab,
  }: {
    images: AgentChatImage[];
    attachments: TabSnapshot[];
    elements: AgentElementRef[];
    pageContext: TabSnapshot | null;
    imageRejected: boolean;
    attachmentChanged: boolean;
    onremoveimage(image: AgentChatImage): void;
    onremovetab(id: TabId): void;
  } = $props();
</script>

{#if images.length}
  <div class="thumbnails">
    {#each images as image, index (index)}
      <div class="thumbnail">
        <img src={image.thumbnail} alt="" />
        <IconButton size="sm" icon="close" label={t('agentChat.removeImage')} onclick={() => onremoveimage(image)} />
      </div>
    {/each}
  </div>
{/if}
{#if imageRejected}<p class="image-hint" role="status">{t('agentChat.imageRejected')}</p>{/if}
{#if attachmentChanged}<p class="image-hint" role="status">{t('agentChat.tabChanged')}</p>{/if}
{#if pageContext}
  <div class="page-context" title={pageContext.url}>
    <span class="page-icon">
      {#if pageContext.faviconUrl}<img src={pageContext.faviconUrl} alt="" />{:else}<Icon name="globe" size={14} />{/if}
    </span>
    <span class="page-text"><span>{pageContext.title}</span><small>{displayHost(pageContext.url)}</small></span>
  </div>
{/if}
{#if attachments.length || elements.length}
  <div class="chips">
    {#each attachments as attachment (attachment.id)}
      <div class="attachment" title={attachment.url}>
        <Icon name="globe" size={12} /><span class="attachment-text">
          <span>{attachment.title}</span><small>{displayHost(attachment.url)}</small>
        </span><IconButton
          size="sm"
          icon="close"
          label={t('agentChat.removeTab')}
          onclick={() => onremovetab(attachment.id)}
        />
      </div>
    {/each}
    {#each elements as element (element.id)}
      <ElementChip {element} onremove={() => void window.yalqen.removeAgentElement(element.id)} />
    {/each}
  </div>
{/if}

<style>
  .thumbnails {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 8px;
  }
  .thumbnails img {
    display: block;
    width: 56px;
    height: 56px;
    border-radius: var(--radius-md);
    object-fit: cover;
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .thumbnail {
    position: relative;
  }
  .thumbnail :global(button) {
    position: absolute;
    top: -6px;
    right: -6px;
    background: var(--surface-strong);
  }
  .image-hint {
    grid-column: 1 / -1;
    margin: 0 0 8px;
    color: var(--warn);
    font-size: var(--ai-meta);
  }
  .chips {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 6px;
  }
  .attachment {
    width: fit-content;
    max-width: 100%;
    padding: 6px 4px 6px 8px;
    border-radius: var(--radius-lg);
    background: rgb(from var(--text) r g b / 0.06);
    color: var(--text);
    font-size: var(--ai-meta);
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .attachment > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .attachment > :global(svg) {
    flex: none;
  }
  .attachment-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .attachment-text > * {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .attachment-text > span {
    font-weight: var(--weight-semibold);
  }
  .attachment-text small {
    color: var(--text-muted);
    font-size: var(--ai-meta);
  }
  .page-context {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 10px;
    width: fit-content;
    max-width: 100%;
    margin: 2px 0 10px;
    padding: 8px 14px 8px 8px;
    border-radius: var(--radius-lg);
    background: rgb(from var(--text) r g b / 0.08);
  }
  .page-icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 7px;
    background: light-dark(#ffffff, #1c1c1e);
    color: var(--text-muted);
  }
  .page-icon img {
    width: 16px;
    height: 16px;
    border-radius: 3px;
  }
  .page-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }
  .page-text > span,
  .page-text small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .page-text > span {
    max-width: 180px;
    font-size: var(--ai-small);
    font-weight: var(--weight-medium);
  }
  .page-text small {
    color: var(--text-muted);
    font-size: var(--ai-meta);
  }
</style>
