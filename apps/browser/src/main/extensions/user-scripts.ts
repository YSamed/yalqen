import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';

export const USER_SCRIPT_PREFIX = 'yalqen-us-';
export const USER_SCRIPT_DIRECTORY = 'yalqen-user-scripts';
// shortcut: files for userScripts.execute are never cleaned up (one per distinct code); prune them if that ever grows.
export const EXECUTE_DIRECTORY = 'yalqen-user-scripts-execute';
const MAX_SCRIPTS = 2000;
const MAX_CODE = 16 * 1024 * 1024;
const RUN_AT = new Set(['document_start', 'document_end', 'document_idle']);
const WORLDS = new Set(['MAIN', 'USER_SCRIPT']);

export interface ScriptSource {
  code?: string;
  file?: string;
}

export interface UserScript {
  id: string;
  matches?: string[];
  excludeMatches?: string[];
  includeGlobs?: string[];
  excludeGlobs?: string[];
  js?: ScriptSource[];
  allFrames?: boolean;
  runAt?: string;
  world?: string;
  worldId?: string;
}

export interface WorldProperties {
  worldId?: string;
  csp?: string;
  messaging?: boolean;
}

export interface UserScriptState {
  version: string;
  scripts: UserScript[];
  worlds: WorldProperties[];
  files: Record<string, string[]>;
}

