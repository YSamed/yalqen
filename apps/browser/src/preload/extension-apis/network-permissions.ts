import type { ApiContext } from './context.js';
import { objectOf } from '../../shared/untyped.js';

export function installNetworkPermissions({
  api,
  chromeApi,
  runtime,
  permissions,
  relay,
  event,
  define,
  show,
}: ApiContext): void {
  const netRequestPermissions = ['declarativeNetRequest', 'declarativeNetRequestWithHostAccess'];
  if (netRequestPermissions.some((name) => permissions.includes(name))) {
    define(chromeApi, 'declarativeNetRequest', {
      ...Object.fromEntries(
        [
          'getAvailableStaticRuleCount',
          'getDisabledRuleIds',
          'getDynamicRules',
          'getEnabledRulesets',
          'getMatchedRules',
          'getSessionRules',
          'isRegexSupported',
          'setExtensionActionOptions',
          'updateDynamicRules',
          'updateEnabledRulesets',
          'updateSessionRules',
          'updateStaticRules',
        ].map((method) => [method, relay((args) => api.netRequest(method, args))]),
      ),
      DYNAMIC_RULESET_ID: '_dynamic',
      SESSION_RULESET_ID: '_session',
      GUARANTEED_MINIMUM_STATIC_RULES: 30000,
      MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
      MAX_NUMBER_OF_UNSAFE_DYNAMIC_RULES: 5000,
      MAX_NUMBER_OF_SESSION_RULES: 5000,
      MAX_NUMBER_OF_UNSAFE_SESSION_RULES: 5000,
      MAX_NUMBER_OF_REGEX_RULES: 1000,
      MAX_NUMBER_OF_STATIC_RULESETS: 100,
      MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: 50,
      MAX_GETMATCHEDRULES_CALLS_PER_INTERVAL: 20,
      GETMATCHEDRULES_QUOTA_INTERVAL: 10,
      RuleActionType: {
        BLOCK: 'block',
        REDIRECT: 'redirect',
        ALLOW: 'allow',
        UPGRADE_SCHEME: 'upgradeScheme',
        MODIFY_HEADERS: 'modifyHeaders',
        ALLOW_ALL_REQUESTS: 'allowAllRequests',
      },
      HeaderOperation: { APPEND: 'append', SET: 'set', REMOVE: 'remove' },
      ResourceType: Object.fromEntries(
        [
          'main_frame',
          'sub_frame',
          'stylesheet',
          'script',
          'image',
          'font',
          'object',
          'xmlhttprequest',
          'ping',
          'csp_report',
          'media',
          'websocket',
          'webtransport',
          'webbundle',
          'other',
        ].map((type) => [type.toUpperCase(), type]),
      ),
      onRuleMatchedDebug: event(),
    });
    if (runtime.dynamicId) api.netRequest('useDynamicId', [runtime.dynamicId]).catch(() => undefined);
  }

  // Electron refuses every request, since it has no window to ask in, and does not know the permissions of the APIs
  // that Yalqen adds, so the bridge answers for all of them.
  const native = chromeApi.permissions as Record<string, unknown> | undefined;
  if (native) {
    for (const method of ['contains', 'getAll', 'remove'])
      define(
        native,
        method,
        relay((args) => api.browserCall('permissions', method, args)),
      );
    define(
      native,
      'request',
      relay(async ([query]) => {
        const allowed = await api.requestPermissions(query);
        // The answer can come before the event that shows the new APIs in every page and worker of the extension.
        if (allowed) show(objectOf(query).permissions);
        return allowed;
      }),
    );
    define(native, 'onAdded', event('permissions.onAdded'));
    define(native, 'onRemoved', event('permissions.onRemoved'));
  }
}
