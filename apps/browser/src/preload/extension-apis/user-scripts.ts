import type { ApiContext } from './context.js';
import { objectOf } from '../../shared/untyped.js';

export function installUserScripts({ api, chromeApi, permissions, relay, define }: ApiContext): void {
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
    const run = (task: (args: unknown[]) => Promise<unknown>) => relay((args) => ready.then(() => task(args)));
    define(chromeApi, 'userScripts', {
      ExecutionWorld: { MAIN: 'MAIN', USER_SCRIPT: 'USER_SCRIPT' },
      register: relay(([scripts]) => apply('register', scripts)),
      update: relay(([scripts]) => apply('update', scripts)),
      getScripts: run(([filter]) => call('getScripts', [filter])),
      unregister: run(async ([filter]) => {
        const removed = (await call('unregister', [filter])) as string[];
        const have = new Set((await native.get()).map(({ id }) => id));
        const present = removed.filter((id) => have.has(id));
        if (present.length) await native.unregister(present);
      }),
      configureWorld: run(([properties]) => call('configureWorld', [properties])),
      getWorldConfigurations: run(() => call('getWorldConfigurations')),
      resetWorldConfiguration: run(([worldId]) =>
        call('resetWorldConfiguration', [typeof worldId === 'string' ? worldId : undefined]),
      ),
      execute: run(async ([injection]) => {
        const { target, world, injectImmediately } = objectOf(injection);
        const files = await call('executeFiles', [injection]);
        return native.execute({
          target,
          files,
          world: world === 'MAIN' ? 'MAIN' : 'ISOLATED',
          ...(typeof injectImmediately === 'boolean' ? { injectImmediately } : {}),
        });
      }),
    });
    // The extension's own scripting calls must not see or drop the content scripts behind its user scripts.
    const theirs = async (filter?: unknown) => (await native.get(filter)).filter(({ id }) => !ours(id));
    define(
      scripting,
      'getRegisteredContentScripts',
      relay(([filter]) => theirs(filter)),
    );
    define(
      scripting,
      'unregisterContentScripts',
      relay(async ([filter]) => {
        const wanted = objectOf(filter);
        const ids = Array.isArray(wanted.ids)
          ? (wanted.ids as string[]).filter((id) => !ours(id))
          : (await theirs()).map(({ id }) => id);
        if (ids.length) await native.unregister(ids);
      }),
    );
  }
}
