<script lang="ts">
  import type { WhatsNewArt } from '../../shared/whats-new';
  import { PET_COLORS, PET_SPRITES, type PetSprite } from '../pet/sprites';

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

{#snippet upright(d: string, x: number, y: number, depth: number)}
  <!-- Turned so that the shape stands straight in the picture. -->
  {#each ['edge', 'side', 'face'] as part (part)}
    {#each part === 'face' ? [0] : layers(depth) as offset (offset)}
      <path class={part} transform="{plane(x, y + offset)} rotate(-28)" {d} />
    {/each}
  {/each}
{/snippet}

{#snippet pixels(sprite: PetSprite, dx = 0, dy = 0)}
  {#each sprite.rows as row, y (y)}
    {#each row as color, x (x)}
      {#if color !== '.'}
        <rect x={sprite.x + dx + x} y={sprite.y + dy + y} width="1" height="1" fill={PET_COLORS[color]} />
      {/if}
    {/each}
  {/each}
{/snippet}

{#snippet titlebar(width = 206)}
  <path class="line" d="M0 22H{width}" />
  {#each [12, 23, 34] as cx (cx)}
    <circle class="dot" {cx} cy="11" r="3" />
  {/each}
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
        {@render titlebar()}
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
    {:else if name === 'subtitles'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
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
        {@render titlebar()}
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
        {@render titlebar(150)}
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
    {:else if name === 'vpn'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84M16 90H60M16 106H76" />
      </g>
      <g class="float">
        {@render upright(
          'M0-65C15-52 32-44 50-43V2C50 36 29 58 0 70-29 58-50 36-50 2V-43C-32-44-15-52 0-65Z',
          256,
          84,
          14,
        )}
        <g transform="{plane(256, 84)} rotate(-28)">
          {#each ['tint', 'glow'] as part (part)}
            <path class={part} d="M0-49C12-40 24-34 38-33V2C38 27 22 45 0 54-22 45-38 27-38 2V-33C-24-34-12-40 0-49Z" />
          {/each}
          <path class="line hands" d="M-17 3-5 17 18-16" />
        </g>
      </g>
    {:else if name === 'player'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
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
    {:else if name === 'pet'}
      <!-- Drawn from the front: the pixel art looks pasted on when the window under it is tilted. -->
      <g transform="translate(86 26)">
        <rect class="edge" width="172" height="230" rx="14" />
        <rect class="face" width="172" height="230" rx="14" />
        {#each [14, 26, 38] as cx (cx)}
          <circle class="dot" {cx} cy="15" r="3.4" />
        {/each}
        <rect class="tint" x="10" y="30" width="152" height="24" rx="7" />
        {#each [42, 68, 90] as cy (cy)}
          <circle class="line" cx="25" {cy} r="4.5" />
        {/each}
        <path class="line soft" d="M40 42H112M40 68H96M40 90H120M10 172H162" />
      </g>
      <g class="float">
        <g class="pixels" transform="translate(126 132) scale(3)">
          {@render pixels(PET_SPRITES.farLeg)}
          {@render pixels(PET_SPRITES.farLeg, 9)}
          {@render pixels(PET_SPRITES.tail)}
          {@render pixels(PET_SPRITES.headHappy)}
          {@render pixels(PET_SPRITES.nearLeg)}
          {@render pixels(PET_SPRITES.nearLeg, 16)}
          {@render pixels(PET_SPRITES.shell)}
          {@render pixels(PET_SPRITES.heart, 0, -2)}
        </g>
      </g>
    {:else if name === 'archive'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M70 22V136" />
        <rect class="tint" x="8" y="30" width="54" height="14" rx="4" />
        {#each [50, 70, 90] as y (y)}
          <rect class="ghost" x="8" {y} width="54" height="14" rx="4" />
        {/each}
      </g>
      <g class="float">
        {@render slab(236, 58, 84, 74, 8, 16)}
        <g transform={plane(236, 58)}>
          <rect class="glow" width="84" height="74" rx="8" />
          <rect class="tint" x="12" y="14" width="60" height="46" rx="4" />
          <path class="line hands" d="M30 37H54" />
        </g>
      </g>
      <g class="float late">
        {@render slab(214, 26, 72, 18, 5, 4)}
        <g transform={plane(214, 26)}>
          <circle class="tint" cx="11" cy="9" r="4" />
          <path class="line soft" d="M22 9H58" />
        </g>
      </g>
    {:else if name === 'blocked'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 38H92M16 52H78M16 104H92M16 118H60" />
        <rect class="ghost" x="16" y="64" width="92" height="28" rx="4" />
        <rect class="ghost" x="134" y="34" width="58" height="88" rx="4" />
      </g>
      <g class="float">
        {@render slab(212, 34, 108, 68, 8, 7)}
        <g transform={plane(212, 34)}>
          <rect class="tint" x="10" y="10" width="38" height="48" rx="4" />
          <path class="line soft" d="M58 18H96M58 32H88M58 46H94" />
          <rect class="glow" width="108" height="68" rx="8" />
          <path class="line hands" d="M10 58 98 10" />
        </g>
      </g>
    {:else if name === 'keyboard'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M40 42H112M40 66H92M40 90H104M40 114H80" />
        {#each [34, 58, 82, 106] as y (y)}
          <rect class="tint" x="14" {y} width="18" height="16" rx="4" />
          <rect class="line" x="14" {y} width="18" height="16" rx="4" />
        {/each}
      </g>
      <g class="float">
        {@render slab(238, 44, 76, 76, 14, 14)}
        <g transform={plane(238, 44)}>
          <rect class="tint" x="8" y="8" width="60" height="60" rx="9" />
          <rect class="glow" x="8" y="8" width="60" height="60" rx="9" />
          <path class="line hands" d="M27 24 45 38 27 52" />
        </g>
      </g>
    {:else if name === 'reading'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M48 40H112M48 58H158M48 98H158M48 114H126" />
        <rect class="tint" x="40" y="68" width="126" height="20" rx="4" />
        <path class="line soft" d="M48 78H142" />
      </g>
      <g class="float">
        {@render slab(236, 40, 92, 72, 12, 8)}
        <g transform={plane(236, 40)}>
          <rect class="glow" width="92" height="72" rx="12" />
          <path class="line hands" d="M14 54 27 18 40 54M19 42H35" />
          <path class="tint" d="M52 30H58L66 22V50L58 42H52Z" />
          <path class="line hands" d="M52 30H58L66 22V50L58 42H52ZM73 29Q78 36 73 43M79 22Q89 36 79 50" />
        </g>
      </g>
    {:else if name === 'web-app'}
      {@render slab(92, 82, 150, 112, 12, 9)}
      <g transform={plane(92, 82)}>
        {@render titlebar(150)}
        <rect class="tint" x="44" y="6" width="40" height="11" rx="4" />
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84" />
      </g>
      <path class="route" d="M186 128C206 120 218 108 226 94" />
      <g class="float">
        {@render slab(250, 34, 84, 84, 20, 12)}
        <g transform={plane(250, 34)}>
          <rect class="tint" x="8" y="8" width="68" height="68" rx="14" />
          <rect class="glow" x="8" y="8" width="68" height="68" rx="14" />
          <circle class="line hands" cx="42" cy="42" r="21" />
          <path class="line hands" d="M21 42H63M42 21C30 34 30 50 42 63C54 50 54 34 42 21" />
        </g>
      </g>
    {:else if name === 'report'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 38H70M16 52H58M16 66H64M16 80H50" />
        <rect class="ghost" x="86" y="34" width="108" height="78" rx="6" />
      </g>
      <g class="float">
        {@render slab(172, 58, 108, 78, 6, 5)}
        <g transform={plane(172, 58)}>
          <rect class="glow" width="108" height="78" rx="6" />
          <rect class="tint" x="12" y="12" width="84" height="32" rx="4" />
          <path class="line soft" d="M12 56H74M12 67H54" />
        </g>
      </g>
      <g class="float late">
        {@render slab(274, 46, 52, 52, 26, 7)}
        <g transform={plane(274, 46)}>
          <circle class="tint" cx="26" cy="26" r="20" />
          <path class="line hands" d="M26 16V28M26 35.5V36" />
        </g>
      </g>
    {:else if name === 'private-tab'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M70 22V136M12 42H58M12 58H50" />
        <rect class="ghost" x="8" y="70" width="54" height="16" rx="4" />
      </g>
      <g class="float">
        {@render slab(224, 46, 100, 72, 12, 9)}
        <g transform={plane(224, 46)}>
          <rect class="glow" width="100" height="72" rx="12" />
          <path class="tint" d="M12 30H88Q90 54 68 54 56 54 50 42 44 54 32 54 10 54 12 30Z" />
          <path class="line hands" d="M12 30H88Q90 54 68 54 56 54 50 42 44 54 32 54 10 54 12 30Z" />
        </g>
      </g>
    {:else if name === 'settings'}
      <rect class="ghost" width="72" height="54" rx="8" transform={plane(62, 18)} />
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 42H92M16 58H70M16 74H60M16 106H76" />
      </g>
      <g class="float">
        {@render slab(222, 44, 96, 76, 12, 12)}
        <g transform={plane(222, 44)}>
          <rect class="tint" x="8" y="8" width="80" height="60" rx="8" />
          <rect class="glow" width="96" height="76" rx="12" />
          <path class="line hands" d="M20 26H40M56 26H76M20 50H54M70 50H76" />
          <circle class="line hands" cx="48" cy="26" r="8" />
          <circle class="line hands" cx="62" cy="50" r="8" />
        </g>
      </g>
    {:else if name === 'extensions'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84M16 90H60M16 106H76" />
      </g>
      <g class="float">
        {@render slab(232, 44, 88, 88, 14, 12)}
        <g transform={plane(232, 44)}>
          <rect class="tint" x="8" y="8" width="72" height="72" rx="9" />
          <rect class="glow" x="8" y="8" width="72" height="72" rx="9" />
          <path class="line hands" d="M24 34H36A8 8 0 1 1 52 34H64V46A8 8 0 1 0 64 60V68H24Z" />
        </g>
      </g>
    {:else if name === 'background-tab'}
      <g class="float late">
        {@render slab(196, 34, 130, 96, 9, 5)}
        <g transform={plane(196, 34)}>
          <rect class="tint" width="130" height="96" rx="9" />
          <path class="line soft" d="M14 18H80M14 32H60" />
        </g>
      </g>
      <g class="float">
        {@render slab(140, 74, 168, 112, 11, 9)}
        <g transform={plane(140, 74)}>
          {@render titlebar(168)}
          <rect class="glow" width="168" height="112" rx="11" />
          <path class="line soft" d="M14 40H104M14 56H86M14 72H118" />
          <path class="line hands" d="M14 90H62" />
        </g>
      </g>
    {:else if name === 'move-tab'}
      {#each [84, 232] as x (x)}
        {@render slab(x, 82, 116, 106, 10, 8)}
        <g transform={plane(x, 82)}>
          {@render titlebar(116)}
          <path class="line soft" d="M12 40H58M12 56H46" />
          <rect class="ghost" x="10" y="70" width="60" height="20" rx="5" />
        </g>
      {/each}
      <g class="float">
        {@render slab(168, 54, 92, 28, 7, 14)}
        <g transform={plane(168, 54)}>
          <rect class="glow" width="92" height="28" rx="7" />
          <rect class="tint" x="8" y="7" width="14" height="14" rx="4" />
          <path class="line hands" d="M32 14H72" />
        </g>
      </g>
    {:else if name === 'pinned-tab'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M70 22V136M12 62H58M12 78H50" />
        {#each [8, 27, 46] as x (x)}
          <rect class="tint" {x} y="31" width="15" height="15" rx="4" />
        {/each}
        <rect class="ghost" x="8" y="92" width="54" height="16" rx="4" />
      </g>
      <g class="float">
        {@render slab(236, 40, 84, 84, 18, 12)}
        <g transform={plane(236, 40)}>
          <rect class="tint" x="8" y="8" width="68" height="68" rx="12" />
          <rect class="glow" x="8" y="8" width="68" height="68" rx="12" />
          <path
            class="line hands"
            transform="translate(10 10) scale(4)"
            d="M5.5 2.5h5M6.5 2.5v4l-2 2v1h7v-1l-2-2v-4M8 9.5v4"
          />
        </g>
      </g>
    {:else if name === 'mini-window'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M12 42H30M12 58H26M12 74H30M12 90H24" />
      </g>
      <g class="float">
        {@render slab(144, 42, 176, 112, 11, 10)}
        <g transform={plane(144, 42)}>
          {@render titlebar(176)}
          <rect class="glow" width="176" height="112" rx="11" />
          <rect class="tint" x="14" y="34" width="46" height="62" rx="5" />
          <rect class="ghost" x="14" y="34" width="46" height="62" rx="5" />
          <path class="line hands" d="M76 48 146 90M146 68V90H120" />
        </g>
      </g>
    {:else if name === 'badge'}
      {@render slab(178, 56, 104, 104, 24, 12)}
      <g transform={plane(178, 56)}>
        <rect class="tint" x="10" y="10" width="84" height="84" rx="16" />
        <path class="line soft" d="M28 40H76M28 56H62" />
      </g>
      <g class="float">
        {@render slab(262, 38, 46, 46, 23, 7)}
        <g transform={plane(262, 38)}>
          <circle class="tint" cx="23" cy="23" r="16" />
          <circle class="glow" cx="23" cy="23" r="16" />
          <path class="line hands" d="M13 33 33 13" />
        </g>
      </g>
    {:else if name === 'faded'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <rect class="ghost" x="12" y="34" width="108" height="22" rx="6" />
        <path class="line soft" d="M38 45H92" />
        <rect class="ghost" x="12" y="94" width="108" height="22" rx="6" />
        <path class="line soft" d="M38 105H80" />
      </g>
      <g class="float">
        {@render slab(130, 124, 116, 26, 7, 8)}
        <g transform={plane(130, 124)}>
          <rect class="glow" width="116" height="26" rx="7" />
          <rect class="tint" x="7" y="6" width="14" height="14" rx="4" />
          <path class="line hands" d="M30 13H90" />
        </g>
      </g>
    {:else if name === 'mini-extensions'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 42H84M16 58H66M16 74H78M16 90H58M16 106H72" />
      </g>
      <g class="float">
        {@render slab(218, 32, 96, 124, 11, 11)}
        <g transform={plane(218, 32)}>
          {@render titlebar(96)}
          <rect class="glow" width="96" height="124" rx="11" />
          <rect class="tint" x="12" y="36" width="72" height="72" rx="9" />
          <path
            class="line hands"
            transform="translate(4 26)"
            d="M24 34H36A8 8 0 1 1 52 34H64V46A8 8 0 1 0 64 60V68H24Z"
          />
        </g>
      </g>
    {:else if name === 'permissions'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 42H84M16 58H66M16 74H78M16 90H58M16 106H72" />
      </g>
      <g class="float">
        {@render slab(222, 34, 104, 112, 12, 12)}
        <g transform={plane(222, 34)}>
          <path class="line hands" d="M14 24 20 30 30 17M14 48 20 54 30 41" />
          <path class="line soft" d="M42 24H88M42 48H78" />
          <rect class="tint" x="12" y="70" width="80" height="30" rx="8" />
          <rect class="glow" x="12" y="70" width="80" height="30" rx="8" />
        </g>
      </g>
    {:else if name === 'extension-menu'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M70 22V136M12 62H58M12 78H50M84 42H150M84 58H132" />
        {#each [8, 27, 46] as x (x)}
          <rect class="tint" {x} y="31" width="15" height="15" rx="4" />
        {/each}
      </g>
      <g class="float">
        {@render slab(212, 38, 108, 112, 12, 12)}
        <g transform={plane(212, 38)}>
          <rect class="tint" x="8" y="8" width="92" height="26" rx="7" />
          <rect class="glow" x="8" y="8" width="92" height="26" rx="7" />
          <path class="line hands" d="M18 21 23 26 32 15M44 21H88" />
          <path class="line soft" d="M18 50H76M18 66H88M10 80H98M18 96H66" />
        </g>
      </g>
    {:else if name === 'new-year'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <rect class="line" x="36" y="98" width="134" height="18" rx="9" />
        <path class="line soft" d="M50 107H96" />
      </g>
      <g class="float">
        {@render slab(152, 46, 176, 72, 12, 9)}
        <g transform={plane(152, 46)}>
          <rect class="glow" width="176" height="72" rx="12" />
          <path
            class="line hands"
            d="M18 26A11 11 0 0 1 40 26C40 37 18 42 18 54H40M98 26A11 11 0 0 1 120 26C120 37 98 42 98 54H120M134 16H157L142 54"
          />
          {#each ['tint', 'glow'] as part (part)}
            <circle class={part} cx="69" cy="35" r="19" />
          {/each}
          <path class="line hands" d="M51 38C64 45 74 25 87 32" />
        </g>
      </g>
    {:else if name === 'drag'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M12 42H50M12 58H42M12 74H50" />
        <rect class="tint" x="62" y="32" width="66" height="94" rx="6" />
        <rect class="ghost" x="134" y="32" width="62" height="94" rx="6" />
      </g>
      <g class="float">
        {@render slab(238, 46, 84, 64, 8, 12)}
        <g transform={plane(238, 46)}>
          <rect class="glow" width="84" height="64" rx="8" />
          <rect class="tint" x="8" y="8" width="68" height="30" rx="4" />
          <path class="line soft" d="M10 50H56" />
        </g>
      </g>
    {:else if name === 'silent-update'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <rect class="ghost" x="18" y="36" width="104" height="66" rx="6" />
        <path class="line soft" d="M16 118H92" />
      </g>
      <g class="float">
        {@render slab(236, 42, 84, 84, 20, 12)}
        <g transform={plane(236, 42)}>
          <rect class="tint" x="8" y="8" width="68" height="68" rx="14" />
          <rect class="glow" x="8" y="8" width="68" height="68" rx="14" />
          <path class="line hands" d="M60 48A19 19 0 1 1 58 32M60 20V33H47" />
        </g>
      </g>
    {:else if name === 'web-files'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
        <path class="line soft" d="M16 42H92M16 58H70M16 74H84M16 90H60M16 106H76" />
      </g>
      <g class="float">
        {@render upright('M-30-74H14L42-44V62Q42 74 30 74H-30Q-42 74-42 62V-62Q-42-74-30-74Z', 250, 74, 13)}
        <g transform="{plane(250, 74)} rotate(-28)">
          {#each ['tint', 'glow'] as part (part)}
            <path class={part} d="M-30-74H14L42-44V62Q42 74 30 74H-30Q-42 74-42 62V-62Q-42-74-30-74Z" />
          {/each}
          <path class="line hands" d="M14-74V-44H42M-14-12-28 10-14 32M14-12 28 10 14 32M5-18-5 38" />
        </g>
      </g>
    {:else if name === 'update'}
      {@render slab(116, 66, 206, 136, 12, 9)}
      <g transform={plane(116, 66)}>
        {@render titlebar()}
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

  .pixels {
    shape-rendering: crispEdges;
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
