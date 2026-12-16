<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { ConfirmAnswer, ConfirmOpen } from '../../shared/types';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';

  const api = window.yalqenConfirm;

  let open = $state<ConfirmOpen | null>(null);
  let card = $state<HTMLElement>();

  function answer(value: ConfirmAnswer): void {
    if (!open) return;
    open = null;
    api.answer(value);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    answer(false);
  }

  onMount(() =>
    api.onOpen(async (next) => {
      document.documentElement.style.setProperty('--accent', next.accent);
      open = next;
      await tick();
      // Keyboard users still get the ring once they press a key; a fresh dialog should not open with one.
      card
        ?.querySelector<HTMLButtonElement>(next.alwaysLabel ? '[data-confirm]' : '[data-cancel]')
        ?.focus({ focusVisible: false });
    }),
  );
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <div class="scrim">
    <div
      class={['card', open.danger && 'danger', open.tint && 'tinted', open.alwaysLabel && 'roomy']}
      style:--menu-tint={open.tint}
      bind:this={card}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
    >
      <header>
        {#if open.image}
          <img class="badge image" src={open.image} alt="" />
        {:else}
          <span class="badge"><Icon name={open.icon} size={16} /></span>
        {/if}
        <div class="heading">
          <h1 id="confirm-title">{open.title}</h1>
          {#if open.message && open.items.length === 0}<p id="confirm-message">{open.message}</p>{/if}
        </div>
      </header>
      {#if open.items.length > 0}
        <div class="divider"></div>
        {#if open.message}<p id="confirm-message" class="section">{open.message}</p>{/if}
        <ul>
          {#each open.items as item, index (index)}
            <li><Icon name="check" size={14} /><span>{item}</span></li>
          {/each}
        </ul>
      {/if}
      <div class="divider"></div>
      <div class="actions">
        {#if open.alwaysLabel}
          <Button variant="tonal" class="always" onclick={() => answer('always')}>{open.alwaysLabel}</Button>
        {/if}
        <Button variant="tonal" data-cancel onclick={() => answer(false)}>
          {open.cancelLabel}{#if open.alwaysLabel}<kbd class="key" aria-hidden="true">ESC</kbd>{/if}
        </Button>
        <Button variant={open.danger ? 'danger' : 'primary'} data-confirm onclick={() => answer(true)}>
          {open.confirmLabel}{#if open.alwaysLabel}<kbd aria-hidden="true">↵</kbd>{/if}
        </Button>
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
    padding: 24px;
    box-sizing: border-box;
    background: light-dark(rgb(30 30 36 / 0.16), rgb(5 5 7 / 0.4));
    color: var(--text);
    font-family: var(--font);
    animation: fade 140ms var(--ease-out) both;
  }

  /* Same surface, edge and rows as the sidebar menus. */
  .card {
    --menu-surface: light-dark(#f7f7f8, #26282b);
    --menu-line: light-dark(rgb(16 18 24 / 0.08), rgb(255 255 255 / 0.08));
    --tone: var(--accent);
    display: flex;
    flex-direction: column;
    width: min(334px, 100%);
    max-height: 100%;
    overflow: auto;
    box-sizing: border-box;
    padding: 6px;
    border-radius: var(--radius-2xl);
    background: var(--menu-surface);
    box-shadow:
      0 0 0 0.5px light-dark(rgb(16 18 24 / 0.16), rgb(255 255 255 / 0.16)),
      inset 0 1px 0 light-dark(rgb(255 255 255 / 0.7), rgb(255 255 255 / 0.06)),
      0 18px 48px rgb(0 0 0 / 0.32);
    animation: menu-in 140ms var(--ease-out) both;
  }

  .card.tinted {
    --menu-surface: light-dark(
      color-mix(in srgb, var(--menu-tint) 6%, #f7f7f8),
      color-mix(in srgb, var(--menu-tint) 16%, #222427)
    );
  }

  .card.danger {
    --tone: var(--danger, #c94d4d);
  }

  header {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 10px 8px;
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--tone) 16%, transparent);
    color: var(--tone);
  }

  .badge.image {
    object-fit: contain;
    background: none;
  }

  .heading {
    min-width: 0;
    padding-top: 4px;
  }

  h1 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
    line-height: 1.35;
    overflow-wrap: anywhere;
    text-wrap: pretty;
  }

  p {
    margin: 3px 0 0;
    color: var(--text-muted);
    font-size: var(--text-md);
    line-height: 1.4;
  }

  p.section {
    margin: 6px 10px 2px;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }

  .divider {
    flex: none;
    height: 1px;
    margin: 6px 10px;
    background: var(--menu-line);
  }

  ul {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-height: 37px;
    box-sizing: border-box;
    padding: 9px 10px;
    border-radius: var(--radius-md);
    font-size: var(--text-lg);
    font-weight: var(--weight-medium);
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  li :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--text-muted);
  }

  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    padding: 4px;
  }

  .actions :global(.btn) {
    justify-content: center;
    height: 37px;
    border-radius: var(--radius-md);
    font-size: var(--text-lg);
    font-weight: var(--weight-medium);
  }

  .actions :global(.btn.tonal) {
    color: var(--text);
  }

  .roomy {
    width: min(424px, 100%);
    padding: 24px;
    border-radius: 20px;
  }

  .roomy header {
    flex-direction: column;
    gap: 16px;
    padding: 0;
  }

  .roomy .heading {
    padding: 0;
  }

  .roomy h1 {
    font-size: var(--text-3xl);
    line-height: 24px;
  }

  .roomy p {
    margin-top: 10px;
    line-height: 18px;
  }

  .roomy .divider {
    display: none;
  }

  .roomy .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 22px;
    padding: 0;
  }

  .roomy .actions :global(.btn) {
    height: 34px;
    padding: 0 14px;
    border-radius: var(--radius-lg);
    font-size: var(--text-md);
  }

  .roomy .actions :global(.btn.always) {
    margin-right: auto;
    padding: 0 16px;
  }

  kbd {
    margin-left: 9px;
    font: inherit;
    font-size: var(--text-md);
    opacity: 0.7;
  }

  kbd.key {
    padding: 1px 3px;
    border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
    border-radius: 5px;
    font-size: 9px;
    font-weight: 700;
    vertical-align: 1px;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.985);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .scrim,
    .card {
      animation: none;
    }
  }
</style>
