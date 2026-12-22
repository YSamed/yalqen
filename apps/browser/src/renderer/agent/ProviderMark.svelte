<script lang="ts">
  import type { AgentProviderId } from '../../shared/agent';
  import claudeLogo from './providers/claude.png';
  import codexLogo from './providers/codex.png';

  let { provider }: { provider: AgentProviderId } = $props();

  const uid = $props.id();
  const GEMINI_GLOWS = [
    { color: '#ff4641', x: 9, y: 2 },
    { color: '#ffcc00', x: 0, y: 12 },
    { color: '#00b95c', x: 12, y: 24 },
  ];
</script>

{#if provider === 'claude'}
  <img src={claudeLogo} alt="" />
{:else if provider === 'codex'}
  <img src={codexLogo} alt="" />
{:else}
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <clipPath id="{uid}-star">
        <path
          d="M12 1.5c.9 5.6 4.9 9.6 10.5 10.5-5.6.9-9.6 4.9-10.5 10.5-.9-5.6-4.9-9.6-10.5-10.5 5.6-.9 9.6-4.9 10.5-10.5z"
        />
      </clipPath>
      {#each GEMINI_GLOWS as glow, index (glow.color)}
        <radialGradient id="{uid}-glow-{index}" cx={glow.x} cy={glow.y} r="11" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color={glow.color} />
          <stop offset="1" stop-color={glow.color} stop-opacity="0" />
        </radialGradient>
      {/each}
    </defs>
    <g clip-path="url(#{uid}-star)">
      <rect width="24" height="24" fill="#3186ff" />
      {#each GEMINI_GLOWS as glow, index (glow.color)}
        <rect width="24" height="24" fill="url(#{uid}-glow-{index})" />
      {/each}
    </g>
  </svg>
{/if}

<style>
  img,
  svg {
    display: block;
    width: 28px;
    height: 28px;
  }
</style>
