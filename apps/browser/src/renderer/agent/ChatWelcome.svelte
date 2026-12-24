<script lang="ts">
  import { t } from '../../shared/i18n';
  import type { AgentProviderId } from '../../shared/agent';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import ProviderMark from './ProviderMark.svelte';

  let {
    provider,
    hasProject,
    onchoose,
    onsuggest,
  }: { provider: AgentProviderId; hasProject: boolean; onchoose(): void; onsuggest(prompt: string): void } = $props();

  const prompts = [
    { title: t('agentChat.suggestionProject'), prompt: t('agentChat.promptProject'), icon: 'folder' as const },
    { title: t('agentChat.suggestionErrors'), prompt: t('agentChat.promptErrors'), icon: 'warning' as const },
    { title: t('agentChat.suggestionDesign'), prompt: t('agentChat.promptDesign'), icon: 'sparkle' as const },
  ];
</script>

<div class="welcome">
  <span class="welcome-mark"><ProviderMark {provider} /></span>
  <h2>{t('agentChat.welcome')}</h2>
  <p class="intro">{t('agentChat.intro')}</p>
  {#if !hasProject}
    <Button variant="primary" icon="folder" onclick={onchoose}>{t('agentPanel.chooseProject')}</Button>
    <p class="hint">{t('agentChat.noProjectHint')}</p>
  {:else}
    <div class="suggestions">
      {#each prompts as prompt (prompt.title)}
        <button class="suggestion" onclick={() => onsuggest(prompt.prompt)}>
          <Icon name={prompt.icon} size={14} /><span>{prompt.title}</span><Icon name="forward" size={12} />
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .welcome {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 100%;
    padding: 16px 0 32px;
    text-align: center;
  }
  .welcome-mark {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    margin: 0 0 14px;
  }
  .hint {
    max-width: 320px;
    margin: 14px auto 0;
    color: var(--text-muted);
    font-size: var(--ai-small);
    line-height: 1.5;
    opacity: 0.8;
  }
  h2 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--weight-semibold);
    line-height: 1.25;
    letter-spacing: -0.1px;
    text-wrap: balance;
  }
  .intro {
    max-width: 320px;
    margin: 6px auto 18px;
    color: var(--text-muted);
    font-size: var(--ai-text);
    line-height: 1.55;
  }
  .suggestions {
    display: grid;
    gap: 6px;
  }
  .suggestion {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--ai-radius);
    background: none;
    color: var(--text);
    font: inherit;
    font-size: var(--ai-text);
    text-align: left;
    cursor: pointer;
    transition:
      background var(--transition),
      border-color var(--transition);
  }
  .suggestion > :global(svg) {
    flex: none;
    color: var(--text-muted);
  }
  .suggestion > :global(svg:first-child) {
    color: var(--accent);
  }
  .suggestion span {
    flex: 1;
    min-width: 0;
  }
  .suggestion:hover {
    border-color: transparent;
    background: var(--surface-hover);
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    .suggestion {
      transition: none;
    }
  }
</style>
