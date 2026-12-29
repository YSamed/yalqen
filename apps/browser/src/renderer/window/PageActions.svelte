<script lang="ts">
  import type { TabSnapshot } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import IconButton from '../ui/IconButton.svelte';
  import { anchorRect } from './anchor';
  import TranslateButton from './TranslateButton.svelte';

  let { tab, inSplit = false }: { tab: TabSnapshot; inSplit?: boolean } = $props();

  const send = window.yalqen.send;
  const webPage = $derived(
    tab.url.startsWith('http') || tab.url.startsWith('file:') || tab.url.startsWith('yalqen-local:'),
  );
</script>

{#if webPage}
  <span class="page-actions" role="group" aria-label={t('toolbar.pageActions')}>
    <IconButton
      icon="bookmarks"
      tone={tab.bookmarked ? 'accent' : 'muted'}
      class="bookmark"
      label={tab.bookmarked ? t('toolbar.removeBookmark') : t('toolbar.addBookmark')}
      title={tab.bookmarked ? t('toolbar.removeBookmarkTitle') : t('toolbar.addBookmarkTitle')}
      aria-pressed={tab.bookmarked}
      onclick={() => send({ type: 'toggle-bookmark' })}
    />
    {#if !inSplit}
      <IconButton
        icon="split"
        tone="muted"
        class="split"
        label={t('toolbar.splitWithTab')}
        onclick={() => send({ type: 'split-new-tab' })}
      />
    {/if}
    <IconButton
      icon="link"
      tone="muted"
      class="copy-link"
      label={t('toolbar.copyLink')}
      onclick={() => send({ type: 'dev-command', id: 'copy-address' })}
    />
    {#if tab.dark !== undefined}
      <IconButton
        icon={tab.dark ? 'moon' : 'sun'}
        tone={tab.dark ? 'accent' : 'muted'}
        class="site-dark"
        label={tab.dark ? t('toolbar.siteDarkOff') : t('toolbar.siteDarkOn')}
        aria-pressed={tab.dark}
        onclick={() => send({ type: 'toggle-site-dark' })}
      />
    {/if}
    <IconButton
      icon="sliders"
      tone="muted"
      class="site-settings"
      label={t('toolbar.siteSettings')}
      onclick={(event) => send({ type: 'open-site-info', anchor: anchorRect(event.currentTarget) })}
    />
    <TranslateButton {tab} />
  </span>
{/if}

<style>
  .page-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }
</style>
