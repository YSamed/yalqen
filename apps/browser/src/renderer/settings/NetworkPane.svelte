<script lang="ts">
  import type { SettingsValues, ThreatListsView } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { proxyHost, proxyPort, type ProxyScheme, type ProxyStatus } from '../../shared/proxy';
  import Select from '../ui/Select.svelte';
  import Switch from '../ui/Switch.svelte';
  import TextField from '../ui/TextField.svelte';
  import SettingRow from './SettingRow.svelte';

  let {
    values,
    update,
    threatLists,
    proxyStatus,
    proxyExtension,
  }: {
    values: SettingsValues;
    update: (patch: Partial<SettingsValues>) => Promise<void>;
    threatLists: ThreatListsView | undefined;
    proxyStatus: ProxyStatus;
    proxyExtension: string | null;
  } = $props();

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
    if (proxyExtension) return t('settings.controlledByExtension', { name: proxyExtension });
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

  function switchProxy(enabled: boolean): void {
    if (enabled && !draftComplete) document.getElementById(draftHost ? 'proxy-port' : 'proxy-host')?.focus();
    else saveProxy({ enabled });
  }
</script>

<h2>{t('settings.network')}</h2>
<SettingRow
  group="proxy"
  title={t('settings.proxy')}
  hint={t('settings.proxyHint')}
  detail={proxyDetail}
  detailError={values.proxy.enabled && proxyStatus === 'unreachable'}
>
  <Switch label={t('settings.proxy')} checked={values.proxy.enabled} onchange={switchProxy} />
</SettingRow>
<SettingRow
  group="proxy"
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
      id="proxy-port"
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
    (<a href="https://raw.githubusercontent.com/Neo23x0/signature-base/master/LICENSE" target="_blank" rel="noreferrer">
      DRL 1.1
    </a>)
  </p>
{/if}

<style>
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
