<script lang="ts">
  import type { WhatsNewArt } from '../../shared/whats-new';

  let { name }: { name: WhatsNewArt } = $props();

  // Drawings lie on a tilted plane: x runs right and down, y runs left and down.
  const plane = (x: number, y: number) => `matrix(0.92 0.25 -0.5 0.5 ${x} ${y})`;
  const layers = (depth: number) => Array.from({ length: depth }, (_, index) => depth - index);
</script>

{#snippet slab(x: number, y: number, width: number, height: number, radius: number, depth: number)}
  <!-- The same shape stacked downwards: outlined copies make the silhouette, plain ones fill the side. -->
  {#each layers(depth) as offset (offset)}
    <rect class="edge" {width} {height} rx={radius} transform={plane(x, y + offset)} />
  {/each}
  {#each layers(depth) as offset (offset)}
    <rect class="side" {width} {height} rx={radius} transform={plane(x, y + offset)} />
  {/each}
  <rect class="face" {width} {height} rx={radius} transform={plane(x, y)} />
{/snippet}

<div class="scene" aria-hidden="true">
  <!-- The two ribbons of the Yalqen mark, stretched across the picture. -->
  <svg viewBox="0 0 344 210" preserveAspectRatio="none">
    <linearGradient id="upper">
      <stop class="full" />
      <stop class="clear" offset="0.9" />
    </linearGradient>
    <linearGradient id="lower">
      <stop class="clear" offset="0.1" />
      <stop class="full" offset="1" />
    </linearGradient>
    <path fill="url(#upper)" d="M0 0H344V44C278 12 206 34 146 74 96 106 44 112 0 88Z" />
    <path fill="url(#lower)" d="M344 112C298 90 250 100 198 134 138 172 62 180 0 150V210H344Z" />
  </svg>

  <svg class="drawing" viewBox="0 0 344 210">
    {#if name === 'split'}
      {@render slab(122, 62, 206, 136, 12, 9)}
      <g transform={plane(122, 62)}>
        <path class="line" d="M0 22H206" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <rect class="ghost" x="8" y="30" width="112" height="98" rx="6" />
        <rect class="ghost" x="128" y="30" width="70" height="98" rx="6" />
      </g>
      <g class="float">
        {@render slab(114, 49, 112, 98, 6, 4)}
        <g transform={plane(114, 49)}>
          <rect class="glow" width="112" height="98" rx="6" />
          <path class="line soft" d="M14 20H70M14 34H96M14 48H84" />
          <rect class="tint" x="14" y="62" width="44" height="24" rx="4" />
        </g>
      </g>
      <g class="float late">
        {@render slab(224, 79, 70, 98, 6, 4)}
        <g transform={plane(224, 79)}>
          <rect class="glow" width="70" height="98" rx="6" />
          <rect class="tint" x="12" y="14" width="46" height="34" rx="4" />
          <path class="line soft" d="M12 62H58M12 76H44" />
        </g>
      </g>
    {:else if name === 'sidebar'}
      {@render slab(122, 62, 206, 136, 12, 9)}
      <g transform={plane(122, 62)}>
        <path class="line" d="M0 22H206" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <path class="line soft" d="M92 44H180M92 60H160M92 76H174M92 92H146" />
        <rect class="ghost" x="6" y="28" width="66" height="102" rx="6" />
      </g>
      <g class="float">
        {@render slab(101, 58, 66, 102, 6, 4)}
        <g transform={plane(101, 58)}>
          <rect class="tint" x="8" y="10" width="50" height="16" rx="4" />
          <path class="line soft" d="M14 40H50M14 56H44M14 72H50" />
          <rect class="glow" width="66" height="102" rx="6" />
        </g>
        <path class="pointer" d="M78 112V134L84 129 88 138 92 136 88 127.5H96Z" />
      </g>
    {:else if name === 'profiles'}
      {@render slab(214, 72, 104, 118, 10, 8)}
      <g transform={plane(214, 72)}>
        <circle class="line" cx="24" cy="26" r="11" />
        <path class="line" d="M24 18V26L18 24" />
        <path class="line soft" d="M46 26H86M14 56H86M14 72H70M14 88H80" />
      </g>
      <g class="float">
        {@render slab(116, 44, 104, 118, 10, 8)}
        <g transform={plane(116, 44)}>
          <path class="tint" d="M15 14H33V38L24 31 15 38Z" />
          <path class="line" d="M15 14H33V38L24 31 15 38Z" />
          <path class="line soft" d="M46 26H86M14 56H86M14 72H70M14 88H80" />
          <rect class="glow" width="104" height="118" rx="10" />
        </g>
      </g>
    {:else if name === 'subtitles'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        <path class="line" d="M0 22H206" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84M16 90H60" />
      </g>
      <g class="float">
        {@render slab(204, 44, 128, 84, 9, 7)}
        <g transform={plane(204, 44)}>
          <path class="tint" d="M1 58 34 26 58 48 78 34 127 70V75Q127 83 119 83H9Q1 83 1 75Z" />
          <circle class="tint" cx="98" cy="20" r="8" />
          <path class="line" d="M1 58 34 26 58 48 78 34 127 70" />
          <rect class="glow caption" x="18" y="58" width="92" height="17" rx="5" />
          <path class="caption-text" d="M28 66.5H62M69 66.5H100" />
        </g>
      </g>
    {:else if name === 'translate'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        <rect class="line" x="44" y="6" width="150" height="11" rx="5.5" />
        <rect class="tint" x="176" y="8" width="16" height="7" rx="3.5" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <path class="line" d="M0 22H206" />
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84M16 90H60M16 106H76" />
      </g>
      <g class="float">
        {@render slab(228, 50, 92, 92, 18, 9)}
        <g transform={plane(228, 50)}>
          <rect class="tint" x="8" y="8" width="76" height="76" rx="12" />
          <rect class="glow" x="8" y="8" width="76" height="76" rx="12" />
          <path class="line hands" d="M18 62 31 28 44 62M23 50H39" />
          <path class="line hands" d="M51 40H77M64 32V36M56 44Q62 60 77 66M72 44Q66 60 51 66" />
        </g>
      </g>
    {:else if name === 'proxy'}
      {@render slab(92, 82, 150, 112, 12, 9)}
      <g transform={plane(92, 82)}>
        <path class="line" d="M0 22H150" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84" />
      </g>
      <path class="route" d="M200 140C228 130 242 104 246 76" />
      <path class="line soft blocked" d="M210 160C250 172 292 168 332 150M284 158 298 172M298 158 284 172" />
      <g class="float">
        {@render slab(232, 30, 80, 46, 8, 7)}
        <g transform={plane(232, 30)}>
          <rect class="glow" width="80" height="46" rx="8" />
          <path class="line soft" d="M12 14H48M12 30H40" />
          <circle class="tint" cx="64" cy="23" r="7" />
          <circle class="line" cx="64" cy="23" r="3" />
        </g>
      </g>
    {:else if name === 'player'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        <path class="line" d="M0 22H206" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <rect class="ghost" x="20" y="34" width="166" height="88" rx="6" />
        <rect class="ghost" x="98" y="56" width="70" height="46" rx="4" />
      </g>
      <g class="float">
        {@render slab(92, 40, 156, 64, 10, 6)}
        <g transform={plane(92, 40)}>
          <rect class="glow" width="156" height="64" rx="10" />
          <rect class="tint" x="12" y="10" width="20" height="20" rx="5" />
          <path class="line soft" d="M42 16H104M42 26H78" />
          <path class="tint" d="M134 13V27L146 20Z" />
          <path class="line" d="M134 13V27L146 20Z" />
          <path class="line soft" d="M12 48H144" />
          <path class="line hands" d="M12 48H86" />
          <circle class="caption" cx="86" cy="48" r="4.5" />
        </g>
      </g>
    {:else if name === 'update'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        <path class="line" d="M0 22H206" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84M16 90H60M16 106H76" />
      </g>
      <g class="float">
        {@render slab(228, 50, 92, 92, 46, 9)}
        <g transform={plane(228, 50)}>
          <circle class="tint" cx="46" cy="46" r="34" />
          <circle class="glow" cx="46" cy="46" r="34" />
          <path class="line hands" transform="rotate(-28 46 46)" d="M46 28V62M33 50 46 63 59 50" />
        </g>
      </g>
    {:else}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        <path class="line" d="M0 22H206" />
        <circle class="dot" cx="12" cy="11" r="3" />
        <circle class="dot" cx="23" cy="11" r="3" />
        <circle class="dot" cx="34" cy="11" r="3" />
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84M16 90H60M16 106H76" />
      </g>
      <g class="float">
        {@render slab(228, 50, 92, 92, 46, 9)}
        <g transform={plane(228, 50)}>
          <circle class="tint" cx="46" cy="46" r="34" />
          <circle class="glow" cx="46" cy="46" r="34" />
          <path class="line hands" d="M46 22V46L29 40" />
        </g>
      </g>
    {/if}
  </svg>
</div>

<style>
  .scene {
    --glow: light-dark(var(--accent), color-mix(in srgb, var(--accent) 72%, white));
    --ink: light-dark(color-mix(in srgb, var(--accent) 22%, #24262b), color-mix(in srgb, var(--accent) 18%, #e8eaec));
    --paper: light-dark(#ffffff, color-mix(in srgb, var(--accent) 8%, #2b2d31));
    --paper-side: light-dark(
      color-mix(in srgb, var(--accent) 14%, #f1f2f3),
      color-mix(in srgb, var(--accent) 10%, #1b1c1f)
    );
    position: relative;
    overflow: hidden;
    height: 100%;
    border-radius: inherit;
    background: color-mix(in srgb, var(--accent) 12%, light-dark(#ffffff, #1b1c1f));
  }

  .full,
  .clear {
    stop-color: var(--accent);
    stop-opacity: 0.55;
  }

  .clear {
    stop-opacity: 0.04;
  }

  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .drawing * {
    vector-effect: non-scaling-stroke;
  }

  .edge {
    fill: var(--ink);
    stroke: var(--ink);
    stroke-width: 2.4;
  }

  .side {
    fill: var(--paper-side);
  }

  .face {
    fill: var(--paper);
    stroke: var(--ink);
    stroke-width: 1.2;
  }

  .line {
    fill: none;
    stroke: var(--ink);
    stroke-linecap: round;
    stroke-width: 1.2;
  }

  .line.soft {
    opacity: 0.32;
    stroke-width: 2.4;
  }

  .hands {
    stroke-width: 2.6;
  }

  .pointer {
    fill: var(--ink);
    stroke: var(--paper);
    stroke-linejoin: round;
    stroke-width: 1.5;
  }

  .dot {
    fill: var(--ink);
    opacity: 0.5;
  }

  .ghost {
    fill: none;
    stroke: var(--ink);
    stroke-dasharray: 3 4;
    opacity: 0.5;
  }

  .tint {
    fill: var(--glow);
    opacity: 0.22;
  }

  .glow {
    fill: none;
    stroke: var(--glow);
    stroke-width: 2.6;
    filter: drop-shadow(0 0 3px var(--glow));
  }

  .caption {
    fill: var(--glow);
  }

  .route {
    fill: none;
    stroke: var(--glow);
    stroke-dasharray: 6 5;
    stroke-linecap: round;
    stroke-width: 2.6;
    filter: drop-shadow(0 0 3px var(--glow));
  }

  .blocked {
    stroke-dasharray: 3 5;
  }

  .caption-text {
    fill: none;
    stroke: var(--paper);
    stroke-linecap: round;
    stroke-width: 3;
  }

  .float {
    animation: settle calc(var(--duration-slow) * 2.5) var(--ease-out) both;
  }

  .late {
    animation-delay: var(--duration-fast);
  }

  @keyframes settle {
    from {
      opacity: 0;
      transform: translateY(-22px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .float {
      animation: none;
    }
  }
</style>
