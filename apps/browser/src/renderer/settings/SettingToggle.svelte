<script lang="ts">
  import type { SettingsValues } from '../../shared/types';
  import { t, type MessageKey } from '../../shared/i18n';
  import Switch from '../ui/Switch.svelte';
  import SettingRow from './SettingRow.svelte';

  /** The on/off settings that have the texts `settings.<name>` and `settings.<name>Hint`. */
  type ToggleSetting = {
    [K in keyof SettingsValues]: SettingsValues[K] extends boolean
      ? `settings.${K}` | `settings.${K}Hint` extends MessageKey
        ? K
        : never
      : never;
  }[keyof SettingsValues];

  let {
    setting,
    hint,
    disabled = false,
    values,
    update,
  }: {
    setting: ToggleSetting;
    hint?: string;
    disabled?: boolean;
    values: SettingsValues;
    update: (patch: Partial<SettingsValues>) => Promise<void>;
  } = $props();

  const title = $derived(t(`settings.${setting}`));
</script>

<SettingRow {title} hint={hint ?? t(`settings.${setting}Hint`)}>
  <Switch label={title} checked={values[setting]} {disabled} onchange={(checked) => update({ [setting]: checked })} />
</SettingRow>
