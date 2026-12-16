<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { t } from '../../shared/i18n';
  import { IS_MAC } from '../platform';
  import IconButton from '../ui/IconButton.svelte';
  import type { AnchorRect, BrowserImportResult } from '../../shared/types';
  import markUrl from '../public/newtab-mark.png';
  import arc from './icons/arc.svg';
  import brave from './icons/brave.svg';
  import chrome from './icons/chrome.svg';
  import dia from './icons/dia.png';
  import edge from './icons/edge.svg';
  import firefox from './icons/firefox.svg';
  import sky from './sky.webp';

  const api = window.yalqenImport;

  const STAGE = { width: 880, height: 550 };
  const MIN_IMPORT_MS = 1400;
  // api.run() reports no progress, so the bar eases toward this share and only fills when the result arrives.
  const WAIT_SHARE = 0.9;
  const WAIT_EASE_MS = 1200;

  const ICONS: Record<string, string> = {
    Arc: arc,
    Dia: dia,
    Chrome: chrome,
    Brave: brave,
    Edge: edge,
    Firefox: firefox,
  };

  let browsers = $state<string[]>([]);
  let selected = $state(0);
  let phase = $state<'idle' | 'importing' | 'done' | 'failed'>('idle');
  let result = $state<BrowserImportResult | null>(null);
  let progress = $state(0);
  let innerWidth = $state(0);
  let innerHeight = $state(0);
  let area = $state<AnchorRect | null>(null);
  let action = $state<HTMLButtonElement>();

  const name = $derived(browsers[selected] ?? '');
  const stage = $derived(area ?? { x: 0, y: 0, width: innerWidth, height: innerHeight });
  const zoom = $derived(Math.min(1, (stage.width - 48) / STAGE.width, (stage.height - 48) / STAGE.height));

  const view = $derived.by(() => {
    if (phase === 'importing') {
      return { title: t('importScreen.flying'), detail: t('importScreen.unchanged', { name }), button: null };
    }
    if (phase === 'done') {
      return { title: t('importScreen.landed'), detail: summary(), button: t('importScreen.done') };
    }
    if (phase === 'failed') {
      return {
        title: t('importScreen.failed', { name }),
        detail: result?.error ?? '',
        button: t('importScreen.retry'),
      };
    }
    return {
      title: t('importScreen.invite'),
      detail: t(name === 'Arc' && IS_MAC ? 'importScreen.bringsSpaces' : 'importScreen.brings', { name }),
      button: t('importScreen.start', { name }),
    };
  });

  function summary(): string {
    if (!result) return '';
    const { workspaces, bookmarks, visits, error } = result;
    const lines = [
      workspaces > 0 ? t('window.workspacesCreated', { count: workspaces }) : '',
      bookmarks > 0 ? t('window.bookmarksImported', { count: bookmarks }) : '',
      visits > 0 ? t('window.visitsImported', { count: visits }) : '',
      error ?? '',
    ].filter(Boolean);
    return lines.join('\n') || t('importScreen.nothingNew', { name });
  }

  function select(index: number): void {
    if (phase === 'importing') return;
    selected = (index + browsers.length) % browsers.length;
    phase = 'idle';
    result = null;
    progress = 0;
  }

  async function run(): Promise<void> {
    if (!name || phase === 'importing') return;
    phase = 'importing';
    progress = 0;
    const started = performance.now();
    const timer = setInterval(() => {
      progress = WAIT_SHARE * (1 - Math.exp(-(performance.now() - started) / WAIT_EASE_MS));
    }, 50);
    try {
      const pause = new Promise((resolve) => setTimeout(resolve, MIN_IMPORT_MS));
      [result] = await Promise.all([api.run(name), pause]);
    } catch (error) {
      result = {
        bookmarks: 0,
        visits: 0,
        workspaces: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearInterval(timer);
    }
    const brought = result.bookmarks + result.visits + result.workspaces > 0;
    phase = result.error && !brought ? 'failed' : 'done';
    progress = phase === 'done' ? 1 : 0;
    await tick();
    action?.focus({ focusVisible: false });
  }

  function act(): void {
    if (phase === 'done') api.close();
    else void run();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (phase !== 'importing') api.close();
    } else if (event.key === 'Enter' && !(event.target as Element).matches('.skip, .pick')) {
      if (!event.repeat) act();
    } else if (event.key === 'ArrowRight') select(selected + 1);
    else if (event.key === 'ArrowLeft') select(selected - 1);
    else return;
    event.preventDefault();
  }

  onMount(() => {
    const offArea = api.onArea((next) => (area = next));
    const offOpen = api.onOpen(async (next) => {
      browsers = next;
      await tick();
      action?.focus({ focusVisible: false });
    });
    return () => {
      offArea();
      offOpen();
    };
  });
</script>

<svelte:window bind:innerWidth bind:innerHeight onkeydown={onKeydown} />

