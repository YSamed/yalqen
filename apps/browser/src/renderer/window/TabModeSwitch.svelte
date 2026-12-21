<script lang="ts">
  import type { TabSnapshot } from '../../shared/types';
  import { t, type MessageKey } from '../../shared/i18n';
  import { anchorRect } from './anchor';
  import Icon, { type IconName } from '../ui/Icon.svelte';
  import { modeOf, TAB_MODES, type TabMode } from '../../shared/tab-modes';

  let { tab }: { tab: TabSnapshot } = $props();
  const mode = $derived(modeOf(tab));
  const send = window.yalqen.send;

  const MODE_LABEL: Record<TabMode, MessageKey> = {
    normal: 'tabModes.normal',
    developer: 'tabModes.developer',
    private: 'tabModes.private',
  };

  function moveModeFocus(event: KeyboardEvent): void {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const radios = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const index = radios.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (step !== undefined) next = (Math.max(index, 0) + step + radios.length) % radios.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = radios.length - 1;
    if (next < 0) return;
    event.preventDefault();
    for (const [position, radio] of radios.entries()) radio.tabIndex = position === next ? 0 : -1;
    radios[next].focus();
  }

  function modeIcon(mode: TabMode, tab: TabSnapshot): IconName {
    if (mode === 'developer') return 'code';
    if (mode === 'private') return 'private';
    return tab.security === 'local' ? 'profile' : 'lock';
  }
</script>

<div
  class="modes {mode}"
  role="radiogroup"
  tabindex="-1"
  aria-label={t('tabModes.title')}
  style:--mode-index={TAB_MODES.indexOf(mode)}
  onkeydown={moveModeFocus}
>
  <span class="mode-thumb" aria-hidden="true"></span>
  {#each TAB_MODES as item (item)}
    {@const current = item === mode}
    <button
      class={['mode', item, item === 'normal' && tab.security]}
      role="radio"
      aria-checked={current}
      tabindex={current ? 0 : -1}
      aria-label={t(MODE_LABEL[item])}
      title={current && item === 'normal' && tab.security !== 'local' ? t('toolbar.siteInfo') : t(MODE_LABEL[item])}
      onclick={(event) => {
        if (!current) send({ type: 'set-tab-mode', mode: item });
        else if (item === 'normal' && tab.security !== 'local')
          send({ type: 'open-site-info', anchor: anchorRect(event.currentTarget) });
      }}
    >
      <Icon name={modeIcon(item, tab)} size={13} />
    </button>
  {/each}
</div>

<style>
  .modes {
    --mode-size: 24px;
    --mode-color: var(--text-muted);
    position: relative;
    display: flex;
    flex: none;
    gap: 2px;
    margin-left: 4px;
    padding: 2px;
    border-radius: var(--radius-pill);
    background: var(--well);
  }

  .modes.developer {
    --mode-color: var(--accent);
  }

  .modes.private {
    --mode-color: var(--text);
  }

  .mode-thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: var(--mode-size);
    height: var(--mode-size);
    border-radius: var(--radius-pill);
    background: var(--surface-strong);
    box-shadow:
      var(--shadow),
      inset 0 0 0 1px color-mix(in srgb, var(--mode-color) 40%, transparent);
    transform: translateX(calc(var(--mode-index) * (var(--mode-size) + 2px)));
    transition:
      transform 220ms var(--ease-out),
      box-shadow var(--transition);
  }

  .modes.developer .mode-thumb {
    background: var(--accent);
    box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 60%, transparent);
  }

  .modes.private .mode-thumb {
    background: var(--text);
  }

  .mode {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: var(--mode-size);
    height: var(--mode-size);
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--text-muted);
    cursor: default;
    transition: color var(--transition);
  }

  .mode:hover {
    color: var(--text);
  }

  .mode[aria-checked='true'] {
    color: var(--text);
  }

  .mode.normal.insecure {
    color: var(--warn);
  }

  .mode.normal.dangerous {
    color: #d93025;
  }

  .modes.developer .mode.developer {
    color: var(--on-accent, #fff);
  }

  .modes.private .mode.private {
    color: var(--surface-strong);
  }

  @media (prefers-reduced-motion: reduce) {
    .mode-thumb {
      transition: none;
    }
  }
</style>
