<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { t } from '../../shared/i18n';
  import type { BrowserImportResult } from '../../shared/types';
  import markUrl from '../public/newtab-mark.png';
  import arc from './icons/arc.svg';
  import brave from './icons/brave.svg';
  import chrome from './icons/chrome.svg';
  import dia from './icons/dia.svg';
  import edge from './icons/edge.svg';
  import firefox from './icons/firefox.svg';

  const api = window.yalqenImport;

  const STAGE = { width: 880, height: 550 };
  const HOME = { x: 220, y: 183 };
  const SLOT = { x: 629, y: 207 };
  const SLOT_SCALE = 0.72;
  const HERO_RADIUS = 58;
  const MAX_TILT = 34;
  const MIN_IMPORT_MS = 1400;

  interface Look {
    icon: string;
    deep: string;
    sky: string;
    horizon: string;
    ink?: string;
  }

  const LOOKS: Record<string, Look> = {
    Arc: { icon: arc, deep: '#1a007f', sky: '#1f3fd0', horizon: '#ff536a' },
    Dia: { icon: dia, deep: '#f5b81f', sky: '#ffd24a', horizon: '#fff0b8', ink: '#3b2500' },
    Chrome: { icon: chrome, deep: '#0b4a22', sky: '#1a7a36', horizon: '#fbc116' },
    Brave: { icon: brave, deep: '#6e1a05', sky: '#c7400f', horizon: '#ff9a5c' },
    Edge: { icon: edge, deep: '#0c3f7d', sky: '#0a6cbd', horizon: '#66eb6e' },
    Firefox: { icon: firefox, deep: '#3d1a9e', sky: '#c4206a', horizon: '#ffb028' },
  };

  let browsers = $state<string[]>([]);
  let selected = $state(0);
  let phase = $state<'idle' | 'importing' | 'done' | 'failed'>('idle');
  let result = $state<BrowserImportResult | null>(null);
  let drag = $state<{ x: number; y: number } | null>(null);
  let tilt = $state(0);
  let innerWidth = $state(0);
  let innerHeight = $state(0);
  let grabbed = { x: 0, y: 0 };
  let action = $state<HTMLButtonElement>();

  const name = $derived(browsers[selected] ?? '');
  const zoom = $derived(Math.min(1, (innerWidth - 48) / STAGE.width, (innerHeight - 48) / STAGE.height));
  const moved = $derived(phase === 'importing' || phase === 'done');
  const offset = $derived(drag ?? (moved ? { x: SLOT.x - HOME.x, y: SLOT.y - HOME.y } : { x: 0, y: 0 }));
  const progress = $derived(Math.min(1, Math.max(0, offset.x / (SLOT.x - HOME.x))));
  const near = $derived(drag !== null && progress > 0.5);
  const scale = $derived(1 - (1 - SLOT_SCALE) * progress);
  const trailStart = $derived(moved ? STAGE.width : HOME.x + offset.x + HERO_RADIUS * scale);

  const ink = $derived(LOOKS[name]?.ink ?? '#fff');
  const left = $derived({
    title: drag ? t('importScreen.cleared') : t('importScreen.departing', { name }),
    detail:
      drag || moved
        ? t('importScreen.unchanged', { name })
        : t(name === 'Arc' ? 'importScreen.bringsSpaces' : 'importScreen.brings', { name }),
  });

  const right = $derived.by(() => {
    if (phase === 'importing') {
      return { title: t('importScreen.flying'), detail: t('importScreen.flyingHint'), button: null };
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
      detail: t('importScreen.hint', { name }),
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
    if (phase === 'importing' || drag) return;
    selected = (index + browsers.length) % browsers.length;
    phase = 'idle';
    result = null;
  }

  async function run(): Promise<void> {
    if (!name || phase === 'importing') return;
    phase = 'importing';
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
    }
    const brought = result.bookmarks + result.visits + result.workspaces > 0;
    phase = result.error && !brought ? 'failed' : 'done';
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
    } else if (event.key === 'Enter' && !(event.target as Element).matches('.skip')) {
      if (!event.repeat) act();
    } else if (event.key === 'ArrowRight') select(selected + 1);
    else if (event.key === 'ArrowLeft') select(selected - 1);
    else return;
    event.preventDefault();
  }

  function grab(event: PointerEvent & { currentTarget: HTMLElement }): void {
    if (event.button !== 0 || moved) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grabbed = { x: event.clientX, y: event.clientY };
    drag = { x: 0, y: 0 };
    tilt = 0;
  }

  function move(event: PointerEvent): void {
    if (!drag) return;
    const next = { x: (event.clientX - grabbed.x) / zoom, y: (event.clientY - grabbed.y) / zoom };
    const swing = Math.max(-MAX_TILT, Math.min(MAX_TILT, (next.x - drag.x) * 5));
    tilt = tilt * 0.85 + swing * 0.15;
    drag = next;
  }

  function release(): void {
    if (!drag) return;
    const accepted = near;
    drag = null;
    tilt = 0;
    if (accepted) void run();
  }

  function cancelDrag(): void {
    drag = null;
    tilt = 0;
  }

  onMount(() =>
    api.onOpen(async (next) => {
      browsers = next;
      await tick();
      action?.focus({ focusVisible: false });
    }),
  );
