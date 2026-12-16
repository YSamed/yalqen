<script lang="ts">
  import { t } from '../../shared/i18n';

  let { maximized }: { maximized: boolean } = $props();

  const send = window.yalqen.send;
</script>

<div class="caption">
  <button
    type="button"
    aria-label={t('window.minimize')}
    title={t('window.minimize')}
    onclick={() => send({ type: 'window-control', control: 'minimize' })}
  >
    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 5h9" /></svg>
  </button>
  <button
    type="button"
    aria-label={maximized ? t('window.restore') : t('window.maximize')}
    title={maximized ? t('window.restore') : t('window.maximize')}
    onclick={() => send({ type: 'window-control', control: 'toggle-maximize' })}
  >
    {#if maximized}
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" /></svg>
    {:else}
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 0.5h9v9h-9z" /></svg>
    {/if}
  </button>
  <button
    type="button"
    class="close"
    aria-label={t('menu.closeWindow')}
    title={t('menu.closeWindow')}
    onclick={() => send({ type: 'window-control', control: 'close' })}
  >
    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 0.5l9 9M9.5 0.5l-9 9" /></svg>
  </button>
</div>

<style>
  .caption {
    display: flex;
    flex: none;
    -webkit-app-region: no-drag;
  }

  button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: rgb(from var(--text) r g b / 0.7);
  }

  button:hover {
    background-color: var(--surface-hover);
  }

  button.close:hover {
    background-color: #c42b1c;
    color: #fff;
  }

  svg {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1;
  }
</style>
