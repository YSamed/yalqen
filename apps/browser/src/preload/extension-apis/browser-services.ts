import type { ApiContext, Listener } from './context.js';
import { objectOf } from '../../shared/untyped.js';

export function installBrowserServices({
  api,
  chromeApi,
  permissions,
  relay,
  emitter,
  event,
  define,
}: ApiContext): void {
  const browserCall = (namespace: string, method: string) => relay((args) => api.browserCall(namespace, method, args));
  const methods = (namespace: string, names: string[]) =>
    Object.fromEntries(names.map((name) => [name, browserCall(namespace, name)]));
  if (permissions.includes('sessions'))
    define(chromeApi, 'sessions', {
      MAX_SESSION_RESULTS: 25,
      ...methods('sessions', ['getRecentlyClosed', 'getDevices', 'restore']),
      onChanged: event('sessions.onChanged'),
    });
  if (!chromeApi.privacy && permissions.includes('privacy')) {
    const changes = new Map<unknown, Listener>();
    api.subscribe('privacy.onChange', (service, details) => changes.get(service)?.(details));
    const bridgedSetting = (service: string) => {
      const { event: onChange, fire } = emitter();
      changes.set(service, fire);
      return {
        get: relay(() => api.browserCall('privacy', 'get', [service])),
        set: relay(([details]) => api.browserCall('privacy', 'set', [service, details])),
        clear: relay(() => api.browserCall('privacy', 'clear', [service])),
        onChange,
      };
    };
    const refuse = relay(async () => {
      throw new Error("Can't modify regular settings from an extension.");
    });
    const fixedSetting = (value: unknown) => ({
      get: relay(async () => ({ value, levelOfControl: 'not_controllable' })),
      set: refuse,
      clear: refuse,
      onChange: event(),
    });
    define(chromeApi, 'privacy', {
      services: {
        passwordSavingEnabled: bridgedSetting('passwordSavingEnabled'),
        autofillAddressEnabled: bridgedSetting('autofillAddressEnabled'),
        autofillCreditCardEnabled: bridgedSetting('autofillCreditCardEnabled'),
        autofillEnabled: fixedSetting(true),
        alternateErrorPagesEnabled: fixedSetting(false),
        safeBrowsingEnabled: fixedSetting(true),
        safeBrowsingExtendedReportingEnabled: fixedSetting(false),
        searchSuggestEnabled: fixedSetting(true),
        spellingServiceEnabled: fixedSetting(false),
        translationServiceEnabled: fixedSetting(true),
      },
      network: {
        networkPredictionEnabled: fixedSetting(true),
        webRTCIPHandlingPolicy: {
          // The proxy in use changes it, so ask instead of reporting a fixed value.
          get: relay(() => api.browserCall('privacy', 'get', ['webRTCIPHandlingPolicy'])),
          set: relay(([details]) => api.browserCall('privacy', 'set', ['webRTCIPHandlingPolicy', details])),
          clear: relay(() => api.browserCall('privacy', 'clear', ['webRTCIPHandlingPolicy'])),
          onChange: event(),
        },
      },
      websites: {
        thirdPartyCookiesAllowed: fixedSetting(true),
        hyperlinkAuditingEnabled: fixedSetting(true),
        referrersEnabled: fixedSetting(true),
        doNotTrackEnabled: fixedSetting(false),
        protectedContentEnabled: fixedSetting(true),
        topicsEnabled: fixedSetting(false),
        fledgeEnabled: fixedSetting(false),
        adMeasurementEnabled: fixedSetting(false),
      },
      IPHandlingPolicy: {
        DEFAULT: 'default',
        DEFAULT_PUBLIC_AND_PRIVATE_INTERFACES: 'default_public_and_private_interfaces',
        DEFAULT_PUBLIC_INTERFACE_ONLY: 'default_public_interface_only',
        DISABLE_NON_PROXIED_UDP: 'disable_non_proxied_udp',
      },
    });
  }
  if (permissions.includes('topSites')) define(chromeApi, 'topSites', methods('topSites', ['get']));
  if (permissions.includes('search')) define(chromeApi, 'search', methods('search', ['query']));
  if (permissions.includes('readingList'))
    define(chromeApi, 'readingList', {
      ...methods('readingList', ['addEntry', 'removeEntry', 'updateEntry', 'query']),
      onEntryAdded: event('readingList.onEntryAdded'),
      onEntryRemoved: event('readingList.onEntryRemoved'),
      onEntryUpdated: event('readingList.onEntryUpdated'),
    });
  if (permissions.includes('browsingData'))
    define(
      chromeApi,
      'browsingData',
      methods('browsingData', [
        'settings',
        'remove',
        ...[
          'Appcache',
          'Cache',
          'CacheStorage',
          'Cookies',
          'Downloads',
          'FileSystems',
          'FormData',
          'History',
          'IndexedDB',
          'LocalStorage',
          'Passwords',
          'PluginData',
          'ServiceWorkers',
          'WebSQL',
        ].map((type) => `remove${type}`),
      ]),
    );
  if (permissions.includes('pageCapture'))
    define(chromeApi, 'pageCapture', {
      saveAsMHTML: relay(async (args) => {
        const bytes = await api.browserCall('pageCapture', 'saveAsMHTML', args);
        return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'multipart/related' });
      }),
    });
  if (permissions.includes('tabCapture'))
    define(chromeApi, 'tabCapture', {
      getMediaStreamId: browserCall('tabCapture', 'getMediaStreamId'),
      getCapturedTabs: relay(async () => []),
      onStatusChanged: event(),
    });
  if (permissions.includes('tts')) {
    const utterances = new Map<string, Listener>();
    api.subscribe('tts.onUtteranceEvent', (id, utteranceEvent) => {
      const listener = utterances.get(id as string);
      if (['end', 'interrupted', 'cancelled', 'error'].includes((utteranceEvent as { type: string }).type))
        utterances.delete(id as string);
      try {
        listener?.(utteranceEvent);
      } catch (error) {
        console.error(error);
      }
    });
    define(chromeApi, 'tts', {
      ...methods('tts', ['getVoices', 'isSpeaking', 'stop', 'pause', 'resume']),
      speak: relay(([utterance, options]) => {
        const { onEvent, ...rest } = objectOf(options);
        const id = crypto.randomUUID();
        if (typeof onEvent === 'function') utterances.set(id, onEvent as Listener);
        return api.browserCall('tts', 'speak', [id, utterance, rest]);
      }),
      onVoicesChanged: event(),
      EventType: Object.fromEntries(
        ['start', 'end', 'word', 'sentence', 'marker', 'interrupted', 'cancelled', 'error', 'pause', 'resume'].map(
          (type) => [type.toUpperCase(), type],
        ),
      ),
    });
  }
}
