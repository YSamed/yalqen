<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { t } from '../../shared/i18n';
  import { MAX_CHAT_TABS } from '../../shared/agent-panel';
  import type { AgentChatComposer } from '../../shared/agent-panel';
  import type { TabSnapshot } from '../../shared/types';
  import type { AgentChatSnapshot, AgentElementRef, AgentWorkMode } from '../../shared/agent';
  import IconButton from '../ui/IconButton.svelte';
  import ChatSettings from './ChatSettings.svelte';
  import ComposerContext from './ComposerContext.svelte';
  import ComposerSuggestions from './ComposerSuggestions.svelte';
  import { composerSuggestions } from './composer-suggestions';
  import { acceptsImage, MAX_IMAGES, readImage } from './images';
  import { complete, findTrigger } from '../../shared/composer-trigger';
  import { agentMayUse } from '../../shared/tab-modes';
  import QueuedMessages from './QueuedMessages.svelte';
  import TabAttachments from './TabAttachments.svelte';

  let {
    initialDraft,
    projectId,
    conversationId,
    snapshot,
    agentName,
    loading,
    blocked,
    busy,
    activeTab,
    tabs,
    developer,
    elements,
    floating,
    comparisonOpen,
    checksOpen,
    workModeLabels,
    onsending,
    onsent,
    onfailed,
    ontogglecomparison,
    ontogglechecks,
  }: {
    initialDraft: AgentChatComposer;
    projectId: string;
    conversationId: string;
    snapshot: AgentChatSnapshot;
    agentName: string;
    loading: boolean;
    blocked: boolean;
    busy: boolean;
    activeTab: TabSnapshot | null;
    tabs: TabSnapshot[];
    developer: boolean;
    elements: AgentElementRef[];
    floating: boolean;
    comparisonOpen: boolean;
    checksOpen: boolean;
    workModeLabels: Record<AgentWorkMode, string>;
    onsending(value: boolean): void;
    onsent(): void;
    onfailed(): void;
    ontogglecomparison(): void;
    ontogglechecks(): void;
  } = $props();

  let composer = $state.raw(untrack(() => initialDraft));
  const owner = untrack(() => ({ projectId, conversationId }));
  function updateDraft(patch: Partial<AgentChatComposer>): void {
    composer = { ...composer, ...patch };
    window.yalqen.updateAgentDraft(owner.projectId, owner.conversationId, $state.snapshot(patch));
  }

  let attachmentChanged = $state(false);
  let imageRejected = $state(false);
  let cancelling = $state(false);
  let fileInput: HTMLInputElement | undefined = $state();
  let textarea: HTMLTextAreaElement | undefined = $state();
  let caret = $state(0);
  let suggestionIndex = $state(0);
  let dismissedTrigger: string | null = $state(null);
  let files: string[] = $state.raw([]);
  const suggestionsId = $props.id();
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
  });

  const canSend = $derived(!blocked && composer.text.trim() !== '');
  const usage = $derived(snapshot.state.usage);
  const numbers = new Intl.NumberFormat(undefined, { notation: 'compact' });
  const currency = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  const trigger = $derived(findTrigger(composer.text, caret));
  const attachable = $derived(
    activeTab && agentMayUse(activeTab, developer) && /^https?:/.test(activeTab.url) ? activeTab : null,
  );
  // Floating over a page, the chat asks about that page unless other tabs are attached, like Dia.
  const pageContext = $derived(floating && composer.attachments.length === 0 ? attachable : null);
  const attachableTabs = $derived(tabs.filter((tab) => agentMayUse(tab, developer) && /^https?:/.test(tab.url)));
  const suggestions = $derived(
    !trigger || dismissedTrigger === `${trigger.kind}:${trigger.start}`
      ? []
      : composerSuggestions(trigger, snapshot.state.commands, composer.attachments, attachableTabs, files),
  );

  async function send(): Promise<void> {
    if (!canSend) return;
    onsending(true);
    const text = composer.text;
    try {
      const sent = composer.images;
      const attached = composer.attachments.length ? composer.attachments : pageContext ? [pageContext] : [];
      if (
        !(await window.yalqen.sendAgentChat(
          snapshot.state.id,
          text,
          attached.map((tab) => tab.id),
          $state.snapshot(sent),
        ))
      )
        throw new Error('Unavailable');
      if (composer.text === text) {
        updateDraft({ text: '' });
        if (composer.attachments === attached) updateDraft({ attachments: [] });
      }
      if (composer.images === sent) updateDraft({ images: [] });
      attachmentChanged = false;
      onsent();
    } catch {
      onfailed();
    } finally {
      onsending(false);
      textarea?.focus();
    }
  }

  async function addImages(files: Iterable<File>): Promise<void> {
    imageRejected = false;
    for (const file of files) {
      if (!acceptsImage(file) || composer.images.length >= MAX_IMAGES) {
        imageRejected = true;
        continue;
      }
      try {
        const image = await readImage(file);
        if (composer.images.length >= MAX_IMAGES) continue;
        updateDraft({ images: [...composer.images, image] });
      } catch {
        imageRejected = true;
      }
    }
  }

  function takeImages(event: Event, transfer: DataTransfer | null): void {
    const files = [...(transfer?.files ?? [])].filter((file) => file.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    void addImages(files);
  }

  async function cancelQueued(messageId: string): Promise<void> {
    if (!snapshot.state.id) return;
    try {
      await window.yalqen.cancelQueuedAgentChat(snapshot.state.id, messageId);
    } catch {
      onfailed();
    }
  }

  async function interrupt(): Promise<void> {
    if (!snapshot.state.id || cancelling) return;
    cancelling = true;
    try {
      await window.yalqen.interruptAgentChat(snapshot.state.id);
    } catch {
      onfailed();
    } finally {
      cancelling = false;
    }
  }

  async function pickSuggestion(index: number): Promise<void> {
    const item = suggestions[index];
    if (!item || !trigger) return;
    if (item.insert === null) {
      const tab = attachableTabs.find((tab) => item.key === `tab:${tab.id}`);
      if (tab) addTab(tab);
    }
    const next = complete(composer.text, trigger, item.insert ?? '');
    updateDraft({ text: next.text });
    caret = next.caret;
    await tick();
    textarea?.focus();
    textarea?.setSelectionRange(next.caret, next.caret);
  }

  function trackCaret(): void {
    caret = textarea?.selectionStart ?? composer.text.length;
  }

  function composeKey(event: KeyboardEvent): void {
    if (suggestions.length && !event.isComposing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        suggestionIndex = (suggestionIndex + step + suggestions.length) % suggestions.length;
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        void pickSuggestion(suggestionIndex);
        return;
      }
      if (event.key === 'Escape' && trigger) {
        event.preventDefault();
        dismissedTrigger = `${trigger.kind}:${trigger.start}`;
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  function addTab(tab: TabSnapshot): void {
    if (composer.attachments.length >= MAX_CHAT_TABS || composer.attachments.some((item) => item.id === tab.id)) return;
    updateDraft({ attachments: [...composer.attachments, tab] });
    attachmentChanged = false;
  }

  function toggleTab(tab: TabSnapshot): void {
    if (composer.attachments.some((item) => item.id === tab.id))
      updateDraft({ attachments: composer.attachments.filter((item) => item.id !== tab.id) });
    else addTab(tab);
  }

  export function suggest(prompt: string): void {
    updateDraft({ text: prompt });
    if (attachable?.agentObserved) addTab(attachable);
    textarea?.focus();
  }

  export function fillIfEmpty(text: string): void {
    if (!composer.text.trim()) updateDraft({ text });
  }

  export function focus(): void {
    textarea?.focus();
  }

  $effect(() => {
    const valid = composer.attachments.filter((attached) =>
      attachableTabs.some((tab) => tab.id === attached.id && tab.url === attached.url),
    );
    if (valid.length !== composer.attachments.length) {
      updateDraft({ attachments: valid });
      attachmentChanged = true;
    }
  });

  $effect(() => {
    void suggestions.length;
    suggestionIndex = 0;
  });

  $effect(() => {
    if (trigger?.kind !== 'mention') return;
    const query = trigger.query;
    const timer = setTimeout(() => {
      window.yalqen
        .searchAgentFiles(query)
        .then((found) => {
          if (!destroyed && trigger?.kind === 'mention' && trigger.query === query) files = found;
        })
        .catch(() => undefined);
    }, 120);
    return () => clearTimeout(timer);
  });
</script>

<form
  class="composer"
  onsubmit={(event) => {
    event.preventDefault();
    void send();
  }}
  ondragover={(event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  }}
  ondrop={(event) => takeImages(event, event.dataTransfer)}
>
  <div class="composer-box" style:anchor-name="--composer-box">
    <QueuedMessages messages={snapshot.queue} oncancel={cancelQueued} />
    <ComposerContext
      images={composer.images}
      attachments={composer.attachments}
      {elements}
      {pageContext}
      {imageRejected}
      {attachmentChanged}
      onremoveimage={(image) => updateDraft({ images: composer.images.filter((entry) => entry !== image) })}
      onremovetab={(id) => updateDraft({ attachments: composer.attachments.filter((tab) => tab.id !== id) })}
    />
    {#if suggestions.length}
      <ComposerSuggestions
        id={suggestionsId}
        label={t(trigger?.kind === 'command' ? 'agentChat.commands' : 'agentChat.mentions')}
        items={suggestions}
        active={suggestionIndex}
        onpick={(index) => void pickSuggestion(index)}
      />
    {/if}
    <textarea
      bind:this={textarea}
      bind:value={() => composer.text, (text) => updateDraft({ text })}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={suggestions.length > 0}
      aria-controls={suggestions.length ? suggestionsId : undefined}
      aria-activedescendant={suggestions.length ? `${suggestionsId}-${suggestionIndex}` : undefined}
      oninput={trackCaret}
      onclick={trackCaret}
      onkeyup={(event) => {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) trackCaret();
      }}
      rows="1"
      maxlength="65536"
      aria-label={t('agentChat.messageAgent', { agent: agentName })}
      placeholder={pageContext ? t('agentChat.placeholderPage') : t('agentChat.placeholderAgent', { agent: agentName })}
      disabled={loading}
      onpaste={(event) => takeImages(event, event.clipboardData)}
      onkeydown={composeKey}></textarea>
    <input
      bind:this={fileInput}
      type="file"
      accept="image/png,image/jpeg,image/gif,image/webp"
      multiple
      hidden
      onchange={(event) => {
        void addImages([...(event.currentTarget.files ?? [])]);
        event.currentTarget.value = '';
      }}
    />
    <div class="composer-controls">
      <TabAttachments tabs={attachableTabs} selected={composer.attachments} ontoggle={toggleTab} />
      <IconButton
        icon="image"
        label={t('agentChat.addImage')}
        disabled={composer.images.length >= MAX_IMAGES}
        onclick={() => fileInput?.click()}
      />
      <IconButton
        icon="screenshot"
        label={t('visualComparison.open')}
        variant={comparisonOpen ? 'tonal' : 'ghost'}
        aria-expanded={comparisonOpen}
        onclick={ontogglecomparison}
      />
      <IconButton
        icon="check"
        label={t('browserChecks.open')}
        variant={checksOpen ? 'tonal' : 'ghost'}
        aria-expanded={checksOpen}
        onclick={ontogglechecks}
      />
      <ChatSettings chat={snapshot.state} area="--composer-box" {workModeLabels} {onfailed} />
      <span class="spacer"></span>
      {#if usage}
        <span class="usage">
          {#if usage.contextTokens !== null && usage.contextLimit}<span
              title={t('agentChat.context', {
                used: numbers.format(usage.contextTokens),
                limit: numbers.format(usage.contextLimit),
              })}
            >
              {Math.round((usage.contextTokens / usage.contextLimit) * 100)}%
            </span>{/if}
          <span title={t('agentChat.cost')}>{currency.format(usage.cost)}</span>
        </span>
      {/if}
      {#if busy && !composer.text.trim()}<IconButton
          class="send-button"
          icon="stop"
          size="md"
          variant="tonal"
          label={t('agentChat.interrupt')}
          disabled={cancelling}
          onclick={interrupt}
        />
      {:else}<IconButton
          class="send-button"
          type="submit"
          icon="up"
          size="md"
          variant="accent"
          label={t('agentChat.send')}
          disabled={!canSend}
        />{/if}
    </div>
  </div>
</form>

<style>
  .composer {
    flex: none;
    padding: 0 12px 10px;
  }
  .composer-box {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: end;
    gap: 0 6px;
    padding: 8px 8px 8px 14px;
    border: 1px solid rgb(from var(--text) r g b / 0.12);
    border-radius: var(--radius-2xl);
    background: rgb(from var(--text) r g b / 0.04);
  }
  .composer-box > * {
    grid-column: 1 / -1;
  }
  textarea {
    box-sizing: border-box;
    display: block;
    width: 100%;
    min-height: 22px;
    max-height: 180px;
    padding: 3px 0;
    border: 0;
    outline: 0;
    resize: none;
    field-sizing: content;
    background: none;
    color: var(--text);
    font: var(--ai-text) / 1.55 var(--font);
  }
  .composer-box > textarea {
    grid-column: 1;
    align-self: center;
  }
  textarea::placeholder {
    color: var(--text-muted);
  }
  textarea:disabled {
    cursor: default;
    opacity: 0.7;
  }
  .composer-controls {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    margin: 0;
  }
  .composer-box > .composer-controls {
    grid-column: 2;
  }
  .composer-controls :global(.icon-btn:not(.send-button)) {
    color: var(--text-muted);
  }
  .composer-controls :global(.icon-btn:not(.send-button):hover:not(:disabled)) {
    color: var(--text);
  }
  .composer-controls :global(.send-button) {
    flex: none;
  }
  .spacer {
    flex: 1;
  }
  .usage {
    display: flex;
    gap: 8px;
    padding: 0 4px;
    color: var(--text-muted);
    font-size: var(--ai-meta);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* .composer-box keeps these above the shared button and select rules. */
  .composer-box .composer-controls :global(.settings-trigger) {
    width: 28px;
    padding: 0;
    justify-content: center;
  }
  .composer-box .composer-controls :global(.send-button),
  .composer-box .composer-controls :global(.send-button.accent:disabled) {
    border-radius: var(--radius-round);
    background-color: var(--frame-primary, var(--accent));
    color: #fff;
  }
  .composer-box .composer-controls :global(.send-button:disabled) {
    opacity: 0.55;
  }
</style>
