import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app, type Session } from 'electron';
import {
  planScripts,
  registrationFor,
  USER_SCRIPT_PREFIX,
  UserScriptFiles,
  UserScriptStore,
  EXECUTE_DIRECTORY,
  type UserScriptState,
  type WorldProperties,
} from './user-scripts.js';
import { listOf, stringsOf } from '../../shared/untyped.js';

export class UserScriptApi {
  private readonly userScriptStore = new UserScriptStore(join(app.getPath('userData'), 'extension-user-scripts'));
  private readonly userScriptQueues = new Map<string, Promise<unknown>>();
  private readonly userScriptUndo = new Map<
    string,
    { added: string[]; previous: UserScriptState['scripts']; files: UserScriptState['files'] }
  >();

  constructor(private readonly session: Session) {}

  restore(extension: Electron.Extension): void {
    void this.userScriptsQueued(extension.id, () => this.restoreUserScriptFiles(extension)).catch(() => {});
  }

  forget(extensionId: string): void {
    void this.userScriptsQueued(extensionId, () => this.userScriptStore.forget(extensionId)).catch(() => {});
  }

  // One extension's calls run in order, so two registrations never save over each other.
  private userScriptsQueued<T>(extensionId: string, task: () => Promise<T>): Promise<T> {
    const next = (this.userScriptQueues.get(extensionId) ?? Promise.resolve()).then(task, task);
    this.userScriptQueues.set(
      extensionId,
      next.catch(() => {}),
    );
    return next;
  }

  private async restoreUserScriptFiles(extension: Electron.Extension): Promise<UserScriptState> {
    const version = String((extension.manifest as { version?: unknown }).version ?? '');
    const state = await this.userScriptStore.load(extension.id, version);
    if (state.scripts.length === 0) return state;
    const files = new UserScriptFiles(extension.path);
    const written = Object.fromEntries(
      await Promise.all(state.scripts.map(async (script) => [script.id, await files.files(script)] as const)),
    );
    const next = { ...state, files: written };
    await this.userScriptStore.save(extension.id, next);
    return next;
  }

  call(extensionId: string, method: unknown, raw: unknown): Promise<unknown> {
    const extension = this.session.extensions.getExtension(extensionId);
    if (!extension) throw new Error('Unknown extension');
    const manifest = extension.manifest as { permissions?: unknown; version?: unknown };
    if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes('userScripts'))
      throw new Error('The "userScripts" permission is required');
    const args = listOf(raw);
    const run = async () => {
      const state = await this.userScriptStore.load(extensionId, String(manifest.version ?? ''));
      const files = new UserScriptFiles(extension.path);
      const save = async (next: UserScriptState) => {
        await this.userScriptStore.save(extensionId, next);
        await files.keepOnly(Object.values(next.files).flat());
      };
      const ids = (filter: unknown) => {
        const list = (filter as { ids?: unknown } | undefined)?.ids;
        return Array.isArray(list) ? new Set(stringsOf(list)) : null;
      };
      switch (method) {
        case 'register':
        case 'update': {
          const planned = planScripts(state, args[0], method);
          const written = Object.fromEntries(
            await Promise.all(planned.map(async (script) => [script.id, await files.files(script)] as const)),
          );
          const next = {
            ...state,
            scripts:
              method === 'register'
                ? [...state.scripts, ...planned]
                : state.scripts.map((script) => planned.find(({ id }) => id === script.id) ?? script),
            files: { ...state.files, ...written },
          };
          const token = randomUUID();
          this.userScriptUndo.set(token, {
            added: method === 'register' ? planned.map(({ id }) => id) : [],
            previous: state.scripts.filter((script) => planned.some(({ id }) => id === script.id)),
            files: Object.fromEntries(planned.map(({ id }) => [id, state.files[id] ?? []])),
          });
          await this.userScriptStore.save(extensionId, next);
          return { token, registrations: planned.map((script) => registrationFor(script, written[script.id]!)) };
        }
        case 'revert': {
          const undo = typeof args[0] === 'string' ? this.userScriptUndo.get(args[0]) : undefined;
          if (!undo) return undefined;
          this.userScriptUndo.delete(args[0] as string);
          const added = new Set(undo.added);
          await save({
            ...state,
            scripts: state.scripts
              .filter((script) => !added.has(script.id))
              .map((script) => undo.previous.find(({ id }) => id === script.id) ?? script),
            files: {
              ...Object.fromEntries(Object.entries(state.files).filter(([id]) => !added.has(id))),
              ...Object.fromEntries(Object.entries(undo.files).filter(([id]) => !added.has(id))),
            },
          });
          return undefined;
        }
        case 'settle':
          if (typeof args[0] === 'string') this.userScriptUndo.delete(args[0]);
          await files.keepOnly(Object.values(state.files).flat());
          return undefined;
        case 'getScripts': {
          const wanted = ids(args[0]);
          return state.scripts.filter((script) => !wanted || wanted.has(script.id));
        }
        case 'unregister': {
          const wanted = ids(args[0]);
          const removed = state.scripts.filter((script) => !wanted || wanted.has(script.id)).map(({ id }) => id);
          const gone = new Set(removed);
          await save({
            ...state,
            scripts: state.scripts.filter((script) => !gone.has(script.id)),
            files: Object.fromEntries(Object.entries(state.files).filter(([id]) => !gone.has(id))),
          });
          return removed.map((id) => USER_SCRIPT_PREFIX + id);
        }
        case 'registrations': {
          const restored = await this.restoreUserScriptFiles(extension);
          return restored.scripts.map((script) => registrationFor(script, restored.files[script.id] ?? []));
        }
        case 'configureWorld': {
          const { worldId, csp, messaging } = (args[0] ?? {}) as Record<string, unknown>;
          if (worldId !== undefined && (typeof worldId !== 'string' || worldId.startsWith('_')))
            throw new Error('Invalid worldId.');
          const world: WorldProperties = {
            ...(typeof worldId === 'string' ? { worldId } : {}),
            ...(typeof csp === 'string' ? { csp } : {}),
            ...(typeof messaging === 'boolean' ? { messaging } : {}),
          };
          await this.userScriptStore.save(extensionId, {
            ...state,
            worlds: [...state.worlds.filter((item) => item.worldId !== world.worldId), world],
          });
          return undefined;
        }
        case 'getWorldConfigurations':
          return state.worlds;
        case 'resetWorldConfiguration': {
          const worldId = typeof args[0] === 'string' ? args[0] : undefined;
          await this.userScriptStore.save(extensionId, {
            ...state,
            worlds: state.worlds.filter((item) => item.worldId !== worldId),
          });
          return undefined;
        }
        case 'executeFiles': {
          const injection = (args[0] ?? {}) as { js?: unknown; world?: unknown };
          const [script] = planScripts(
            { ...state, scripts: [] },
            [{ id: 'execute', matches: ['<all_urls>'], js: injection.js, world: injection.world }],
            'register',
          );
          return files.files(script!, EXECUTE_DIRECTORY);
        }
        default:
          throw new Error(`Unsupported userScripts method: ${String(method)}`);
      }
    };
    return this.userScriptsQueued(extensionId, run);
  }
}
