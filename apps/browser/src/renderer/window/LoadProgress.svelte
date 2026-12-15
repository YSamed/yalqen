<script lang="ts">
  let { loading, since = null }: { loading: boolean; since?: number | null } = $props();

  const STEP_MS = 450;

  // The page reports only loading or not, so the bar creeps toward 90% and completes when loading ends.
  // Progress follows the load's start time, so every bar of a tab agrees and a remounted bar resumes.
  function creep(elapsed: number): number {
    return 0.9 - 0.78 * 0.84 ** Math.floor(Math.max(0, elapsed) / STEP_MS);
  }

  function initialProgress(): number {
    return loading ? creep(Date.now() - (since ?? Date.now())) : 0;
  }

  let progress = $state(initialProgress());
  let finishing = $state(false);
  let started = false;

  $effect(() => {
    if (loading) {
      started = true;
      finishing = false;
      const origin = since ?? Date.now();
      let timer: ReturnType<typeof setTimeout>;
      const tick = () => {
        const elapsed = Math.max(0, Date.now() - origin);
        progress = creep(elapsed);
        timer = setTimeout(tick, STEP_MS - (elapsed % STEP_MS));
      };
      tick();
      return () => clearTimeout(timer);
    }
    if (!started) return;
    started = false;
    progress = 1;
    finishing = true;
    const timer = setTimeout(() => {
      finishing = false;
      progress = 0;
    }, 900);
    return () => clearTimeout(timer);
  });
</script>

<span
  class="load-progress"
  class:active={loading || finishing}
  class:finishing
  style:--progress={progress}
  aria-hidden="true"
>
  <span class="fill"></span>
</span>

<style>
  .load-progress {
    --tint: var(--frame-primary, var(--accent));
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: var(--radius-md);
    container-type: inline-size;
    opacity: 0;
    pointer-events: none;
  }

  .load-progress.active {
    opacity: 1;
    transition: opacity var(--duration-fast) ease-out;
  }

  .load-progress.finishing {
    opacity: 0;
    transition: opacity 380ms ease-out 420ms;
  }

  .fill {
    position: absolute;
    top: 0;
    bottom: 0;
    left: -100cqw;
    width: 100cqw;
    background: linear-gradient(to top, rgb(from var(--tint) r g b / 0.2), rgb(from var(--tint) r g b / 0.06) 75%);
    transform: translateX(calc(var(--progress) * 100cqw));
  }

  .active .fill {
    transition: transform 450ms cubic-bezier(0.23, 1, 0.32, 1);
  }

  .finishing .fill {
    transition-duration: 380ms;
  }

  .fill::after {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    height: 1.5px;
    background: linear-gradient(
      to right,
      rgb(from var(--tint) r g b / 0.5),
      var(--tint) calc(100% - 40px),
      color-mix(in srgb, var(--tint) 40%, #fff)
    );
    box-shadow: 0 0 6px rgb(from var(--tint) r g b / 0.7);
    content: '';
  }

  @media (prefers-reduced-motion: reduce) {
    .load-progress.active .fill,
    .load-progress.active,
    .load-progress.finishing {
      transition: none;
    }
  }
</style>
