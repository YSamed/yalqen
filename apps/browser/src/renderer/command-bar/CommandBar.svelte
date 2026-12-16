<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { AddressSuggestion, CommandBarAction, CommandBarOpen } from '../../shared/types';
  import { matchSearchKeyword } from '../../shared/search-keyword';
  import { isZoomCommand } from '../../shared/sidebar-menu';
  import { t } from '../../shared/i18n';
  import { displayHost } from '../../shared/hosts';
  import { inlineCompletion, type InlineCompletion } from '../../shared/inline-completion';
  import Icon from '../ui/Icon.svelte';
  import SidebarMenu from './SidebarMenu.svelte';
  import ChatgptLogo from './ChatgptLogo.svelte';

  const KIND_ICON = {
    tab: 'sidebar',
    bookmark: 'star',
    history: 'history',
    command: 'gauge',
    answer: 'calculator',
    extension: 'extensions',
  } as const;

  let input: HTMLInputElement | undefined = $state();
  let value = $state('');
  let placeholder = $state(t('commandBar.placeholder'));
  let typed = '';
  let inline: InlineCompletion | null = null;
  let allowInline = false;
  let composing = false;
  let suggestions: AddressSuggestion[] = $state([]);
  let selected = $state(-1);
  let engines: CommandBarOpen['engines'] = $state([]);
  let engine = $state<CommandBarOpen['engines'][number] | null>(null);
  let menu: CommandBarOpen['menu'] | null = $state.raw(null);
  let zoom = $state(1);
  let tint: string | null = $state(null);
  let area: CommandBarOpen['area'] | null = $state(null);
  let shown = $state(false);
  const chatgpt = $derived(engines.find(({ id }) => id === 'chatgpt'));
  const aiMode = $derived(engine?.id === 'chatgpt');
  const askShortcut = navigator.platform.startsWith('Mac') ? '⌘↵' : 'Ctrl+↵';

  function finish(action: CommandBarAction): void {
    if (action.type === 'sidebar-command' && isZoomCommand(action.command)) return window.yalqenCommand.send(action);
    value = '';
    typed = '';
    inline = null;
    suggestions = [];
    selected = -1;
    engine = null;
    menu = null;
    shown = false;
    // The detached view keeps its last frame and shows it on the next open, so paint the empty frame first.
    if (action.type === 'drag-download') window.yalqenCommand.send(action);
    else requestAnimationFrame(() => requestAnimationFrame(() => window.yalqenCommand.send(action)));
  }

  function pick(suggestion: AddressSuggestion): void {
    if (suggestion.kind === 'answer') {
      void navigator.clipboard.writeText(suggestion.url).catch(() => undefined);
      finish({ type: 'dismiss' });
    } else if (suggestion.commandId) finish({ type: 'run-command', id: suggestion.commandId });
    else if (suggestion.tabId) finish({ type: 'switch-tab', id: suggestion.tabId });
    else finish({ type: 'submit', input: suggestion.url });
  }

  function detail(suggestion: AddressSuggestion): string {
    if (suggestion.kind === 'command' || suggestion.kind === 'answer' || suggestion.kind === 'extension')
      return suggestion.hint ?? '';
    return suggestion.kind === 'tab' ? t('commandBar.switchToTab') : displayHost(suggestion.url);
  }

  function askChatgpt(): void {
    const text = completionShown() ? typed : value;
    if (chatgpt && text.trim() !== '') finish({ type: 'submit', input: text, engine: chatgpt.id });
  }

  function enterChatgpt(): void {
    if (!chatgpt) return;
    revertCompletion();
    engine = chatgpt;
    suggestions = [];
    selected = -1;
    input?.focus();
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (selected >= 0 && suggestions[selected]) {
      pick(suggestions[selected]);
      return;
    }
    if (value.trim() === '') return;
    finish({ type: 'submit', input: inline && value === inline.text ? inline.url : value, engine: engine?.id });
  }

  function completionShown(): boolean {
    return (
      !!input &&
      inline !== null &&
      input.value === inline.text &&
      input.selectionStart === typed.length &&
      input.selectionEnd === inline.text.length
    );
  }

  // Changes the completion only while the caret sits after the typed text or the completion is still selected.
  function showCompletion(next: InlineCompletion | null): void {
    if (!input || composing) return;
    const caretAtTyped =
      input.value === typed && input.selectionStart === typed.length && input.selectionEnd === typed.length;
    if (!caretAtTyped && !completionShown()) return;
    inline = next;
    value = next?.text ?? typed;
    input.value = value;
    if (next) input.setSelectionRange(typed.length, next.text.length, 'backward');
  }

  function revertCompletion(): void {
    if (completionShown()) value = typed;
    inline = null;
    allowInline = false;
  }

  function acceptCompletion(): void {
    if (!inline) return;
    typed = value;
    allowInline = false;
    input?.setSelectionRange(value.length, value.length);
    window.yalqenCommand.send({ type: 'input', input: value });
  }

  function onInput(event: Event): void {
    const text = (event.currentTarget as HTMLInputElement).value;
    const deleting = (event as InputEvent).inputType?.startsWith('delete');
    const completes = !deleting && !composing && !(event as InputEvent).isComposing;
    const previous = inline;
    typed = text;
    inline = null;
    selected = -1;
    if (text.trim() === '' || engine) suggestions = [];
    if (engine) return;
    // Typing the next letter of the shown completion keeps it, instead of waiting for new suggestions.
    if (completes && previous && previous.text.toLowerCase().startsWith(text.toLowerCase()))
      showCompletion(
        text.length < previous.text.length ? { ...previous, text: text + previous.text.slice(text.length) } : null,
      );
    allowInline = completes;
    window.yalqenCommand.send({ type: 'input', input: text });
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && chatgpt) {
      event.preventDefault();
      askChatgpt();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (completionShown()) revertCompletion();
      else finish({ type: 'dismiss' });
    } else if (
      completionShown() &&
      ((event.key === 'Tab' && !event.shiftKey && !matchSearchKeyword(typed, engines)) ||
        event.key === 'ArrowRight' ||
        event.key === 'End')
    ) {
      event.preventDefault();
      acceptCompletion();
    } else if (event.key === 'Tab' && !event.shiftKey && !engine) {
      const match = matchSearchKeyword(typed, engines);
      if (!match) return;
      event.preventDefault();
      inline = null;
      engine = match;
      value = '';
      typed = '';
      suggestions = [];
      selected = -1;
    } else if (event.key === 'Backspace' && engine && value === '') {
      engine = null;
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && suggestions.length > 0) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selected = ((selected + 1 + step + suggestions.length + 1) % (suggestions.length + 1)) - 1;
    }
  }

  function onBackdropMouseDown(event: MouseEvent): void {
    if (event.target instanceof HTMLElement && event.target.classList.contains('backdrop')) {
      finish({ type: 'dismiss' });
    }
  }

  onMount(() => {
    const offOpen = window.yalqenCommand.onOpen((open) => {
      document.documentElement.style.setProperty('--accent', open.accent);
      placeholder = open.placeholder;
      tint = open.tint ?? null;
      area = open.area ?? null;
      menu = open.mode === 'sidebar-menu' ? (open.menu ?? null) : null;
      zoom = menu?.zoom ?? 1;
      shown = true;
      value = open.value ?? '';
      typed = value;
      inline = null;
      allowInline = false;
      engines = open.engines;
      engine = null;
      suggestions = [];
      selected = -1;
      void tick().then(() => {
        input?.focus();
        input?.select();
      });
    });
    const offSuggestions = window.yalqenCommand.onSuggestions((next) => {
      if (next.input !== typed) return;
      suggestions = next.suggestions;
      selected = -1;
      if (allowInline && !engine) showCompletion(inlineCompletion(typed, next.suggestions));
    });
    const offArea = window.yalqenCommand.onArea((next) => {
      area = next;
    });
    const offZoom = window.yalqenCommand.onZoom((next) => {
      zoom = next;
    });
    return () => {
      offOpen();
      offSuggestions();
      offArea();
      offZoom();
    };
  });
