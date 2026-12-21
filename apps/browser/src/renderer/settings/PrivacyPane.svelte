<script lang="ts">
  import { HISTORY_MONTHS, type ClearDataRange, type SettingsValues, type ThreatListsView } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { proxyHost, proxyPort, type ProxyScheme, type ProxyStatus } from '../../shared/proxy';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import Switch from '../ui/Switch.svelte';
  import TextField from '../ui/TextField.svelte';
  import SettingRow from './SettingRow.svelte';
  import { IS_MAC } from '../platform';

  let {
    values,
    update,
    threatLists,
    proxyStatus = 'off',
    section,
  }: {
    section: 'protection' | 'advanced';
    values: SettingsValues;
    update: (patch: Partial<SettingsValues>) => Promise<void>;
    threatLists?: ThreatListsView;
    proxyStatus?: ProxyStatus;
  } = $props();

  const api = window.yalqenSettings;
  const dnsOptions = [
    { value: 'automatic', label: t('settings.dnsAutomatic') },
    { value: 'cloudflare', label: 'Cloudflare' },
    { value: 'google', label: 'Google' },
    { value: 'quad9', label: 'Quad9' },
    { value: 'off', label: t('settings.off') },
  ] as const;
  const proxySchemes: { value: ProxyScheme; label: string }[] = [
    { value: 'socks5', label: 'SOCKS5' },
    { value: 'http', label: 'HTTP' },
    { value: 'https', label: 'HTTPS' },
  ];
  let hostDraft = $state('');
  let portDraft = $state('');
  let editingProxy = $state(false);
  $effect(() => {
    if (editingProxy) return;
    hostDraft = values.proxy.host;
    portDraft = values.proxy.port === null ? '' : String(values.proxy.port);
  });
  const draftHost = $derived(hostDraft.trim() ? proxyHost(hostDraft) : '');
  const draftPort = $derived(portDraft.trim() ? proxyPort(portDraft) : null);
  const draftComplete = $derived(!!draftHost && draftPort !== null);
  // While the proxy is on, clearing a field would turn it off, so an empty field counts as a mistake too.
  const proxyInvalid = $derived(
    draftHost === null || (!!portDraft.trim() && draftPort === null) || (values.proxy.enabled && !draftComplete),
  );
  const proxyServerText = $derived(`${values.proxy.host}:${values.proxy.port ?? ''}`);
  const proxyDetail = $derived.by(() => {
    if (!values.proxy.enabled) return draftComplete ? undefined : t('settings.proxyNeedsAddress');
    if (proxyStatus === 'reachable') return t('settings.proxyReachable', { server: proxyServerText });
    if (proxyStatus === 'unreachable') return t('settings.proxyUnreachable', { server: proxyServerText });
    return t('settings.proxyChecking', { server: proxyServerText });
  });

  function saveProxy(patch: Partial<SettingsValues['proxy']> = {}): void {
    if (proxyInvalid) {
      // Turning the proxy off, or picking another type, never waits on a half-typed address: the fields keep the
      // saved server, so a mistake in them can't leave every tab on a proxy the user is trying to leave.
      if (patch.enabled === false || patch.scheme) void update({ proxy: { ...values.proxy, ...patch } });
      if (patch.enabled === false) editingProxy = false;
      return;
    }
    void update({ proxy: { ...values.proxy, host: draftHost ?? '', port: draftPort, ...patch } });
  }

  const historyOptions = HISTORY_MONTHS.map((months) => ({
    value: months,
    label: t(months ? 'settings.months12' : 'settings.keepForever'),
  }));
  const rangeOptions: { value: ClearDataRange; label: string }[] = [
    { value: 'hour', label: t('settings.rangeHour') },
    { value: 'day', label: t('settings.rangeDay') },
    { value: 'week', label: t('settings.rangeWeek') },
    { value: 'month', label: t('settings.rangeMonth') },
    { value: 'all', label: t('settings.rangeAll') },
  ];
  const clearOptions = [
    { key: 'history', label: t('settings.clearHistory') },
    { key: 'downloads', label: t('settings.clearDownloads') },
    { key: 'siteData', label: t('settings.clearSiteData') },
    { key: 'cache', label: t('settings.clearCache') },
  ] as const;

  let clearRange = $state<ClearDataRange>('hour');
  let clearKinds = $state({ history: true, downloads: false, siteData: false, cache: false });
  let clearing = $state(false);
  let cleared = $state(false);
  let clearDialog = $state<HTMLDialogElement>();
  const clearSelected = $derived(Object.values(clearKinds).some(Boolean));

  function openClear(): void {
    cleared = false;
    clearDialog?.showModal();
  }

  async function clearData(): Promise<void> {
    clearing = true;
    cleared = false;
    try {
      await api.clearData({ range: clearRange, ...clearKinds });
      cleared = true;
    } finally {
      clearing = false;
    }
  }
