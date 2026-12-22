<script lang="ts">
  import type { SettingsValues, SettingsView } from '../../shared/types';
  import { PRIVACY_SERVICES, type PrivacyService } from '../../shared/privacy-services';
  import { t } from '../../shared/i18n';
  import Switch from '../ui/Switch.svelte';
  import SettingRow from './SettingRow.svelte';

  let {
    values,
    controllers,
    update,
  }: {
    values: SettingsValues;
    controllers: SettingsView['privacyControllers'];
    update: (patch: Partial<SettingsValues>) => Promise<void>;
  } = $props();

  const services = Object.keys(PRIVACY_SERVICES) as PrivacyService[];
</script>

{#each services as service (service)}
  {@const setting = PRIVACY_SERVICES[service]}
  {@const controller = controllers[service]}
  <SettingRow
    title={t(`settings.${setting}`)}
    hint={t(`settings.${setting}Hint`)}
    detail={controller ? t('settings.controlledByExtension', { name: controller }) : undefined}
  >
    <Switch
      label={t(`settings.${setting}`)}
      checked={controller ? (values.privacyOverrides[service]?.value ?? values[setting]) : values[setting]}
      disabled={!!controller}
      onchange={(checked) => update({ [setting]: checked })}
    />
  </SettingRow>
{/each}
