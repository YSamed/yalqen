import type { ApiContext } from './context.js';
import { listOf, objectOf } from '../../shared/untyped.js';

export function installNetworkPermissions({
  api,
  chromeApi,
  runtime,
  permissions,
  relay,
  event,
  define,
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

  const bridged = [
    'cookies',
    'identity',
    'history',
    'bookmarks',
    'downloads',
    'downloads.open',
    'sidePanel',
    ...netRequestPermissions,
    'declarativeNetRequestFeedback',
    'privacy',
    'proxy',
  ].filter((name) => permissions.includes(name));
  const native = chromeApi.permissions as
    | {
        contains(query: unknown): Promise<boolean>;
        getAll(): Promise<{ permissions?: string[]; origins?: string[] }>;
        request(query: unknown): Promise<boolean>;
      }
    | undefined;
  if (native) {
    // Electron does not know the bridged permissions, so it is asked only about the rest.
    const check = (method: 'contains' | 'request') => {
      const forward = native[method]?.bind(native);
      return relay(async ([query]) => {
        const { permissions: names, ...rest } = objectOf(query);
        const others = listOf(names).filter((name) => !bridged.includes(name as string));
        if (!forward || (others.length === 0 && !(rest as { origins?: unknown[] }).origins?.length)) return true;
        // Electron refuses every request, even for what the extension already has: it has no window to ask in.
        if (method === 'request' && (await native.contains(query))) return true;
        return forward({ ...rest, permissions: others });
      });
    };
    const getAll = native.getAll.bind(native);
    define(native, 'contains', check('contains'));
    define(native, 'request', check('request'));
    define(
      native,
      'getAll',
      relay(async () => {
        const all = await getAll();
        return { ...all, permissions: [...new Set([...(all.permissions ?? []), ...bridged])] };
      }),
    );
  }
}
