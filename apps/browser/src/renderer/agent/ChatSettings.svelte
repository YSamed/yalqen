<script lang="ts">
  import { t } from '../../shared/i18n';
  import type {
    AgentChatSettings,
    AgentChatState,
    AgentEffort,
    AgentPermissionMode,
    AgentWorkMode,
  } from '../../shared/agent';
  import Select from '../ui/Select.svelte';
  import ComposerSettings from './ComposerSettings.svelte';
  import { modelName } from './model-name';

  interface Option<T> {
    value: T;
    label: string;
    short?: string;
  }

  let {
    chat,
    area,
    workModeLabels,
    onfailed,
  }: {
    chat: AgentChatState;
    area: string;
    workModeLabels: Record<AgentWorkMode, string>;
    onfailed(): void;
  } = $props();

  const modes: Option<AgentPermissionMode>[] = [
    { value: 'default', label: t('agentChat.modeDefault') },
    { value: 'acceptEdits', label: t('agentChat.modeAcceptEdits') },
    { value: 'auto', label: t('agentChat.modeAuto') },
    { value: 'plan', label: t('agentChat.modePlan') },
  ];
  const replyLengths = [
    { value: 'short' as const, label: t('agentChat.replyShort'), short: t('agentChat.replyShortChip') },
    { value: 'detailed' as const, label: t('agentChat.replyDetailed'), short: t('agentChat.replyDetailedChip') },
  ];
  const effortLabels: Record<AgentEffort, string> = {
    low: t('agentChat.effortLow'),
    medium: t('agentChat.effortMedium'),
    high: t('agentChat.effortHigh'),
    xhigh: t('agentChat.effortXhigh'),
    max: t('agentChat.effortMax'),
  };
  const workModes = $derived(
    (Object.keys(workModeLabels) as AgentWorkMode[]).map((value) => ({ value, label: workModeLabels[value] })),
  );
  const models: Option<string>[] = $derived([
    {
      value: '',
      label: chat.model ? `${t('agentChat.modelDefault')} · ${modelName(chat.model)}` : t('agentChat.modelDefault'),
      short: chat.model ? modelName(chat.model) : t('agentChat.modelLabel'),
    },
    ...chat.models.filter((model) => model.value !== 'default'),
  ]);
  const efforts = $derived(
    chat.models.find((model) => [chat.modelChoice ?? 'default', chat.model].includes(model.value))?.efforts ?? [],
  );
  const effortOptions: Option<string>[] = $derived([
    { value: '', label: t('agentChat.effortDefault'), short: t('agentChat.effortAuto') },
    ...efforts.map((effort) => ({ value: effort, label: effortLabels[effort] })),
  ]);
  const summary = $derived(
    [
      chat.provider === 'claude' && chat.permissionMode !== 'default' && chipOf(modes, chat.permissionMode),
      chat.workMode !== 'normal' && workModeLabels[chat.workMode],
      models.length > 1 ? chipOf(models, chat.modelChoice ?? '') : t('agentChat.settings'),
    ]
      .filter(Boolean)
      .join(' · '),
  );

  function chipOf<T>(options: readonly Option<T>[], value: T): string {
    const option = options.find((item) => item.value === value);
    return option ? (option.short ?? option.label) : '';
  }

  async function configure(settings: AgentChatSettings): Promise<void> {
    try {
      await window.yalqen.configureAgentChat(chat.id, settings);
    } catch {
      onfailed();
    }
  }
</script>

<ComposerSettings label={t('agentChat.settings')} {summary} {area}>
  {#if chat.provider === 'claude'}
    <span class="setting-label">{t('agentChat.modeLabel')}</span>
    <Select
      aria-label={t('agentChat.modeLabel')}
      value={chat.permissionMode}
      options={modes}
      onchange={(permissionMode) => configure({ permissionMode })}
    />
  {/if}
  <span class="setting-label">{t('agentChat.workMode')}</span>
  <Select
    aria-label={t('agentChat.workMode')}
    title={t(`agentChat.workHint.${chat.workMode}`)}
    value={chat.workMode}
    options={workModes}
    onchange={(workMode) => configure({ workMode })}
  />
  <span class="setting-label">{t('agentChat.replyLength')}</span>
  <Select
    aria-label={t('agentChat.replyLength')}
    title={t(chat.replyLength === 'short' ? 'agentChat.replyShortHint' : 'agentChat.replyDetailedHint')}
    value={chat.replyLength}
    options={replyLengths}
    onchange={(replyLength) => configure({ replyLength })}
  />
  {#if models.length > 1}
    <span class="setting-label">{t('agentChat.modelLabel')}</span>
    <Select
      aria-label={t('agentChat.modelLabel')}
      title={chat.model ?? t('agentChat.modelLabel')}
      value={chat.modelChoice ?? ''}
      options={models}
      onchange={(model) => configure({ model: model || null })}
    />
  {/if}
  {#if efforts.length}
    <span class="setting-label">{t('agentChat.effortLabel')}</span>
    <Select
      aria-label={t('agentChat.effortLabel')}
      title={t('agentChat.effortLabel')}
      value={chat.effort ?? ''}
      options={effortOptions}
      onchange={(effort) => configure({ effort: (effort || null) as AgentEffort | null })}
    />
  {/if}
</ComposerSettings>
