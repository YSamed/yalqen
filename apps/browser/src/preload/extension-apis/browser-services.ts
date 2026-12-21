import type { ApiContext, Callback, Listener } from './context.js';

export function installBrowserServices({
  api,
  chromeApi,
  permissions,
  settle,
  lastArgument,
  event,
  define,
}: ApiContext): void {
  const browserCall =
    (namespace: string, method: string) =>
    (...args: unknown[]) =>
      settle(
        api.browserCall(
          namespace,
          method,
          args.filter((arg) => typeof arg !== 'function'),
        ),
        lastArgument(args),
      );
  const methods = (namespace: string, names: string[]) =>
    Object.fromEntries(names.map((name) => [name, browserCall(namespace, name)]));
  if (permissions.includes('sessions'))
    define(chromeApi, 'sessions', {
      MAX_SESSION_RESULTS: 25,
      ...methods('sessions', ['getRecentlyClosed', 'getDevices', 'restore']),
      onChanged: event('sessions.onChanged'),
    });
  if (!chromeApi.privacy && permissions.includes('privacy')) {
    const settingListeners = new Map<string, Set<Listener>>();
    api.subscribe('privacy.onChange', (service, details) => {
      for (const listener of [...(settingListeners.get(service as string) ?? [])]) {
        try {
          listener(details);
        } catch (error) {
          console.error(error);
        }
      }
    });
    const bridgedSetting = (service: string) => {
      const listeners = new Set<Listener>();
      settingListeners.set(service, listeners);
      return {
        get: (_details: unknown, callback: Callback) => settle(api.browserCall('privacy', 'get', [service]), callback),
        set: (details: unknown, callback: Callback) =>
          settle(api.browserCall('privacy', 'set', [service, details]), callback),
        clear: (_details: unknown, callback: Callback) =>
          settle(api.browserCall('privacy', 'clear', [service]), callback),
        onChange: {
          addListener: (listener: Listener) => void listeners.add(listener),
          removeListener: (listener: Listener) => void listeners.delete(listener),
          hasListener: (listener: Listener) => listeners.has(listener),
          hasListeners: () => listeners.size > 0,
        },
      };
    };
    const fixedSetting = (value: unknown) => ({
      get: (_details: unknown, callback: Callback) =>
        settle(Promise.resolve({ value, levelOfControl: 'not_controllable' }), callback),
      set: (_details: unknown, callback: Callback) =>
        settle(Promise.reject(new Error("Can't modify regular settings from an extension.")), callback),
      clear: (_details: unknown, callback: Callback) =>
        settle(Promise.reject(new Error("Can't modify regular settings from an extension.")), callback),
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
          ...fixedSetting('default'),
          // The proxy setting changes it, so ask instead of reporting a fixed value.
          get: (_details: unknown, callback: Callback) =>
            settle(api.browserCall('privacy', 'get', ['webRTCIPHandlingPolicy']), callback),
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
      saveAsMHTML: (details: unknown, callback: Callback) =>
        settle(
          api
            .browserCall('pageCapture', 'saveAsMHTML', [details])
            .then((bytes) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'multipart/related' })),
          callback,
        ),
    });
  if (permissions.includes('tabCapture'))
    define(chromeApi, 'tabCapture', {
      getMediaStreamId: browserCall('tabCapture', 'getMediaStreamId'),
      getCapturedTabs: (callback: Callback) => settle(Promise.resolve([]), callback),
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
      speak: (utterance: unknown, options: unknown, callback: Callback) => {
        if (typeof options === 'function') [options, callback] = [{}, options as Callback];
        const { onEvent, ...rest } = (typeof options === 'object' && options !== null ? options : {}) as {
          onEvent?: unknown;
        };
        const id = crypto.randomUUID();
        if (typeof onEvent === 'function') utterances.set(id, onEvent as Listener);
        return settle(api.browserCall('tts', 'speak', [id, utterance, rest]), callback);
      },
      onVoicesChanged: event(),
      EventType: Object.fromEntries(
        ['start', 'end', 'word', 'sentence', 'marker', 'interrupted', 'cancelled', 'error', 'pause', 'resume'].map(
          (type) => [type.toUpperCase(), type],
        ),
      ),
    });
  }
}