{#if name}
  <div
    class="scrim"
    style:padding={`${stage.y}px ${innerWidth - stage.x - stage.width}px ${innerHeight - stage.y - stage.height}px ${stage.x}px`}
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget && phase !== 'importing') api.close();
    }}
  >
    <div
      class={['card', phase]}
      style:zoom
      style:--sky={`url(${sky})`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-title"
    >
      <div class="track"><span class="fill" style:scale={`${progress} 1`}></span></div>
      {#key name}
        <img class="source" src={ICONS[name]} alt="" draggable="false" />
      {/key}
      <img class="mark" src={markUrl} alt="" draggable="false" />

      <div class="text">
        {#key view.title}
          <h1 id="import-title">{view.title}</h1>
        {/key}
        {#if phase === 'importing'}
          <span class="percent">{t('importScreen.percent', { value: Math.round(progress * 100) })}</span>
        {/if}
        <p role="status">{view.detail}</p>
        {#if view.button}
          <button class="action" bind:this={action} onclick={act}>{view.button}</button>
        {/if}
      </div>

      {#if phase === 'idle' || phase === 'failed'}
        <IconButton class="skip" icon="close" size="lg" label={t('importScreen.skip')} onclick={() => api.close()} />
      {/if}

      <div class="dock" role="group" aria-label={t('importScreen.browsers')}>
        {#each browsers as item, index (item)}
          <button
            class="pick"
            aria-label={item}
            aria-pressed={item === name}
            disabled={phase === 'importing'}
            onclick={() => select(index)}
          >
            <img src={ICONS[item]} alt="" draggable="false" />
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  :global(body) {
    background: transparent;
  }

  .scrim {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    height: 100vh;
    background: rgb(8 9 13 / 0.5);
    font-family: var(--font);
    animation: fade 200ms var(--ease-out) both;
    -webkit-app-region: no-drag;
  }

  .card {
    --ink: #0f1c1f;
    --away: opacity 300ms 350ms ease-out;
    position: relative;
    flex: none;
    overflow: hidden;
    width: 880px;
    height: 550px;
    border-radius: 24px;
    background: #0c1a1b var(--sky) center 30% / 130% auto no-repeat;
    box-shadow:
      inset 0 0 0 1px rgb(255 255 255 / 0.2),
      0 26px 44px rgb(0 0 0 / 0.38);
    color: var(--ink);
    animation: card-in 420ms cubic-bezier(0.2, 1.1, 0.3, 1) both;
  }

  .source {
    position: absolute;
    top: 150px;
    left: 236px;
    box-sizing: border-box;
    width: 96px;
    height: 96px;
    padding: 13px;
    border-radius: 25px;
    background: #fff;
    object-fit: contain;
    filter: drop-shadow(0 8px 14px rgb(0 0 0 / 0.24));
    animation: fade 260ms ease-out both;
  }

  .mark {
    position: absolute;
    top: 142px;
    left: 540px;
    width: 112px;
    height: 112px;
    filter: drop-shadow(0 10px 18px rgb(15 28 31 / 0.25));
    transition:
      translate 520ms 350ms cubic-bezier(0.34, 1.3, 0.64, 1),
      scale 520ms 350ms cubic-bezier(0.34, 1.3, 0.64, 1);
  }

  .track {
    position: absolute;
    top: 195px;
    left: 344px;
    overflow: hidden;
    width: 192px;
    height: 6px;
    border-radius: 3px;
    background: rgb(15 28 31 / 0.16);
  }

  .fill {
    display: block;
    height: 100%;
    background: var(--ink);
    transform-origin: left;
    transition: scale 300ms ease-out;
  }

  .source,
  .track,
  .dock {
    transition: var(--away);
  }

  .done .source,
  .done .track,
  .done .dock {
    opacity: 0;
    pointer-events: none;
  }

  /* 156px moves the mark's centre from the end of the track to the card's centre. */
  .done .mark {
    translate: -156px 0;
    scale: 1.15;
  }

  .text {
    position: absolute;
    top: 306px;
    inset-inline: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0 60px;
    text-align: center;
  }

  h1 {
    margin: 0;
    font-size: 32px;
    font-weight: 700;
    line-height: 36px;
    letter-spacing: -0.032em;
    animation: fade 260ms ease-out both;
  }

  .percent {
    margin-top: 10px;
    font-size: var(--text-xl);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }

  p {
    max-width: 420px;
    margin: 10px 0 0;
    color: rgb(15 28 31 / 0.68);
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
    line-height: 17px;
    white-space: pre-line;
    text-wrap: balance;
  }

  .action {
    height: 32px;
    margin-top: 18px;
    padding: 0 16px;
    border: 0;
    border-radius: var(--radius-2xl);
    background: var(--ink);
    color: #fff;
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    transition: background-color var(--transition);
  }

  .action:hover {
    background: #22363a;
  }

  .card :global(.skip) {
    position: absolute;
    top: 16px;
    right: 16px;
    color: var(--ink);
  }

  .card :global(.skip:hover:not(:disabled)) {
    background-color: rgb(15 28 31 / 0.08);
  }

  .card :global(.skip:focus-visible),
  .action:focus-visible,
  .pick:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: 3px;
  }

  .dock {
    position: absolute;
    top: 476px;
    inset-inline: 0;
    display: flex;
    justify-content: center;
    gap: 14px;
  }

  .pick {
    box-sizing: border-box;
    width: 34px;
    height: 34px;
    padding: 5px;
    border: 0;
    border-radius: 9px;
    background: #fff;
    box-shadow: 0 4px 10px rgb(15 28 31 / 0.12);
    transition:
      translate 260ms cubic-bezier(0.34, 1.56, 0.64, 1),
      box-shadow var(--duration-base) ease-out;
  }

  .pick img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .pick:not([aria-pressed='true']):not(:disabled):hover {
    translate: 0 -3px;
  }

  .pick[aria-pressed='true'] {
    box-shadow:
      0 0 0 2.5px var(--ink),
      0 4px 10px rgb(15 28 31 / 0.12);
    translate: 0 -6px;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  @keyframes card-in {
    from {
      opacity: 0;
      transform: translateY(14px) scale(0.95);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    *,
    .done .mark,
    .done .source,
    .done .track,
    .done .dock {
      animation: none !important;
      transition: none !important;
    }
  }
</style>
