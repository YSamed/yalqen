<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { devicePixelRatio } from 'svelte/reactivity/window';
  import { fade } from 'svelte/transition';
  import { t } from '../../shared/i18n';
  import { cellSize, drawLeaf, drawPet, PET_COLUMNS, PET_ROWS } from './draw-pet';
  import { MAX_LEAVES, Pet } from './pet';

  let { playing, downloading }: { playing: boolean; downloading: boolean } = $props();

  const FED_KEY = 'yalqen:pet-fed-at';
  const HUNGRY_AFTER_MS = 4 * 60 * 60 * 1000;
  const NIGHT_FROM_HOUR = 22;
  const NIGHT_UNTIL_HOUR = 7;
  const DRAG_THRESHOLD = 5;
  const RESTING_WAIT_MS = 70;
  const WALKING_WAIT_MS = 28;
  const LEAVES_WAIT_MS = 1000;

  const pet = new Pet();
  let stage: HTMLElement;
  let body: HTMLElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let leaves: HTMLCanvasElement[] = $state([]);
  let width = 0;
  let height = $state(0);
  const ratio = $derived(devicePixelRatio.current ?? 1);
  const cell = $derived(cellSize(ratio));
  const roomy = $derived(height >= PET_ROWS * cell);

  let fedAt = $state(readFedAt());
  let now = $state(Date.now());
  const hungry = $derived(now - fedAt >= HUNGRY_AFTER_MS);
  const label = $derived(hungry ? t('widgets.petHungry') : t('widgets.pet'));
  $effect(() => {
    const interval = window.setInterval(() => (now = Date.now()), 60_000);
    return () => window.clearInterval(interval);
  });

  function readFedAt(): number {
    const saved = Number(localStorage.getItem(FED_KEY));
    return saved <= Date.now() ? saved : 0;
  }

  function feedingElsewhere(event: StorageEvent): void {
    if (event.key !== FED_KEY) return;
    now = Date.now();
    fedAt = readFedAt();
  }

  function press(): void {
    pet.hungry = hungry;
    if (!pet.press()) return;
    now = fedAt = Date.now();
    localStorage.setItem(FED_KEY, String(fedAt));
  }

  function isNight(): boolean {
    const hour = new Date(now).getHours();
    return hour >= NIGHT_FROM_HOUR || hour < NIGHT_UNTIL_HOUR;
  }

  // Drawing every frame kept the interface busy all day; the pet is slow enough to look the same with fewer.
  function frameWait(): number {
    if (pet.mode === 'held' || pet.y !== 0 || pet.lift > 0.5 || pet.leaves.length > 0) return 0;
    const resting = pet.mode === 'idle' && pet.pace === 0 && pet.turn < 0 && pet.groove < 0.05;
    return resting || pet.mode === 'sleep' ? RESTING_WAIT_MS : WALKING_WAIT_MS;
  }

  function show(): void {
    if (!canvas || !body) return;
    drawPet(canvas, pet, Math.round(cell * ratio));
    const snap = (value: number) => Math.round(value * ratio) / ratio;
    body.style.transform = `translate(${snap(pet.x - (PET_COLUMNS / 2) * cell)}px, ${snap(pet.y + pet.lift)}px)`;
    leaves.forEach((element, index) => {
      const leaf = pet.leaves[index];
      element.hidden = !leaf;
      if (leaf) element.style.transform = `translate(${snap(leaf.x - 3.5 * cell)}px, ${snap(leaf.y + 3 * cell)}px)`;
    });
  }

  $effect(() => {
    if (!canvas) return;
    let frame = 0;
    let timer = 0;
    let last = performance.now();
    const next = () => (frame = requestAnimationFrame(tick));
    function tick(time: number): void {
      const seconds = Math.min(0.1, Math.max(0, (time - last) / 1000));
      last = time;
      pet.step(seconds, {
        width,
        cell,
        hungry,
        playing,
        downloading,
        night: isNight(),
        calm: prefersReducedMotion.current,
      });
      show();
      const wait = frameWait();
      if (wait) timer = window.setTimeout(next, wait);
      else next();
    }
    next();
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  });

  $effect(() => {
    let floor: number | null = null;
    const observer = new ResizeObserver(() => {
      // Measured from the window's bottom, so resizing the window does not throw the pet around.
      const nextFloor = window.innerHeight - stage.getBoundingClientRect().bottom;
      if (roomy && floor !== null && nextFloor !== floor) {
        pet.floorMoved(floor - nextFloor);
        show();
      }
      floor = nextFloor;
      width = stage.clientWidth;
      height = stage.clientHeight;
    });
    observer.observe(stage);
    return () => observer.disconnect();
  });

  $effect(() =>
    window.yalqen.onTabsCleaned((ids) => {
      if (prefersReducedMotion.current) return;
      const floor = stage.getBoundingClientRect();
      pet.serve(
        ids.slice(0, MAX_LEAVES).map((id) => {
          const row = document.querySelector(`.row[data-tab-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
          return row
            ? { x: row.left - floor.left + 18, y: row.top + row.height / 2 - floor.bottom }
            : { x: floor.width / 2, y: -floor.height };
        }),
      );
      // Cleaning a full list usually makes the room the pet needs; without it these would fly much later.
      window.setTimeout(() => roomy || pet.clearLeaves(), LEAVES_WAIT_MS);
    }),
  );

  let grab: { x: number; y: number } | null = null;
  let dragged = false;

  function pointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    dragged = false;
    grab = { x: event.clientX - pet.x, y: event.clientY - pet.y };
    body!.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent): void {
    if (!grab) return;
    const point = { x: event.clientX - grab.x, y: event.clientY - grab.y };
    if (!dragged && Math.hypot(point.x - pet.x, point.y - pet.y) < DRAG_THRESHOLD) return;
    dragged = true;
    pet.hold(point, { width, height, cell });
  }

  function pointerUp(): void {
    grab = null;
    pet.release();
  }

  function click(): void {
    if (!dragged) press();
    dragged = false;
  }

  function keyDown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    press();
  }
</script>

<svelte:window onstorage={feedingElsewhere} />

<div class="stage" bind:this={stage} style:--cell="{cell}px">
  {#if roomy}
    <div
      class="pet"
      role="button"
      tabindex="0"
      aria-label={label}
      bind:this={body}
      onclick={click}
      onkeydown={keyDown}
      onpointerdown={pointerDown}
      onpointermove={pointerMove}
      onpointerup={pointerUp}
      onlostpointercapture={pointerUp}
      in:fade={{ duration: prefersReducedMotion.current ? 0 : 200 }}
    >
      <canvas bind:this={canvas} style:width="{PET_COLUMNS * cell}px" style:height="{PET_ROWS * cell}px"></canvas>
    </div>
  {/if}
  {#each { length: MAX_LEAVES }, index (index)}
    <canvas class="leaf" hidden aria-hidden="true" bind:this={leaves[index]} use:drawLeaf></canvas>
  {/each}
</div>

<style>
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .pet,
  .leaf {
    position: absolute;
    bottom: 0;
    left: 0;
  }
  .pet {
    outline: none;
    touch-action: none;
    -webkit-app-region: no-drag;
  }
  .pet:focus-visible {
    filter: drop-shadow(0 0 3px var(--focus));
  }
  .pet canvas {
    display: block;
  }
  .leaf {
    width: calc(7 * var(--cell));
    height: calc(6 * var(--cell));
    image-rendering: pixelated;
    pointer-events: none;
  }
</style>
