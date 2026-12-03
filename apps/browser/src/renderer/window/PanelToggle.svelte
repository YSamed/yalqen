<script lang="ts">
  import { t } from '../../shared/i18n';
  import IconButton from '../ui/IconButton.svelte';

  let { collapsed }: { collapsed: boolean } = $props();
</script>

<IconButton
  size="lg"
  variant="surface"
  class="panel-toggle"
  icon="sidebar-left"
  label={collapsed ? t('tabPanel.expandSidebar') : t('tabPanel.collapseSidebar')}
  title={collapsed ? t('tabPanel.expandSidebarTitle') : t('tabPanel.collapseSidebarTitle')}
  aria-expanded={!collapsed}
  onclick={() => window.yalqen.send({ type: 'toggle-panel' })}
/>
