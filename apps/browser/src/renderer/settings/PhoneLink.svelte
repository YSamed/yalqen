<script lang="ts">
  import { onMount } from 'svelte';
  import { encode } from 'uqr';
  import type { PhoneLinkAction, PhoneLinkView } from '../../shared/types';
  import { getLocale, t } from '../../shared/i18n';
  import Button from '../ui/Button.svelte';
  import SettingRow from './SettingRow.svelte';

  const REFRESH_MS = 2000;
  const MODULE_PX = 3.5;
  const api = window.yalqenSettings;
  let link = $state<PhoneLinkView>({ name: null, syncedAt: null, code: null });

  const code = $derived(link.code ? encode(link.code, { ecc: 'L', border: 3 }) : null);
  const path = $derived(
    code?.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join('') ?? '',
  );
  const detail = $derived(
    link.name
      ? t('settings.phoneLinked', {
          name: link.name,
          time: new Date(link.syncedAt ?? 0).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }),
        })
      : undefined,
  );

  async function run(action: PhoneLinkAction): Promise<void> {
    link = await api.phoneLink(action);
  }

  onMount(() => {
    void run('view');
    const timer = setInterval(() => void run('view'), REFRESH_MS);
    return () => {
      clearInterval(timer);
      void api.phoneLink('cancel');
    };
  });
</script>

<SettingRow title={t('settings.phone')} {detail} hint={t('settings.phoneHint')}>
  {#if link.name}
    <Button variant="ghost" onclick={() => run('unlink')}>{t('settings.phoneUnlink')}</Button>
  {:else if link.code}
    <Button variant="ghost" onclick={() => run('cancel')}>{t('settings.phoneCancel')}</Button>
  {:else}
    <Button variant="primary" onclick={() => run('pair')}>{t('settings.phonePair')}</Button>
  {/if}
</SettingRow>
{#if code}
  <div class="row pairing">
    <svg
      viewBox="0 0 {code.size} {code.size}"
      width={code.size * MODULE_PX}
      height={code.size * MODULE_PX}
      role="img"
      aria-label={t('settings.phoneCode')}
      shape-rendering="crispEdges"
    >
      <path d={path} />
    </svg>
    <div class="guide">
      <ol>
        <li>{t('settings.phoneStepScan')}</li>
        <li>{t('settings.phoneStepOpen')}</li>
        <li>{t('settings.phoneStepConnect')}</li>
      </ol>
      <p class="hint">{t('settings.phoneNetwork')}</p>
    </div>
  </div>
{/if}

<style>
  .row.row.pairing {
    padding-block: 12px;
  }

  svg {
    flex: none;
    border-radius: var(--radius-md);
    background: #fff;
    fill: #000;
  }

  .guide {
    display: grid;
    flex: 1;
    gap: 12px;
  }

  ol {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
    counter-reset: step;
  }

  li {
    display: flex;
    align-items: center;
    gap: 8px;
    counter-increment: step;
  }

  li::before {
    content: counter(step);
    display: grid;
    flex: none;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: var(--radius-round);
    background: color-mix(in srgb, var(--text) 10%, transparent);
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
  }

  p {
    margin: 0;
  }
</style>
