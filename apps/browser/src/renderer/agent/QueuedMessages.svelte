<script lang="ts">
  import { t } from '../../shared/i18n';
  import type { AgentChatMessage } from '../../shared/agent';
  import IconButton from '../ui/IconButton.svelte';

  let { messages, oncancel }: { messages: AgentChatMessage[]; oncancel(id: string): void } = $props();
</script>

{#if messages.length}
  <ol class="queue" aria-label={t('agentChat.queued')}>
    {#each messages as message (message.id)}
      <li>
        <span class="queue-label">{t('agentChat.queued')}</span>
        <span class="queue-text">{message.parts[0]?.type === 'text' ? message.parts[0].text : ''}</span>
        <IconButton size="sm" icon="close" label={t('agentChat.cancelQueued')} onclick={() => oncancel(message.id)} />
      </li>
    {/each}
  </ol>
{/if}

<style>
  .queue {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
  }
  .queue li {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 2px 2px 10px;
    border-radius: var(--radius-control);
    background: var(--surface-hover);
    font-size: var(--ai-small);
  }
  .queue-label {
    flex: none;
    color: var(--text-muted);
  }
  .queue-text {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
