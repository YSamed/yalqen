<script lang="ts">
  import type { SettingsValues, SettingsView } from '../../shared/types';
  import { PRIVACY_SERVICES, type PrivacyService } from '../../shared/privacy-services';
  import { t, type MessageKey } from '../../shared/i18n';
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

  const rows: { service: PrivacyService; title: MessageKey; hint: MessageKey }[] = [
    { service: 'passwordSavingEnabled', title: 'settings.savePasswords', hint: 'settings.savePasswordsHint' },
    { service: 'autofillAddressEnabled', title: 'settings.autofillAddresses', hint: 'settings.autofillAddressesHint' },
    { service: 'autofillCreditCardEnabled', title: 'settings.autofillCards', hint: 'settings.autofillCardsHint' },
  ];
</script>

{#each rows as row (row.service)}
  {@const setting = PRIVACY_SERVICES[row.service]}
  {@const controller = controllers[row.service]}
  <SettingRow
    title={t(row.title)}
    hint={t(row.hint)}
    detail={controller ? t('settings.controlledByExtension', { name: controller }) : undefined}
  >
    <Switch
      label={t(row.title)}
      checked={controller ? (values.privacyOverrides[row.service]?.value ?? values[setting]) : values[setting]}
      disabled={!!controller}
      onchange={(checked) => update({ [setting]: checked })}
    />
  </SettingRow>
{/each}
