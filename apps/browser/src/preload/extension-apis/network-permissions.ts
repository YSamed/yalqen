import type { ApiContext, Callback } from './context.js';

export function installNetworkPermissions({
  api,
  chromeApi,
  runtime,
  permissions,
  settle,
  lastArgument,
  event,
  define,
}: ApiContext): void {
  const netRequestPermissions = ['declarativeNetRequest', 'declarativeNetRequestWithHostAccess'];
  if (netRequestPermissions.some((name) => permissions.includes(name))) {
    const netRequestCall =
      (method: string) =>
      (...args: unknown[]) =>
        settle(
          api.netRequest(
            method,
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        );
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
        ].map((method) => [method, netRequestCall(method)]),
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
  ].filter((name) => permissions.includes(name));
  const native = chromeApi.permissions as
    | {
        contains(query: unknown): Promise<boolean>;
        getAll(): Promise<{ permissions?: string[]; origins?: string[] }>;
        request(query: unknown): Promise<boolean>;
      }
    | undefined;
  if (native && bridged.length > 0) {
    const split = (query: unknown) => {
      const { permissions: names, ...rest } = (typeof query === 'object' && query !== null ? query : {}) as {
        permissions?: unknown;
      };
      const list = Array.isArray(names) ? names : [];
      return {
        granted: list.every((name) => !bridged.includes(name) || permissions.includes(name)),
        rest: { ...rest, permissions: list.filter((name) => !bridged.includes(name)) },
      };
    };
    const original = {
      contains: native.contains?.bind(native),
      request: native.request?.bind(native),
    };
    const check = (method: 'contains' | 'request') => (query: unknown, callback: Callback) => {
      const { granted, rest } = split(query);
      const nothingElse = rest.permissions.length === 0 && !(rest as { origins?: unknown[] }).origins?.length;
      const forward = original[method];
      const result = !granted
        ? Promise.resolve(false)
        : nothingElse || !forward
          ? Promise.resolve(true)
          : forward(rest);
      return settle(result, callback);
    };
    const getAll = native.getAll.bind(native);
    define(native, 'contains', check('contains'));
    define(native, 'request', check('request'));
    define(native, 'getAll', (callback: Callback) =>
      settle(
        getAll().then((all) => ({ ...all, permissions: [...new Set([...(all.permissions ?? []), ...bridged])] })),
        callback,
      ),
    );
  }
}
