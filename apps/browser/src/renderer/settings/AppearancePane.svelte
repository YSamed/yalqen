<script lang="ts">
  import { DEFAULT_ZOOM_FACTORS, type SettingsValues } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { IS_MAC } from '../platform';
  import Select from '../ui/Select.svelte';
  import Switch from '../ui/Switch.svelte';
  import ChoiceCards from './ChoiceCards.svelte';
  import SettingRow from './SettingRow.svelte';

  let {
    values,
    update,
    section,
  }: {
    values: SettingsValues;
    update: (patch: Partial<SettingsValues>) => Promise<void>;
    section: 'look' | 'tabs';
  } = $props();

  type Theme = SettingsValues['theme'];
  const themeOptions = [
    { value: 'system', label: t('settings.themeSystem') },
    { value: 'light', label: t('settings.themeLight') },
    { value: 'dark', label: t('settings.themeDark') },
  ] as const;

  const zoomOptions = DEFAULT_ZOOM_FACTORS.map((factor) => ({
    value: factor,
    label: t('settings.zoomPercent', { percent: Math.round(factor * 100) }),
  }));
</script>

{#snippet mockWindow(scheme: 'light' | 'dark')}
  <rect class="win {scheme}" width="160" height="100" rx="6" />
  <rect class="side {scheme}" width="40" height="100" rx="6" />
  <rect class="line {scheme}" x="8" y="12" width="24" height="5" rx="2.5" />
  <rect class="dot" x="8" y="23" width="20" height="5" rx="2.5" />
  <rect class="line {scheme}" x="8" y="34" width="22" height="5" rx="2.5" />
  <rect class="line {scheme}" x="50" y="12" width="98" height="7" rx="3.5" />
  <rect class="line {scheme}" x="50" y="27" width="70" height="4" rx="2" />
  <rect class="line {scheme}" x="50" y="36" width="82" height="4" rx="2" />
{/snippet}

{#snippet themePreview(theme: Theme)}
  <svg viewBox="0 0 160 100">
    {#if theme === 'system'}
      <defs><clipPath id="theme-half"><rect width="80" height="100" /></clipPath></defs>
      {@render mockWindow('dark')}
      <g clip-path="url(#theme-half)">{@render mockWindow('light')}</g>
    {:else}
      {@render mockWindow(theme)}
    {/if}
  </svg>
{/snippet}

{#if section === 'look'}
  <h2>{t('settings.theme')}</h2>
  <ChoiceCards
    label={t('settings.theme')}
    options={themeOptions}
    value={values.theme}
    onchange={(value) => update({ theme: value })}
    preview={themePreview}
  />
  <SettingRow title={t('settings.darkSites')} hint={t('settings.darkSitesHint')}>
    <Switch
      label={t('settings.darkSites')}
      checked={values.darkSites}
      onchange={(checked) => update({ darkSites: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.pageZoom')} hint={t('settings.pageZoomHint')} labelFor="default-zoom">
    <Select
      controlled
      id="default-zoom"
      options={zoomOptions}
      value={values.defaultZoom}
      onchange={(value) => update({ defaultZoom: value })}
    />
  </SettingRow>
{:else}
  <h2>{t('settings.tabPanel')}</h2>
  <SettingRow
    title={t('settings.addressInSidebar')}
    hint={IS_MAC ? t('settings.addressInSidebarHint') : t('settings.addressInSidebarHintNewWindows')}
  >
    <Switch
      label={t('settings.addressInSidebar')}
      checked={values.addressInSidebar}
      onchange={(checked) => update({ addressInSidebar: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.sidebarHoverOpen')} hint={t('settings.sidebarHoverOpenHint')}>
    <Switch
      label={t('settings.sidebarHoverOpen')}
      checked={values.sidebarHoverOpen}
      onchange={(checked) => update({ sidebarHoverOpen: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.sameTabsEveryWindow')} hint={t('settings.sameTabsEveryWindowHint')}>
    <Switch
      label={t('settings.sameTabsEveryWindow')}
      checked={values.sameTabsEveryWindow}
      onchange={(checked) => update({ sameTabsEveryWindow: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.pinnedTabsStayHome')} hint={t('settings.pinnedTabsStayHomeHint')}>
    <Switch
      label={t('settings.pinnedTabsStayHome')}
      checked={values.pinnedTabsStayHome}
      onchange={(checked) => update({ pinnedTabsStayHome: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.linkPeek')} hint={t('settings.linkPeekHint')}>
    <Switch
      label={t('settings.linkPeek')}
      checked={values.linkPeek}
      onchange={(checked) => update({ linkPeek: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.recentTabCycling')} hint={t('settings.recentTabCyclingHint')}>
    <Switch
      label={t('settings.recentTabCycling')}
      checked={values.recentTabCycling}
      onchange={(checked) => update({ recentTabCycling: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.pageSwipe')} hint={t('settings.pageSwipeHint')}>
    <Switch
      label={t('settings.pageSwipe')}
      checked={values.pageSwipe}
      onchange={(checked) => update({ pageSwipe: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.tabModes')} hint={t('settings.tabModesHint')}>
    <Switch
      label={t('settings.tabModes')}
      checked={values.tabModes}
      onchange={(checked) => update({ tabModes: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.autoDeveloperMode')} hint={t('settings.autoDeveloperModeHint')}>
    <Switch
      label={t('settings.autoDeveloperMode')}
      checked={values.autoDeveloperMode}
      disabled={!values.tabModes}
      onchange={(checked) => update({ autoDeveloperMode: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.bookmarksPanel')} hint={t('settings.bookmarksPanelHint')}>
    <Switch
      label={t('settings.bookmarksPanel')}
      checked={values.bookmarksPanel}
      onchange={(checked) => update({ bookmarksPanel: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.mediaPlayer')} hint={t('settings.mediaPlayerHint')}>
    <Switch
      label={t('settings.mediaPlayer')}
      checked={values.sidebarWidgets.includes('media')}
      onchange={(checked) => update({ sidebarWidgets: checked ? ['media'] : [] })}
    />
  </SettingRow>
{/if}

<style>
  svg {
    --mock-light: #ffffff;
    --mock-light-side: #f1f1f3;
    --mock-light-line: #d6d6db;
    --mock-dark: #1b1b1e;
    --mock-dark-side: #111113;
    --mock-dark-line: #36363c;
  }

  .win.light {
    fill: var(--mock-light);
  }

  .side.light {
    fill: var(--mock-light-side);
  }

  .line.light {
    fill: var(--mock-light-line);
  }

  .win.dark {
    fill: var(--mock-dark);
  }

  .side.dark {
    fill: var(--mock-dark-side);
  }

  .line.dark {
    fill: var(--mock-dark-line);
  }

  .dot {
    fill: var(--accent);
  }
</style>