</script>

<svelte:head><title>{t('commandBar.pageTitle')}</title></svelte:head>

<svelte:window onkeydown={onKeydown} onmousedown={onBackdropMouseDown} />

{#if shown && menu}
  <SidebarMenu {menu} {zoom} onaction={finish} />
{:else if shown}
  <div class="backdrop">
    <div
      class="panel"
      class:ai={aiMode}
      class:tinted={tint !== null && !aiMode}
      class:placed={area !== null}
      style:--menu-tint={tint}
      style:--area-x={area ? `${area.x}px` : null}
      style:--area-y={area ? `${area.y}px` : null}
      style:--area-width={area ? `${area.width}px` : null}
      style:--area-height={area ? `${area.height}px` : null}
    >
      <form class="search" role="search" onsubmit={submit}>
        {#if aiMode}<span class="ai-icon"><ChatgptLogo /></span>{:else}<Icon name="search" size={16} />{/if}
        <input
          bind:this={input}
          bind:value
          oninput={onInput}
          oncompositionstart={() => (composing = true)}
          oncompositionend={() => (composing = false)}
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder={aiMode
            ? t('commandBar.askChatgptPlaceholder')
            : engine
              ? t('commandBar.searchOn', { engine: engine.label })
              : placeholder}
          aria-label={t('commandBar.placeholder')}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls="suggestions"
          aria-activedescendant={selected >= 0 ? `suggestion-${selected}` : undefined}
        />
        {#if engine}<span class="engine" class:ai-chip={aiMode}>{engine.label}</span>{:else if chatgpt}<button
            type="button"
            class="ask-pill"
            title={t('commandBar.askChatgpt')}
            onmousedown={(event) => event.preventDefault()}
            onclick={enterChatgpt}
          >
            <span class="ai-icon"><ChatgptLogo size={14} /></span><span class="ai-label">ChatGPT</span><kbd>
              {askShortcut}
            </kbd>
          </button>{/if}
      </form>
      {#if suggestions.length > 0}
        <div class="divider"></div>
        <ul class="suggestions" id="suggestions" role="listbox" aria-label={t('commandBar.suggestions')}>
          {#each suggestions as suggestion, index (`${suggestion.kind}:${suggestion.url}`)}
            <li
              id="suggestion-{index}"
              role="option"
              tabindex="-1"
              aria-selected={index === selected}
              class:selected={index === selected}
              onmousedown={(event) => event.preventDefault()}
              onclick={() => pick(suggestion)}
              onkeydown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  pick(suggestion);
                }
              }}
              onmousemove={() => (selected = index)}
            >
              <span class="kind"><Icon name={KIND_ICON[suggestion.kind]} size={16} /></span>
              <span class="title">{suggestion.title || displayHost(suggestion.url)}</span>
              <span class="url">{detail(suggestion)}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
{/if}

<style>
  :global(html body) {
    background: transparent;
  }

  /* The search row stays where the old centered bar was while suggestions grow below it. */
  .backdrop {
    position: relative;
    display: grid;
    place-items: start center;
    height: 100%;
    padding: max(16px, calc(50vh - 25px)) 16px 16px;
    box-sizing: border-box;
    background: light-dark(rgb(30 30 36 / 0.16), rgb(5 5 7 / 0.4));
  }

  /* Same surface, edge and rows as the sidebar menus. */
  .panel {
    --menu-surface: light-dark(#f7f7f8, #26282b);
    --menu-hover: light-dark(rgb(16 18 24 / 0.06), rgb(255 255 255 / 0.08));
    --menu-line: light-dark(rgb(16 18 24 / 0.08), rgb(255 255 255 / 0.08));
    display: flex;
    position: relative;
    flex-direction: column;
    width: min(640px, 100%);
    overflow: hidden;
    border-radius: var(--radius-2xl);
    background: var(--menu-surface);
    box-shadow:
      0 0 0 0.5px light-dark(rgb(16 18 24 / 0.16), rgb(255 255 255 / 0.16)),
      inset 0 1px 0 light-dark(rgb(255 255 255 / 0.7), rgb(255 255 255 / 0.06)),
      0 18px 48px rgb(0 0 0 / 0.32);
    color: var(--text);
    font-family: var(--font);
    animation: menu-in 140ms var(--ease-out);
  }

  /* Lines up with the new tab page's search box: centered on the page area, 24% down plus the mark. */
  .panel.placed {
    --panel-width: min(652px, var(--area-width) - 48px);
    position: absolute;
    top: calc(var(--area-y) + var(--area-height) * 0.24 + 98px);
    left: calc(var(--area-x) + (var(--area-width) - var(--panel-width)) / 2);
    width: var(--panel-width);
  }

  /* A silver light runs around the ring in ChatGPT mode, so the AI mode reads without loud colors. */
  .panel.ai {
    box-shadow:
      0 0 0 0.5px light-dark(rgb(16 18 24 / 0.16), rgb(255 255 255 / 0.16)),
      0 0 22px light-dark(rgb(16 18 24 / 0.08), rgb(255 255 255 / 0.12)),
      0 18px 48px rgb(0 0 0 / 0.32);
  }

  .panel.ai::before {
    position: absolute;
    inset: 0;
    padding: 1.5px;
    border-radius: inherit;
    background: conic-gradient(
      from var(--ai-angle),
      transparent 0deg,
      var(--ai-silver) 40deg,
      transparent 90deg,
      transparent 360deg
    );
    content: '';
    mask:
      linear-gradient(#000 0 0) content-box exclude,
      linear-gradient(#000 0 0);
    pointer-events: none;
    animation: ai-spin 4s linear infinite;
  }

  .ai-icon {
    display: grid;
    place-items: center;
    color: var(--text);
  }

  .ai-label {
    background: linear-gradient(90deg, var(--text-muted) 20%, light-dark(#111, #fff) 50%, var(--text-muted) 80%);
    background-size: 200% 100%;
    background-clip: text;
    color: transparent;
    font-weight: var(--weight-semibold);
    white-space: nowrap;
    animation: ai-shimmer 3s linear infinite;
  }

  .engine.ai-chip {
    color: var(--text);
    font-weight: var(--weight-semibold);
  }

  .panel {
    --ai-silver: light-dark(rgb(16 18 24 / 0.55), #fff);
  }

  .ask-pill {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-pill);
    background: light-dark(rgb(16 18 24 / 0.04), rgb(255 255 255 / 0.05));
    color: var(--text);
    font: inherit;
    font-size: var(--text-md);
    cursor: default;
  }

  .ask-pill:hover {
    background: var(--menu-hover);
  }

  .ask-pill::before {
    position: absolute;
    inset: 0;
    padding: 1px;
    border-radius: inherit;
    background:
      conic-gradient(
        from var(--ai-angle),
        transparent 0deg,
        var(--ai-silver) 60deg,
        transparent 120deg,
        transparent 360deg
      ),
      light-dark(rgb(16 18 24 / 0.12), rgb(255 255 255 / 0.12));
    content: '';
    mask:
      linear-gradient(#000 0 0) content-box exclude,
      linear-gradient(#000 0 0);
    pointer-events: none;
    animation: ai-spin 3s linear infinite;
  }

  .ask-pill kbd {
    padding: 0 4px;
    border: 0.5px solid var(--menu-line);
    border-radius: 5px;
    color: var(--text-muted);
    font: inherit;
    font-size: var(--text-xs);
  }

  @property --ai-angle {
    syntax: '<angle>';
    inherits: false;
    initial-value: 0deg;
  }

  @keyframes ai-spin {
    to {
      --ai-angle: 360deg;
    }
  }

  @keyframes ai-shimmer {
    from {
      background-position: 200% 0;
    }
    to {
      background-position: 0 0;
    }
  }

  .panel.tinted {
    --menu-surface: light-dark(
      color-mix(in srgb, var(--menu-tint) 6%, #f7f7f8),
      color-mix(in srgb, var(--menu-tint) 16%, #222427)
    );
  }

  .search {
    display: flex;
    flex: none;
    align-items: center;
    gap: 10px;
    height: 50px;
    margin: 0;
    padding: 0 18px;
    color: var(--text-muted);
  }

  .search input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: var(--text-2xl);
    user-select: text;
  }

  .search input::placeholder {
    color: var(--text-muted);
  }

  .engine {
    padding: 2px 8px;
    border-radius: var(--radius-md);
    background: var(--menu-hover);
    color: var(--text-muted);
    font-size: var(--text-sm);
    white-space: nowrap;
  }

  .divider {
    height: 1px;
    margin: 0 16px 6px;
    background: var(--menu-line);
  }

  .suggestions {
    margin: 0;
    padding: 0 6px 6px;
    list-style: none;
  }

  .suggestions li {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 37px;
    padding: 0 10px;
    border-radius: var(--radius-md);
    color: var(--text);
    font-size: var(--text-lg);
    font-weight: var(--weight-medium);
    cursor: default;
  }

  .suggestions li.selected {
    background: var(--menu-hover);
  }

  .kind {
    display: grid;
    flex: none;
    place-items: center;
    width: 16px;
    height: 16px;
    color: var(--text-muted);
  }

  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .url {
    flex: none;
    max-width: 40%;
    margin-left: auto;
    overflow: hidden;
    color: var(--text-muted);
    font-size: var(--text-md);
    font-weight: var(--weight-regular);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.985);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .panel,
    .panel.ai::before,
    .ask-pill::before,
    .ai-label {
      animation: none;
    }
  }
</style>