</script>

<svelte:window bind:innerWidth bind:innerHeight onkeydown={onKeydown} />

{#if name}
  <div
    class="scrim"
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget && phase !== 'importing') api.close();
    }}
  >
    <div class="pass" style:zoom role="dialog" aria-modal="true" aria-labelledby="import-title">
      <div class="paper">
        <section class="from" style:color={ink}>
          {#each browsers as item (item)}
            {@const { deep, sky, horizon } = LOOKS[item]}
            <div
              class={['sky', item === name && 'shown']}
              style:--deep={deep}
              style:--sky={sky}
              style:--horizon={horizon}
            ></div>
          {/each}
          <div class="text">
            {#key left.title}
              <h2>{left.title}</h2>
            {/key}
            <p>{left.detail}</p>
          </div>
          <div class="dock" role="group" aria-label={t('importScreen.browsers')}>
            {#each browsers as item, index (item)}
              <button
                class="pick"
                aria-label={item}
                aria-pressed={item === name}
                disabled={phase === 'importing'}
                onclick={() => select(index)}
              >
                <img class="tile" src={LOOKS[item].icon} alt="" draggable="false" />
              </button>
            {/each}
          </div>
        </section>

        <section class="to">
          <div class="stars"></div>
          <div class={['slot', near && 'shown']} style:left={`${SLOT.x - 440}px`} style:top={`${SLOT.y}px`}></div>
          <img
            class={['mark', near && 'aside', phase === 'importing' && 'flying']}
            src={markUrl}
            alt=""
            draggable="false"
          />
          <div class="text">
            {#key right.title}
              <h1 id="import-title">{right.title}</h1>
            {/key}
            <p role="status">{right.detail}</p>
            {#if right.button}
              <button class="action" bind:this={action} onclick={act}>{right.button}</button>
            {/if}
            {#if phase === 'idle' || phase === 'failed'}
              <button class="skip" onclick={() => api.close()}>{t('importScreen.skip')}</button>
            {/if}
          </div>
        </section>
      </div>

      <svg class="route" viewBox="0 0 880 550" aria-hidden="true" style:clip-path={`inset(0 0 0 ${trailStart}px)`}>
        <defs>
          <linearGradient id="route-ink" gradientUnits="userSpaceOnUse" x1="300" x2="610" y1="0" y2="0">
            <stop stop-color={ink} stop-opacity="0.35" />
            <stop offset="0.45" stop-color={ink} stop-opacity="0.9" />
            <stop offset="0.46" stop-color="#fff" stop-opacity="0.9" />
            <stop offset="1" stop-color="#ff9a5a" />
          </linearGradient>
        </defs>
        <path d="M298 200C350 252 482 284 608 234" />
      </svg>

      <div
        class={['hero', drag && 'held', moved && 'boarded']}
        style:left={`${HOME.x}px`}
        style:top={`${HOME.y}px`}
        style:translate={`${offset.x}px ${offset.y}px`}
        style:rotate={`${tilt}deg`}
        style:scale={moved ? 0 : scale}
        role="presentation"
        onpointerdown={grab}
        onpointermove={move}
        onpointerup={release}
        onpointercancel={cancelDrag}
      >
        {#key name}
          <img class="tile" src={LOOKS[name].icon} alt="" draggable="false" />
        {/key}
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
    height: 100vh;
    background: rgb(8 9 13 / 0.5);
    font-family: var(--font);
    animation: fade 200ms var(--ease-out) both;
    -webkit-app-region: no-drag;
  }

  .pass {
    --ink: #12151d;
    --ember: #ff8f4f;
    position: relative;
    flex: none;
    width: 880px;
    height: 550px;
    color: #fff;
    filter: drop-shadow(0 26px 44px rgb(0 0 0 / 0.38));
    animation: pass-in 420ms cubic-bezier(0.2, 1.1, 0.3, 1) both;
  }

  /* Tear line: a notch at each end and a column of punched holes between them. */
  .paper {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: 24px;
    mask:
      radial-gradient(circle 15px at 440px 0, transparent 97%, #000),
      radial-gradient(circle 15px at 440px 550px, transparent 97%, #000),
      radial-gradient(circle 2.5px at 440px 50%, transparent 88%, #000) 0 0 / 880px 13.75px;
    mask-composite: intersect;
  }

  section {
    position: absolute;
    inset: 0 auto 0 0;
    overflow: hidden;
    width: 440px;
  }

  .to {
    left: 440px;
    background: radial-gradient(
      circle at 0 1010px,
      #ffb27a 452px,
      #e8582f 486px,
      #6d2a26 560px,
      #231a22 690px,
      var(--ink) 820px
    );
  }

  .sky {
    position: absolute;
    inset: 0;
    opacity: 0;
    background: radial-gradient(circle at 440px 1010px, var(--horizon) 452px, var(--sky) 610px, var(--deep) 980px);
    transition: opacity 320ms ease-out;
  }

  .sky.shown {
    opacity: 1;
  }

  .stars {
    position: absolute;
    inset: 0 0 auto;
    height: 300px;
    background:
      radial-gradient(circle at 62px 58px, #fff 1px, transparent 1.6px),
      radial-gradient(circle at 128px 132px, rgb(255 255 255 / 0.5) 0.8px, transparent 1.4px),
      radial-gradient(circle at 176px 40px, rgb(255 255 255 / 0.6) 0.8px, transparent 1.4px),
      radial-gradient(circle at 318px 66px, #ffc9a3 1.2px, transparent 1.8px),
      radial-gradient(circle at 372px 152px, rgb(255 255 255 / 0.7) 0.9px, transparent 1.5px),
      radial-gradient(circle at 396px 48px, rgb(255 255 255 / 0.45) 0.8px, transparent 1.4px),
      radial-gradient(circle at 84px 226px, rgb(255 255 255 / 0.4) 0.8px, transparent 1.4px),
      radial-gradient(circle at 338px 250px, rgb(255 255 255 / 0.4) 0.8px, transparent 1.4px);
  }

  .text {
    position: absolute;
    top: 286px;
    left: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 440px;
    padding: 0 36px;
    text-align: center;
  }

  h1,
  h2 {
    margin: 0;
    font-size: 32px;
    font-weight: 700;
    line-height: 36px;
    letter-spacing: -0.032em;
    white-space: pre-line;
    animation: fade 260ms ease-out both;
  }

  p {
    max-width: 368px;
    margin: 10px 0 0;
    font-size: 13px;
    font-weight: 500;
    line-height: 17px;
    white-space: pre-line;
    text-wrap: balance;
  }

  .to p {
    color: rgb(255 255 255 / 0.82);
  }

  .action {
    height: 32px;
    margin-top: 16px;
    padding: 0 16px;
    border: 0;
    border-radius: 16px;
    background: var(--ember);
    color: var(--ink);
    font-size: 13px;
    font-weight: 600;
    transition: background-color var(--transition);
  }

  .action:hover {
    background: #ffa56f;
  }

  .skip {
    height: 28px;
    margin-top: 6px;
    padding: 0 12px;
    border: 0;
    border-radius: 14px;
    background: none;
    color: rgb(255 255 255 / 0.82);
    font-size: 12.5px;
    font-weight: 500;
    transition: background-color var(--transition);
  }

  .skip:hover {
    background: rgb(255 255 255 / 0.12);
  }

  .skip:focus-visible,
  .action:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 3px;
  }

  .pick:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 3px;
  }

  .dock {
    position: absolute;
    top: 482px;
    left: 0;
    display: flex;
    justify-content: center;
    gap: 14px;
    width: 440px;
  }

  .pick {
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 9px;
    background: none;
    transition: translate 260ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }

  .pick:hover {
    translate: 0 -2px;
  }

  .pick[aria-pressed='true'] {
    box-shadow: 0 0 0 2.5px rgb(255 255 255 / 0.95);
    translate: 0 -6px;
  }

  .tile {
    display: block;
    width: 100%;
    height: 100%;
    padding: 14%;
    border-radius: 26%;
    background: #fff;
    object-fit: contain;
  }

  .pick .tile {
    padding: 5px;
  }

  .route {
    position: absolute;
    inset: 0;
    width: 880px;
    height: 550px;
    pointer-events: none;
  }

  .route path {
    fill: none;
    stroke: url('#route-ink');
    stroke-dasharray: 7 9;
    stroke-linecap: round;
    stroke-width: 2;
  }

  .slot {
    position: absolute;
    width: 83px;
    height: 83px;
    margin: -41.5px;
    border: 1.5px dashed rgb(255 190 150 / 0.7);
    border-radius: 22px;
    background: rgb(255 143 79 / 0.14);
    opacity: 0;
    transition: opacity 220ms ease-out;
  }

  .slot.shown {
    opacity: 1;
  }

  .mark {
    position: absolute;
    top: 183px;
    left: 220px;
    width: 112px;
    height: 112px;
    margin: -56px;
    filter: drop-shadow(0 0 26px rgb(255 120 60 / 0.45));
    transition: translate 420ms cubic-bezier(0.34, 1.56, 0.64, 1);
  }

  .mark.aside {
    translate: 46px -40px;
  }

  .mark.flying {
    animation: fly 1.4s ease-in-out infinite;
  }

  .hero {
    position: absolute;
    width: 115px;
    height: 115px;
    margin: -57.5px;
    cursor: grab;
    filter: drop-shadow(0 8px 14px rgb(0 0 0 / 0.24));
    touch-action: none;
    transition:
      translate 520ms cubic-bezier(0.34, 1.4, 0.64, 1),
      rotate 320ms ease-out,
      scale 320ms ease-out;
  }

  .hero .tile {
    animation: fade 260ms ease-out both;
  }

  .hero.held {
    cursor: grabbing;
    transition: rotate 160ms ease-out;
  }

  .hero.boarded {
    pointer-events: none;
    transition:
      translate 420ms var(--ease-out),
      scale 360ms 160ms ease-in;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  @keyframes pass-in {
    from {
      opacity: 0;
      transform: translateY(14px) scale(0.95);
    }
  }

  /* Leaves past the top right corner and comes back in from the bottom left. */
  @keyframes fly {
    20% {
      translate: -10px 9px;
    }
    55% {
      translate: 290px -260px;
      animation-timing-function: step-end;
    }
    56% {
      translate: -290px 260px;
      animation-timing-function: ease-out;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    *,
    .hero.boarded,
    .hero.held {
      animation: none !important;
      transition: none !important;
    }
  }
</style>