</script>

{#if section === 'protection'}
  <h2>{t('settings.protection')}</h2>
  <SettingRow title={t('threats.protection')} hint={t('threats.protectionHint')}>
    <Switch
      label={t('threats.protection')}
      checked={values.threatProtection}
      onchange={(checked) => update({ threatProtection: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.adBlocker')} hint={t('settings.adBlockerHint')}>
    <Switch
      label={t('settings.adBlocker')}
      checked={values.adBlocking}
      onchange={(checked) => update({ adBlocking: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.httpsOnly')} hint={t('settings.httpsOnlyHint')}>
    <Switch
      label={t('settings.httpsOnly')}
      checked={values.httpsOnly}
      onchange={(checked) => update({ httpsOnly: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.stripTrackingOnCopy')} hint={t('settings.stripTrackingOnCopyHint')}>
    <Switch
      label={t('settings.stripTrackingOnCopy')}
      checked={values.stripTrackingOnCopy}
      onchange={(checked) => update({ stripTrackingOnCopy: checked })}
    />
  </SettingRow>
  {#if IS_MAC}
    <SettingRow title={t('settings.touchIdPasskeys')} hint={t('settings.touchIdPasskeysHint')}>
      <Switch
        label={t('settings.touchIdPasskeys')}
        checked={values.touchIdPasskeys}
        onchange={(checked) => update({ touchIdPasskeys: checked })}
      />
    </SettingRow>
  {/if}
  <SettingRow title={t('settings.blockThirdPartyCookies')} hint={t('settings.blockThirdPartyCookiesHint')}>
    <Switch
      label={t('settings.blockThirdPartyCookies')}
      checked={values.blockThirdPartyCookies}
      onchange={(checked) => update({ blockThirdPartyCookies: checked })}
    />
  </SettingRow>

  <h2>{t('settings.browsingData')}</h2>
  <SettingRow title={t('settings.clearBrowsingData')} hint={t('settings.clearBrowsingDataRowHint')}>
    <Button variant="tonal" onclick={openClear}>{t('settings.clearDataEllipsis')}</Button>
  </SettingRow>
  <SettingRow title={t('settings.keepHistory')} hint={t('settings.keepHistoryHint')}>
    <Select
      controlled
      aria-label={t('settings.keepHistory')}
      options={historyOptions}
      value={values.historyMonths}
      onchange={(value) => update({ historyMonths: value })}
    />
  </SettingRow>
  <SettingRow title={t('settings.clearOnExit')} hint={t('settings.clearOnExitHint')}>
    <Switch
      label={t('settings.clearOnExit')}
      checked={values.clearOnExit}
      onchange={(checked) => update({ clearOnExit: checked })}
    />
  </SettingRow>

  <dialog
    class="clear-dialog"
    aria-labelledby="clear-title"
    bind:this={clearDialog}
    onclose={() => (cleared = false)}
    onclick={(event) => {
      if (event.target === clearDialog) clearDialog?.close();
    }}
  >
    <h3 id="clear-title">{t('settings.clearBrowsingData')}</h3>
    <p class="hint">{t('settings.clearBrowsingDataHint')}</p>
    <div class="clear">
      <Select
        aria-label={t('settings.timeRange')}
        options={rangeOptions}
        bind:value={clearRange}
        onchange={() => (cleared = false)}
      />
      {#each clearOptions as option (option.key)}
        <label class="check">
          <input type="checkbox" bind:checked={clearKinds[option.key]} onchange={() => (cleared = false)} />
          {option.label}
        </label>
      {/each}
    </div>
    <div class="clear-actions">
      {#if cleared}<span class="hint" role="status">{t('settings.cleared')}</span>{/if}
      <Button variant="ghost" onclick={() => clearDialog?.close()}>{t('settings.close')}</Button>
      <Button variant="danger" disabled={!clearSelected || clearing} onclick={clearData}>
        {clearing ? t('settings.clearing') : t('settings.clearData')}
      </Button>
    </div>
  </dialog>
{:else}
  <h2>{t('settings.network')}</h2>
  <SettingRow
    title={t('settings.proxy')}
    hint={t('settings.proxyHint')}
    detail={proxyDetail}
    detailError={values.proxy.enabled && proxyStatus === 'unreachable'}
  >
    <Switch
      label={t('settings.proxy')}
      checked={values.proxy.enabled}
      disabled={!values.proxy.enabled && (!draftComplete || proxyInvalid)}
      onchange={(checked) => saveProxy({ enabled: checked })}
    />
  </SettingRow>
  <SettingRow
    title={t('settings.proxyAddress')}
    hint={t('settings.proxyAddressHint')}
    detail={proxyInvalid ? t('settings.proxyInvalid') : undefined}
    detailError
    labelFor="proxy-host"
  >
    <div class="proxy-server">
      <Select
        controlled
        aria-label={t('settings.proxyType')}
        options={proxySchemes}
        value={values.proxy.scheme}
        onchange={(scheme) => saveProxy({ scheme })}
      />
      <TextField
        id="proxy-host"
        class="proxy-host"
        spellcheck="false"
        autocomplete="off"
        placeholder="127.0.0.1"
        invalid={draftHost === null || (values.proxy.enabled && !hostDraft.trim())}
        bind:value={hostDraft}
        onfocus={() => (editingProxy = true)}
        onchange={() => saveProxy()}
        onblur={() => (editingProxy = proxyInvalid)}
      />
      <TextField
        class="proxy-port"
        inputmode="numeric"
        autocomplete="off"
        aria-label={t('settings.proxyPort')}
        placeholder="1080"
        invalid={(!!portDraft.trim() && draftPort === null) || (values.proxy.enabled && !portDraft.trim())}
        bind:value={portDraft}
        onfocus={() => (editingProxy = true)}
        onchange={() => saveProxy()}
        onblur={() => (editingProxy = proxyInvalid)}
      />
    </div>
  </SettingRow>
  <SettingRow title={t('settings.secureDns')} hint={t('settings.secureDnsHint')} labelFor="secure-dns">
    <Select
      controlled
      id="secure-dns"
      options={dnsOptions}
      value={values.secureDns}
      onchange={(value) => update({ secureDns: value })}
    />
  </SettingRow>
  {#if threatLists}
    <p class="hint sources" aria-live="polite">
      {#if threatLists.failed}<span class="error">{t('threats.updateFailed')}</span><br />{/if}
      {t('threats.sources')}
      <a href="https://cert.pl/lista-ostrzezen/" target="_blank" rel="noreferrer">CERT Polska</a> ·
      <a href="https://github.com/Neo23x0/signature-base" target="_blank" rel="noreferrer">
        Signature-Base · Florian Roth / Nextron Systems
      </a>
      (<a
        href="https://raw.githubusercontent.com/Neo23x0/signature-base/master/LICENSE"
        target="_blank"
        rel="noreferrer"
      >
        DRL 1.1
      </a>)
    </p>
  {/if}
{/if}

<style>
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .check input {
    margin: 0;
  }

  .clear {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  .clear-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 18px;
  }

  .clear-actions .hint {
    margin-right: auto;
  }

  .clear-dialog {
    width: min(380px, calc(100vw - 32px));
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface-menu, var(--surface));
    color: var(--text);
    box-shadow: 0 24px 60px -20px rgb(0 0 0 / 0.45);
  }

  .clear-dialog::backdrop {
    background: rgb(0 0 0 / 0.35);
  }

  .clear-dialog h3 {
    margin: 0 0 4px;
    font-size: 16px;
  }

  .clear-dialog > .hint {
    margin: 0 0 14px;
  }

  .sources {
    margin: 8px 0 12px;
  }

  .proxy-server {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }

  .proxy-server :global(.proxy-host) {
    width: 160px;
  }

  .proxy-server :global(.proxy-port) {
    width: 64px;
  }
</style>
