import type { WebContents } from 'electron';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import { t } from '../../shared/i18n.js';
import type { ExtensionBridgeHost } from './extension-bridge.js';

const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

// Chrome matches a group title against a pattern where * stands for any text.
function titleMatches(pattern: string, title: string): boolean {
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(title);
}

interface GroupContext {
  watched: ReadonlySet<WebContents>;
  targetTab(id: unknown, caller?: WebContents): WebContents;
  currentWindow(caller?: WebContents): number | undefined;
  checkPermission(id: string): void;
  emit(name: ExtensionBridgeEvent, args: unknown[]): void;
}

export class ExtensionTabGroups {
  private nextGroupId = 1;
  private readonly groupIds = new Map<string, number>();
  private readonly groupColors = new Map<number, string>();
  private readonly knownGroups = new Map<number, Map<string, boolean>>();

  constructor(
    private readonly host: Pick<ExtensionBridgeHost, 'groupControl' | 'tabControl' | 'windowId' | 'windows' | 'isTab'>,
    private readonly context: GroupContext,
  ) {}

  windowRemoved(id: number): void {
    this.knownGroups.delete(id);
    for (const [key, groupId] of this.groupIds)
      if (key.startsWith(`${id}\u0000`)) {
        this.groupIds.delete(key);
        this.groupColors.delete(groupId);
      }
  }

  private groupKey(windowId: number, name: string): string {
    return `${windowId}\u0000${name}`;
  }

  groupId(windowId: number, name: string): number {
    const key = this.groupKey(windowId, name);
    let id = this.groupIds.get(key);
    if (id === undefined) {
      id = this.nextGroupId++;
      this.groupIds.set(key, id);
    }
    return id;
  }

  private groupById(id: unknown): { windowId: number; name: string; collapsed: boolean } {
    for (const [key, value] of this.groupIds) {
      if (value !== id) continue;
      const [windowId, name] = key.split('\u0000');
      const group = this.host
        .groupControl?.(Number(windowId))
        ?.list()
        .find((item) => item.name === name);
      if (group) return { windowId: Number(windowId), name: group.name, collapsed: group.collapsed };
    }
    throw new Error(`No group with id: ${String(id)}.`);
  }

  private chromeGroup(windowId: number, name: string, collapsed: boolean): Record<string, unknown> {
    const id = this.groupId(windowId, name);
    return { id, windowId, title: name, color: this.groupColors.get(id) ?? 'grey', collapsed, shared: false };
  }

  // Yalqen names its groups and has no group events, so a change is found by comparing the lists; a rename made
  // in Yalqen's own interface therefore reads as a removed group and a new one.
  changed(windowId: number): void {
    const groups = this.host.groupControl?.(windowId)?.list();
    if (!groups) return;
    const before = this.knownGroups.get(windowId);
    const after = new Map(groups.map(({ name, collapsed }) => [name, collapsed]));
    this.knownGroups.set(windowId, after);
    if (!before) return;
    for (const [name, collapsed] of after) {
      const group = this.chromeGroup(windowId, name, collapsed);
      if (!before.has(name)) this.context.emit('tabGroups.onCreated', [group]);
      else if (before.get(name) !== collapsed) this.context.emit('tabGroups.onUpdated', [group]);
    }
    for (const [name, collapsed] of before) {
      if (after.has(name)) continue;
      this.context.emit('tabGroups.onRemoved', [this.chromeGroup(windowId, name, collapsed)]);
      const key = this.groupKey(windowId, name);
      this.groupColors.delete(this.groupIds.get(key)!);
      this.groupIds.delete(key);
    }
  }

