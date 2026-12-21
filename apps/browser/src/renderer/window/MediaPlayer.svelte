<script lang="ts">
  import type { MediaInfo, MediaSkip } from '../../shared/sidebar-widgets';
  import { t } from '../../shared/i18n';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';

  let { media }: { media: MediaInfo } = $props();

  const send = window.yalqen.send;

  let pressed = $state<{ playing: boolean; since: number } | null>(null);
  const playing = $derived(pressed && pressed.since >= media.updatedAt ? pressed.playing : media.playing);
  $effect(() => {
    if (!pressed) return;
    const timer = window.setTimeout(() => (pressed = null), 2000);
    return () => window.clearTimeout(timer);
  });

  function toggle(): void {
    pressed = { playing: !playing, since: Date.now() };
    send({ type: 'toggle-media', id: media.tabId });
  }

  let now = $state(Date.now());
  $effect(() => {
    if (!media.playing || media.duration === null) return;
    now = Date.now();
    const interval = window.setInterval(() => (now = Date.now()), 1000);
    return () => window.clearInterval(interval);
  });
  const position = $derived.by(() => {
    if (media.position === null || media.duration === null) return null;
    const elapsed = media.playing ? (Math.max(0, now - media.updatedAt) / 1000) * media.rate : 0;
    return Math.min(media.duration, media.position + elapsed);
  });

  let brokenIcon = $state<string | null>(null);

  const timed = $derived(position !== null && media.duration !== null);
  let scrub = $state<number | null>(null);
  let target = $state<{ seconds: number; since: number } | null>(null);
  $effect(() => {
    if (!target) return;
    const timer = window.setTimeout(() => (target = null), 2000);
    return () => window.clearTimeout(timer);
  });
  const shown = $derived(target && target.since >= media.updatedAt ? target.seconds : position);
  const scrubbed = $derived(scrub !== null && media.duration !== null ? scrub * media.duration : null);
  const progress = $derived.by(() => {
    if (!media.duration) return 0;
    return (scrubbed ?? shown ?? 0) / media.duration;
  });

  function clock(seconds: number): string {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = String(total % 60).padStart(2, '0');
    return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
  }

  function showTab(): void {
    send({ type: 'activate-tab', id: media.tabId });
  }

  function skip(direction: MediaSkip): void {
    send({ type: 'skip-media', id: media.tabId, direction });
  }

  function seek(seconds: number): void {
    if (seconds === 0 || position === null || media.duration === null) return;
    target = { seconds: Math.min(media.duration, Math.max(0, position + seconds)), since: Date.now() };
    send({ type: 'seek-media', id: media.tabId, seconds });
  }

  function fractionAt(event: PointerEvent): number {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return rect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0;
  }

  function pointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    scrub = fractionAt(event);
  }

  function pointerMove(event: PointerEvent): void {
    if (scrub !== null) scrub = fractionAt(event);
  }

  function pointerUp(): void {
    if (scrub === null) return;
    const fraction = scrub;
    scrub = null;
    if (position !== null && media.duration !== null) seek(Math.round(fraction * media.duration - position));
  }

  function seekByKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') seek(-5);
    else if (event.key === 'ArrowRight') seek(5);
    else if (event.key === 'Home' && position !== null) seek(-Math.round(position));
    else if (event.key === 'End' && position !== null && media.duration !== null)
      seek(Math.floor(media.duration - position));
    else if (event.key === ' ' || event.key === 'k') toggle();
    else return;
    event.preventDefault();
  }

  function appear(node: Element) {
    return fly(node, { y: 6, duration: prefersReducedMotion.current ? 0 : 200, easing: cubicOut });
  }
</script>