export interface ContentScriptRegistration {
  id: string;
  js: string[];
  matches: string[];
  excludeMatches?: string[];
  allFrames: boolean;
  runAt: string;
  world: 'MAIN' | 'ISOLATED';
  persistAcrossSessions: boolean;
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function strings(value: unknown, field: string, id: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
    throw new Error(`Script with ID '${id}' has an invalid '${field}' value.`);
  return value as string[];
}

function source(value: unknown, id: string): ScriptSource {
  const { code, file } = record(value);
  if ((typeof code === 'string') === (typeof file === 'string'))
    throw new Error(`Script with ID '${id}' must specify exactly one of 'code' or 'file' for each js source.`);
  if (typeof code === 'string') return { code };
  const path = normalize(file as string);
  if (path.startsWith('..') || isAbsolute(path)) throw new Error(`Script with ID '${id}' has an invalid file.`);
  return { file: file as string };
}

export function parseUserScript(raw: unknown, partial: boolean): UserScript {
  const value = record(raw);
  const { id } = value;
  if (typeof id !== 'string' || id === '') throw new Error('A user script needs a non-empty id.');
  if (id.startsWith('_')) throw new Error(`Script with ID '${id}' must not start with '_'.`);
  const script: UserScript = { id };
  const matches = strings(value.matches, 'matches', id);
  if (matches) script.matches = matches;
  for (const field of ['excludeMatches', 'includeGlobs', 'excludeGlobs'] as const) {
    const list = strings(value[field], field, id);
    if (list) script[field] = list;
  }
  if (value.js !== undefined) {
    if (!Array.isArray(value.js) || value.js.length === 0)
      throw new Error(`Script with ID '${id}' must specify at least one js source.`);
    script.js = value.js.map((item) => source(item, id));
  }
  if (value.allFrames !== undefined) script.allFrames = value.allFrames === true;
  if (value.runAt !== undefined) {
    if (typeof value.runAt !== 'string' || !RUN_AT.has(value.runAt))
      throw new Error(`Script with ID '${id}' has an invalid runAt.`);
    script.runAt = value.runAt;
  }
  if (value.world !== undefined) {
    if (typeof value.world !== 'string' || !WORLDS.has(value.world))
      throw new Error(`Script with ID '${id}' has an invalid world.`);
    script.world = value.world;
  }
  if (value.worldId !== undefined) {
    if (typeof value.worldId !== 'string' || value.worldId.startsWith('_'))
      throw new Error(`Script with ID '${id}' has an invalid worldId.`);
    script.worldId = value.worldId;
  }
  if (!partial) {
    if (!script.matches?.length) throw new Error(`Script with ID '${id}' must specify 'matches'.`);
    if (!script.js) throw new Error(`Script with ID '${id}' must specify at least one js source.`);
  }
  if (script.worldId !== undefined && script.world === 'MAIN')
    throw new Error(`Script with ID '${id}' can only use worldId in the USER_SCRIPT world.`);
  return script;
}

export function planScripts(state: UserScriptState, raw: unknown, mode: 'register' | 'update'): UserScript[] {
  if (!Array.isArray(raw)) throw new Error('Expected an array of user scripts.');
  const incoming = raw.map((item) => parseUserScript(item, mode === 'update'));
  const ids = new Set<string>();
  for (const { id } of incoming) {
    if (ids.has(id)) throw new Error(`Duplicate script ID '${id}'.`);
    ids.add(id);
  }
  const existing = new Map(state.scripts.map((script) => [script.id, script]));
  if (mode === 'register') {
    for (const { id } of incoming) if (existing.has(id)) throw new Error(`Duplicate script ID '${id}'.`);
    if (existing.size + incoming.length > MAX_SCRIPTS) throw new Error('Too many user scripts.');
    return incoming;
  }
  return incoming.map((patch) => {
    const current = existing.get(patch.id);
    if (!current) throw new Error(`Script with ID '${patch.id}' does not exist.`);
    return parseUserScript({ ...current, ...patch }, false);
  });
}

export function globPattern(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

// Content scripts have no globs, so a script with globs checks its own url before it runs.
export function globGuard(script: UserScript): string | null {
  if (!script.includeGlobs?.length && !script.excludeGlobs?.length) return null;
  const include = (script.includeGlobs ?? []).map((glob) => globPattern(glob).source);
  const exclude = (script.excludeGlobs ?? []).map((glob) => globPattern(glob).source);
  return `(function (url) {
  var test = function (source) { return new RegExp(source).test(url); };
  var include = ${JSON.stringify(include)};
  var exclude = ${JSON.stringify(exclude)};
  return (include.length === 0 || include.some(test)) && !exclude.some(test);
})(location.href)`;
}

export function registrationFor(script: UserScript, files: string[]): ContentScriptRegistration {
  return {
    id: USER_SCRIPT_PREFIX + script.id,
    js: files,
    matches: script.matches ?? [],
    ...(script.excludeMatches?.length ? { excludeMatches: script.excludeMatches } : {}),
    allFrames: script.allFrames ?? false,
    runAt: script.runAt ?? 'document_idle',
    // shortcut: USER_SCRIPT runs in the extension's ISOLATED content-script world, not a sandboxed one: such a script
    // gets content-script APIs and the extension's runtime messaging, and configureWorld's csp and messaging are ignored.
    // Upgrade when Electron exposes a real user-script world.
    world: script.world === 'MAIN' ? 'MAIN' : 'ISOLATED',
    persistAcrossSessions: true,
  };
}

export class UserScriptFiles {
  constructor(private readonly extensionPath: string) {}

  private get directory(): string {
    return join(this.extensionPath, USER_SCRIPT_DIRECTORY);
  }

  async write(code: string, folder = USER_SCRIPT_DIRECTORY): Promise<string> {
    if (code.length > MAX_CODE) throw new Error('A user script is too large.');
    const name = `${createHash('sha256').update(code).digest('hex').slice(0, 32)}.js`;
    const target = join(this.extensionPath, folder, name);
    const exists = await access(target).then(
      () => true,
      () => false,
    );
    if (!exists) {
      await mkdir(join(this.extensionPath, folder), { recursive: true });
      await writeFile(target, code);
    }
    return `${folder}/${name}`;
  }

  async read(file: string): Promise<string> {
    return readFile(join(this.extensionPath, normalize(file)), 'utf8');
  }

  async files(script: UserScript, folder = USER_SCRIPT_DIRECTORY): Promise<string[]> {
    const guard = globGuard(script);
    const sources = script.js ?? [];
    if (!guard)
      return Promise.all(sources.map((item) => (item.code !== undefined ? this.write(item.code, folder) : item.file!)));
    const parts = await Promise.all(sources.map((item) => item.code ?? this.read(item.file!)));
    return [await this.write(`if (${guard}) {\n${parts.join('\n;\n')}\n}\n`, folder)];
  }

  async keepOnly(used: Iterable<string>): Promise<void> {
    const keep = new Set([...used].map((file) => file.slice(USER_SCRIPT_DIRECTORY.length + 1)));
    const names = await readdir(this.directory).catch(() => [] as string[]);
    await Promise.all(
      names.filter((name) => !keep.has(name)).map((name) => rm(join(this.directory, name), { force: true })),
    );
  }
}

export class UserScriptStore {
  constructor(private readonly directory: string) {}

  private file(extensionId: string): string {
    return join(this.directory, `${extensionId}.json`);
  }

  // Chrome drops user scripts when an extension updates, so a state saved for another version is empty.
  async load(extensionId: string, version: string): Promise<UserScriptState> {
    const raw = await readFile(this.file(extensionId), 'utf8').catch(() => null);
    const empty = { version, scripts: [], worlds: [], files: {} };
    if (raw === null) return empty;
    try {
      const state = JSON.parse(raw) as UserScriptState;
      return state.version === version && Array.isArray(state.scripts) && Array.isArray(state.worlds)
        ? { ...state, files: state.files ?? {} }
        : empty;
    } catch {
      return empty;
    }
  }

  async forget(extensionId: string): Promise<void> {
    await rm(this.file(extensionId), { force: true });
  }

  async save(extensionId: string, state: UserScriptState): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.file(extensionId), JSON.stringify(state));
  }
}