  call(extensionId: string, method: unknown, args: unknown[], caller?: WebContents): unknown {
    if (method === 'group' || method === 'ungroup') {
      const options = (method === 'group' ? (args[0] ?? {}) : { tabIds: args[0] }) as {
        tabIds?: unknown;
        groupId?: unknown;
        createProperties?: { windowId?: unknown };
      };
      const ids = Array.isArray(options.tabIds) ? options.tabIds : [options.tabIds];
      if (ids.length === 0) throw new Error('No tabs given.');
      const tabs = ids.map((id) => this.context.targetTab(id as number, caller));
      if (method === 'ungroup') {
        for (const contents of tabs) this.host.tabControl?.(contents)?.setGroup(null);
        return undefined;
      }
      const existing = options.groupId === undefined ? null : this.groupById(options.groupId);
      const windowId =
        existing?.windowId ??
        (typeof options.createProperties?.windowId === 'number'
          ? options.createProperties.windowId
          : this.host.windowId(tabs[0]!));
      if (tabs.some((contents) => this.host.windowId(contents) !== windowId))
        throw new Error('Moving tabs between windows into a group is not supported.');
      const groups = this.host.groupControl?.(windowId);
      if (!groups) throw new Error(`No window with id: ${windowId}.`);
      const name = existing?.name ?? groups.newName(t('window.newFolderName'));
      for (const contents of tabs)
        if (!this.host.tabControl?.(contents)?.setGroup(name)) throw new Error('Cannot add the tab to a group.');
      return this.groupId(windowId, name);
    }
    this.context.checkPermission(extensionId);
    if (method === 'groupGet') {
      const { windowId, name, collapsed } = this.groupById(args[0]);
      return this.chromeGroup(windowId, name, collapsed);
    }
    if (method === 'groupQuery') {
      const query = (args[0] ?? {}) as Record<string, unknown>;
      const current = this.context.currentWindow(caller);
      return this.host
        .windows()
        .flatMap(({ id: windowId }) =>
          (this.host.groupControl?.(windowId)?.list() ?? []).map(({ name, collapsed }) =>
            this.chromeGroup(windowId, name, collapsed),
          ),
        )
        .filter(
          (group) =>
            (typeof query.collapsed !== 'boolean' || group.collapsed === query.collapsed) &&
            (typeof query.title !== 'string' || titleMatches(query.title, String(group.title))) &&
            (typeof query.color !== 'string' || group.color === query.color) &&
            (typeof query.windowId !== 'number' ||
              group.windowId === (query.windowId === -2 ? current : query.windowId)),
        );
    }
    if (method === 'groupUpdate') {
      const group = this.groupById(args[0]);
      const changes = (args[1] ?? {}) as { title?: unknown; color?: unknown; collapsed?: unknown };
      const groups = this.host.groupControl?.(group.windowId);
      const id = this.groupId(group.windowId, group.name);
      let name = group.name;
      if (typeof changes.color === 'string') {
        if (!GROUP_COLORS.includes(changes.color)) throw new Error(`Invalid color: ${changes.color}.`);
        this.groupColors.set(id, changes.color);
      }
      if (typeof changes.title === 'string' && changes.title.trim() !== '' && changes.title !== name) {
        const next = changes.title;
        if (groups?.list().some((item) => item.name === next))
          throw new Error('A group with this title already exists.');
        // The rename reports a change at once, so the id and the known list move to the new title first.
        const moveTitle = (from: string, to: string) => {
          this.groupIds.delete(this.groupKey(group.windowId, from));
          this.groupIds.set(this.groupKey(group.windowId, to), id);
          const known = this.knownGroups.get(group.windowId);
          if (known?.has(from)) {
            known.set(to, known.get(from)!);
            known.delete(from);
          }
        };
        moveTitle(name, next);
        if (!groups?.rename(name, next)) {
          moveTitle(next, name);
          throw new Error('Cannot rename the group.');
        }
        name = next;
      }
      if (typeof changes.collapsed === 'boolean') groups?.setCollapsed(name, changes.collapsed);
      const updated = this.chromeGroup(
        group.windowId,
        name,
        groups?.list().find((item) => item.name === name)?.collapsed ?? false,
      );
      if (changes.color !== undefined || changes.title !== undefined)
        this.context.emit('tabGroups.onUpdated', [updated]);
      return updated;
    }
    if (method === 'groupMove') {
      const group = this.groupById(args[0]);
      const { index } = (args[1] ?? {}) as { index?: unknown };
      if (typeof index !== 'number') throw new Error('Move needs an index.');
      const members = [...this.context.watched].filter(
        (contents) =>
          !contents.isDestroyed() &&
          this.host.isTab(contents) &&
          this.host.windowId(contents) === group.windowId &&
          this.host.tabControl?.(contents)?.group === group.name,
      );
      members.forEach((contents, offset) =>
        this.host.tabControl?.(contents)?.move(index === -1 ? Number.MAX_SAFE_INTEGER : index + offset),
      );
      return this.chromeGroup(group.windowId, group.name, group.collapsed);
    }
    throw new Error(`Unsupported tabGroups method: ${String(method)}`);
  }
}