<section class="player" aria-label={t('widgets.media')} in:appear>
  <div class="head">
    <button
      class="open"
      title={t('widgets.showTab', { title: media.title })}
      aria-label={t('widgets.showTab', { title: media.title })}
      onclick={showTab}
    >
      <span class="site-icon">
        {#if media.faviconUrl && media.faviconUrl !== brokenIcon}
          <img
            src={media.faviconUrl}
            alt=""
            draggable="false"
            width="16"
            height="16"
            onerror={() => (brokenIcon = media.faviconUrl)}
          />
        {:else}
          <Icon name="globe" size={16} />
        {/if}
      </span>
      <span class="text">
        <span class="title">{media.title}</span>
        {#if media.site}<span class="site">{media.site}</span>{/if}
      </span>
    </button>
    <IconButton
      size="sm"
      class="play"
      icon={playing ? 'pause' : 'play'}
      label={playing ? t('widgets.pause') : t('widgets.play')}
      onclick={toggle}
    />
  </div>
  {#if timed || media.canPrevious || media.canNext}
    <div class="timeline" class:timed class:scrubbing={scrubbed !== null}>
      {#if media.canPrevious}
        <IconButton
          size="sm"
          tone="muted"
          class="skip"
          icon="skip-back"
          label={t('widgets.previous')}
          onclick={() => skip('previous')}
        />
      {/if}
      {#if position !== null && media.duration !== null}
        <span class="time" class:swaps={media.canPrevious}>{clock(scrubbed ?? shown ?? position)}</span>
        <div
          class="track"
          role="slider"
          tabindex="0"
          aria-label={media.title}
          aria-valuemin={0}
          aria-valuemax={Math.round(media.duration)}
          aria-valuenow={Math.round(shown ?? position)}
          aria-valuetext={t('widgets.elapsed', { elapsed: clock(shown ?? position), duration: clock(media.duration) })}
          onpointerdown={pointerDown}
          onpointermove={pointerMove}
          onpointerup={pointerUp}
          onpointercancel={() => (scrub = null)}
          onkeydown={seekByKey}
        >
          <span class="line"><span class="fill" style:width="{progress * 100}%"></span></span>
        </div>
        <span class="time" class:swaps={media.canNext}>{clock(media.duration)}</span>
      {/if}
      {#if media.canNext}
        <IconButton
          size="sm"
          tone="muted"
          class="skip"
          icon="skip-forward"
          label={t('widgets.next')}
          onclick={() => skip('next')}
        />
      {/if}
    </div>
  {/if}
</section>

<style>
  .player {
    flex: none;
    margin-top: auto;
    padding: var(--space-3) var(--space-5);
    border-radius: var(--radius-lg);
    background: var(--card-tile);
    color: var(--text);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-4);
    min-width: 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    text-align: start;
  }

  .site-icon {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--icon-md);
    height: var(--icon-md);
    color: var(--text-muted);
  }

  .site-icon img {
    border-radius: var(--radius-xs);
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    line-height: var(--leading-tight);
  }

  .title,
  .site {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    font-size: var(--text-md);
    font-weight: var(--weight-medium);
  }

  .site {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }

  .time {
    flex: none;
    color: var(--text-muted);
    font-size: var(--text-2xs);
    font-variant-numeric: tabular-nums;
  }

  .player :global(.play),
  .player :global(.play:hover:not(:disabled)) {
    background-color: var(--text);
    color: var(--page);
  }

  .timeline {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    height: var(--space-8);
    margin-top: var(--space-1);
  }

  .player:not(:hover, :focus-within) .timeline.timed :global(.skip),
  .timeline.scrubbing :global(.skip),
  .player:is(:hover, :focus-within) .timeline:not(.scrubbing) .swaps {
    display: none;
  }

  .track {
    display: flex;
    flex: 1;
    align-items: center;
    height: 100%;
    border-radius: var(--radius-sm);
    cursor: pointer;
    touch-action: none;
  }

  .line {
    flex: 1;
    height: 3px;
    overflow: hidden;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--text) 18%, transparent);
  }

  .fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--text);
    transition: width 1s linear;
  }

  .timeline.scrubbing .fill {
    transition: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .fill {
      transition: none;
    }
  }
</style>
