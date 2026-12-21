import type { ApiContext, Callback } from './context.js';

export function installUserScripts({ api, chromeApi, permissions, settle, lastArgument, define }: ApiContext): void {
  type ContentScript = { id: string } & Record<string, unknown>;
  const scripting = chromeApi.scripting as Record<string, (...args: unknown[]) => Promise<unknown>> | undefined;
  // shortcut: needs the scripting permission too, since user scripts ride on Electron's registered content scripts.
  if (!chromeApi.userScripts && permissions.includes('userScripts') && scripting) {
    const PREFIX = 'yalqen-us-';
    const ours = (id: string) => id.startsWith(PREFIX);
    const original = (name: string) => scripting[name]!.bind(scripting);
    const nativeGet = original('getRegisteredContentScripts');
    const nativeUnregister = original('unregisterContentScripts');
    const native = {
      get: (filter?: unknown) => nativeGet(...(filter ? [filter] : [])) as Promise<ContentScript[]>,
      register: original('registerContentScripts'),
      update: original('updateContentScripts'),
      unregister: (ids: string[]) => nativeUnregister({ ids }),
      execute: original('executeScript'),
    };
    const call = (method: string, args: unknown[] = []) => api.userScripts(method, args);
    // Electron may not keep registered content scripts across restarts, so the worker restores them from Yalqen's copy.
    const sync = async () => {
      const wanted = (await call('registrations')) as ContentScript[];
      const have = new Set((await native.get()).map(({ id }) => id).filter(ours));
      const stale = [...have].filter((id) => !wanted.some((script) => script.id === id));
      if (stale.length) await native.unregister(stale);
      const missing = wanted.filter((script) => !have.has(script.id));
      if (missing.length) await native.register(missing);
    };
    const isWorker =
      typeof (globalThis as { ServiceWorkerGlobalScope?: unknown }).ServiceWorkerGlobalScope === 'function';
    const ready = isWorker ? sync().catch((error: unknown) => console.error(error)) : Promise.resolve();
    const apply = async (method: 'register' | 'update', scripts: unknown) => {
      await ready;
      const { token, registrations } = (await call(method, [scripts])) as {
        token: string;
        registrations: unknown[];
      };
      try {
        await (method === 'register' ? native.register(registrations) : native.update(registrations));
      } catch (error) {
        await call('revert', [token]);
        throw error;
      }
      await call('settle', [token]);
    };
    const run = (task: () => Promise<unknown>, callback: Callback) => settle(ready.then(task), callback);
    define(chromeApi, 'userScripts', {
      ExecutionWorld: { MAIN: 'MAIN', USER_SCRIPT: 'USER_SCRIPT' },
      register: (scripts: unknown, callback: Callback) => settle(apply('register', scripts), callback),
      update: (scripts: unknown, callback: Callback) => settle(apply('update', scripts), callback),
      getScripts: (filter: unknown, callback: Callback) =>
        run(
          () => call('getScripts', [typeof filter === 'function' ? undefined : filter]),
          lastArgument([filter, callback]),
        ),
      unregister: (filter: unknown, callback: Callback) =>
        run(
          async () => {
            const removed = (await call('unregister', [typeof filter === 'function' ? undefined : filter])) as string[];
            const have = new Set((await native.get()).map(({ id }) => id));
            const present = removed.filter((id) => have.has(id));
            if (present.length) await native.unregister(present);
          },
          lastArgument([filter, callback]),
        ),
      configureWorld: (properties: unknown, callback: Callback) =>
        run(() => call('configureWorld', [properties]), callback),
      getWorldConfigurations: (callback: Callback) => run(() => call('getWorldConfigurations'), callback),
      resetWorldConfiguration: (worldId: unknown, callback: Callback) =>
        run(
          () => call('resetWorldConfiguration', [typeof worldId === 'string' ? worldId : undefined]),
          lastArgument([worldId, callback]),
        ),
      execute: (injection: unknown, callback: Callback) =>
        run(async () => {
          const { target, world, injectImmediately } = (injection ?? {}) as Record<string, unknown>;
          const files = await call('executeFiles', [injection]);
          return native.execute({
            target,
            files,
            world: world === 'MAIN' ? 'MAIN' : 'ISOLATED',
            ...(typeof injectImmediately === 'boolean' ? { injectImmediately } : {}),
          });
        }, callback),
    });
    // The extension's own scripting calls must not see or drop the content scripts behind its user scripts.
    define(scripting, 'getRegisteredContentScripts', (filter: unknown, callback: Callback) =>
      settle(
        native
          .get(typeof filter === 'function' ? undefined : filter)
          .then((list) => list.filter(({ id }) => !ours(id))),
        lastArgument([filter, callback]),
      ),
    );
    define(scripting, 'unregisterContentScripts', (filter: unknown, callback: Callback) =>
      settle(
        (async () => {
          const wanted = (typeof filter === 'object' && filter !== null ? filter : {}) as { ids?: unknown };
          const ids = Array.isArray(wanted.ids)
            ? (wanted.ids as string[]).filter((id) => !ours(id))
            : (await native.get()).map(({ id }) => id).filter((id) => !ours(id));
          if (ids.length) await native.unregister(ids);
        })(),
        lastArgument([filter, callback]),
      ),
    );
  }
}
