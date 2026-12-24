<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '../../shared/i18n';
  import type { AgentChatMessage, AgentWorkMode } from '../../shared/agent';
  import Icon from '../ui/Icon.svelte';
  import AgentMarkdown from './AgentMarkdown.svelte';
  import AgentToolCard from './AgentToolCard.svelte';
  import ElementChip from './ElementChip.svelte';

  let {
    message,
    agentName,
    directory,
    workModeLabels,
    children,
  }: {
    message: AgentChatMessage;
    agentName: string;
    directory: string | null;
    workModeLabels: Record<AgentWorkMode, string>;
    children: Snippet;
  } = $props();
</script>

<article
  class="message"
  class:user={message.role === 'user'}
  aria-label={message.role === 'user' ? t('agentChat.you') : agentName}
>
  <div class="message-content">
    {#each message.contexts as context (context.id)}
      <div class="message-context" title={context.url}>
        <Icon name="globe" size={12} /><span>{context.title}</span>
      </div>
    {/each}
    {#if message.workMode !== 'normal'}<div class="message-context work-mode">
        <Icon name="sparkle" size={12} /><span>{workModeLabels[message.workMode]}</span>
      </div>{/if}
    {#if message.episode}<div class="message-context episode-ref">
        <Icon name="warning" size={12} /><span>{message.episode.id}</span>
      </div>{/if}
    {#if message.elements.length}<div class="chips">
        {#each message.elements as element (element.id)}<ElementChip {element} />{/each}
      </div>{/if}
    {#if message.images.length}<div class="thumbnails">
        {#each message.images as image, index (index)}<img src={image} alt="" />{/each}
      </div>{/if}
    {#each message.parts as part, index (index)}
      {#if part.type === 'text'}
        {#if message.role === 'user'}<p class="user-text">{part.text}</p>{:else}<AgentMarkdown text={part.text} />{/if}
      {:else}
        <AgentToolCard {part} {directory} />
      {/if}
    {/each}
    {@render children()}
  </div>
</article>

<style>
  .message {
    min-width: 0;
  }
  .message.user {
    display: flex;
    justify-content: flex-end;
  }
  .message.user .message-content {
    max-width: 85%;
    padding: 8px 12px;
    border-radius: var(--radius-2xl);
    background: var(--surface-hover);
  }
  .user-text {
    margin: 0;
    font-size: var(--ai-text);
    line-height: 1.55;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    user-select: text;
  }
  .message-context {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--accent);
    margin-bottom: 4px;
    font-size: var(--ai-meta);
  }
  .message-context span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .episode-ref {
    color: var(--warn);
  }
  .work-mode {
    color: var(--accent);
  }
  .thumbnails {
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
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 8px;
  }
  .message-content > .chips {
    margin: 0 0 6px;
  }
</style>
