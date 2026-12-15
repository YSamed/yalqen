<script lang="ts">
  import { t } from '../../shared/i18n';

  let {
    rect,
  }: {
    rect: {
      x: number;
      y: number;
      width: number;
      height: number;
      value: number;
      side: 'right' | 'left' | 'bottom';
    };
  } = $props();

  const send = window.yalqen.send;
  let dragging = $state(false);
  const horizontal = $derived(rect.side === 'bottom');

  function down(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragging = true;
  }

  function move(event: PointerEvent): void {
    if (dragging) send({ type: 'resize-devtools', position: horizontal ? event.clientY : event.clientX });
  }

  function key(event: KeyboardEvent): void {
    const forward = horizontal ? 'ArrowDown' : 'ArrowRight';
    const back = horizontal ? 'ArrowUp' : 'ArrowLeft';
    const direction = event.key === back ? -1 : event.key === forward ? 1 : 0;
    if (!direction) return;
    event.preventDefault();
    const center = horizontal ? rect.y + rect.height / 2 : rect.x + rect.width / 2;
    send({ type: 'resize-devtools', position: center + direction * (event.shiftKey ? 64 : 16) });
  }

  function up(event: PointerEvent): void {
    dragging = false;
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="divider"
  class:dragging
  class:horizontal
  data-tools={rect.side}
  role="separator"
  tabindex="0"
  aria-orientation={horizontal ? 'horizontal' : 'vertical'}
  aria-valuenow={rect.value}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-label={t('window.resizeDevTools')}
  style:left="{rect.x}px"
  style:top="{rect.y}px"
  style:width="{rect.width}px"
  style:height="{rect.height}px"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onkeydown={key}
></div>

<style>
  .divider {
    position: fixed;
    z-index: var(--z-sticky);
    cursor: col-resize;
  }

  .divider.horizontal {
    cursor: row-resize;
  }

  /* DevTools' own panel color; reaches under its rounded corners so no page color shows through the gap. */
  .divider::before {
    position: absolute;
    inset: 0;
    background: light-dark(#ffffff, #282828);
    content: '';
  }

  .divider[data-tools='right']::before {
    right: -4px;
  }

  .divider[data-tools='left']::before {
    left: -4px;
  }

  /* Docked at the bottom, the gap meets DevTools' tab bar, which is lighter than its panels. */
  .divider[data-tools='bottom']::before {
    bottom: -4px;
    background: light-dark(#edf2fa, #3c3c3c);
  }

  .divider::after {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 2px;
    height: 32px;
    border-radius: 1px;
    background: var(--text-muted);
    content: '';
    opacity: 0;
    transform: translate(-50%, -50%);
    transition: opacity var(--transition);
  }

  .divider.horizontal::after {
    width: 32px;
    height: 2px;
  }

  .divider:hover::after,
  .divider:focus-visible::after,
  .divider.dragging::after {
    opacity: 0.6;
  }
</style>
