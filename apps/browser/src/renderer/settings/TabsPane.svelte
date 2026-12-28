<script lang="ts">
  import type { SettingsValues } from '../../shared/types';
  import type { SidebarWidgetId } from '../../shared/sidebar-widgets';
  import { t } from '../../shared/i18n';
  import { IS_MAC } from '../platform';
  import Switch from '../ui/Switch.svelte';
  import SettingRow from './SettingRow.svelte';
  import SettingToggle from './SettingToggle.svelte';

  let { values, update }: { values: SettingsValues; update: (patch: Partial<SettingsValues>) => Promise<void> } =
    $props();

  function toggleWidget(id: SidebarWidgetId, shown: boolean): Promise<void> {
    const others = values.sidebarWidgets.filter((widget) => widget !== id);
    return update({ sidebarWidgets: shown ? [...others, id] : others });
  }
</script>

<h2>{t('settings.tabPanel')}</h2>
<SettingToggle
  setting="addressInSidebar"
  hint={IS_MAC ? undefined : t('settings.addressInSidebarHintNewWindows')}
  {values}
  {update}
/>
<SettingToggle setting="sidebarHoverOpen" {values} {update} />
<SettingToggle setting="dimUnloadedTabs" {values} {update} />
<SettingToggle setting="sameTabsEveryWindow" {values} {update} />
<SettingToggle setting="pinnedTabsStayHome" {values} {update} />
<SettingToggle setting="pinnedTilesOnly" {values} {update} />
<SettingToggle setting="linkPeek" {values} {update} />
<SettingToggle setting="openLinksInBackground" {values} {update} />
<SettingToggle setting="recentTabCycling" {values} {update} />
<SettingToggle setting="pageSwipe" {values} {update} />
<SettingToggle setting="tabModes" {values} {update} />
<SettingToggle setting="autoDeveloperMode" disabled={!values.tabModes} {values} {update} />
<SettingToggle setting="bookmarksPanel" {values} {update} />
<SettingRow title={t('settings.mediaPlayer')} hint={t('settings.mediaPlayerHint')}>
  <Switch
    label={t('settings.mediaPlayer')}
    checked={values.sidebarWidgets.includes('media')}
    onchange={(checked) => toggleWidget('media', checked)}
  />
</SettingRow>
<SettingRow title={t('settings.pet')} hint={t('settings.petHint')}>
  <Switch
    label={t('settings.pet')}
    checked={values.sidebarWidgets.includes('pet')}
    onchange={(checked) => toggleWidget('pet', checked)}
  />
</SettingRow>

<h2>{t('settings.miniSection')}</h2>
<SettingToggle setting="miniWindow" {values} {update} />
<SettingToggle setting="largeMiniWindow" disabled={!values.miniWindow} {values} {update} />
<SettingToggle setting="pictureInPicture" {values} {update} />
