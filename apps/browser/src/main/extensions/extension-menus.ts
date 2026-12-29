import type { ContextMenuParams, Extension, MenuItemConstructorOptions } from 'electron';
import { JsonFile, LAZY_SAVE_DELAY_MS } from '../storage/json-file.js';
import { snippet } from '../window/context-menu.js';
import { hostPermitted } from './extension-cookies.js';
import { readJson } from './extension-manifest.js';
import { listOf, objectOf, stringsOf } from '../../shared/untyped.js';

type MenuId = string | number;

interface MenuItem {
  id: MenuId;
  parentId?: MenuId;
  type: 'normal' | 'checkbox' | 'radio' | 'separator';
  title: string;
  contexts: string[];
  checked: boolean;
  enabled: boolean;
  visible: boolean;
  documentUrlPatterns?: string[];
  targetUrlPatterns?: string[];
}

interface ExtensionMenu {
  /** The version of the extension that made the items. Null when they last only as long as the extension runs. */
  version: string | null;
  items: MenuItem[];
}

export type MenuContext = Pick<
  ContextMenuParams,
  'linkURL' | 'srcURL' | 'mediaType' | 'selectionText' | 'isEditable' | 'pageURL' | 'frameURL'
>;

export type MenuClickInfo = Record<string, unknown>;

const TYPES = new Set(['normal', 'checkbox', 'radio', 'separator']);
const MAX_ITEMS = 1000;
const MAX_BUTTON_ITEMS = 6;
const BUTTON_CONTEXTS = new Set(['all', 'action', 'browser_action', 'page_action']);
const NO_PAGE: MenuContext = {
  linkURL: '',
  srcURL: '',
  mediaType: 'none',
  selectionText: '',
  isEditable: false,
  pageURL: '',
  frameURL: '',
};

const strings = (value: unknown) => (Array.isArray(value) ? stringsOf(value) : undefined);

const isId = (value: unknown): value is MenuId => typeof value === 'string' || typeof value === 'number';

function applyProperties(item: MenuItem, properties: Record<string, unknown>): void {
  const { type, title, contexts, checked, enabled, visible, parentId, documentUrlPatterns, targetUrlPatterns } =
    properties;
  if (typeof type === 'string' && TYPES.has(type)) item.type = type as MenuItem['type'];
  if (typeof title === 'string') item.title = title;
  item.contexts = strings(contexts) ?? item.contexts;
  if (typeof checked === 'boolean') item.checked = checked;
  if (typeof enabled === 'boolean') item.enabled = enabled;
  if (typeof visible === 'boolean') item.visible = visible;
  if (isId(parentId)) item.parentId = parentId;
  if (documentUrlPatterns !== undefined) item.documentUrlPatterns = strings(documentUrlPatterns);
  if (targetUrlPatterns !== undefined) item.targetUrlPatterns = strings(targetUrlPatterns);
}

function findItem(list: readonly MenuItem[], id: unknown): MenuItem {
  const item = list.find((entry) => entry.id === id);
  if (!item) throw new Error(`Cannot find menu item with id ${String(id)}`);
  return item;
}

/** An item with everything below it. Works in one pass, since a parent always stands before its children. */
function branchOf(list: readonly MenuItem[], root: MenuItem): MenuItem[] {
  const ids = new Set<MenuId>([root.id]);
  return list.filter(({ id, parentId }) => {
    if (parentId !== undefined && ids.has(parentId)) ids.add(id);
    return ids.has(id);
  });
}

function createItem(list: MenuItem[], options: Record<string, unknown>): void {
  if (!isId(options.id)) throw new Error('Menu item id is required');
  if (list.some((entry) => entry.id === options.id))
    throw new Error(`Cannot create item with duplicate id ${options.id}`);
  if (list.length >= MAX_ITEMS) throw new Error(`An extension can create a maximum of ${MAX_ITEMS} menu items.`);
  if (options.parentId !== undefined) findItem(list, options.parentId);
  const item: MenuItem = {
    id: options.id,
    type: 'normal',
    title: '',
    contexts: ['page'],
    checked: false,
    enabled: true,
    visible: true,
  };
  applyProperties(item, options);
  list.push(item);
  settleRadios(list, item);
}

/** Keeps one item checked in every run of radio items beside this one, as Chrome does: this one, if it is checked. */
function settleRadios(list: readonly MenuItem[], chosen: MenuItem): void {
  let run: MenuItem[] = [];
  const settle = () => {
    const checked = run.includes(chosen) && chosen.checked ? chosen : (run.findLast((item) => item.checked) ?? run[0]);
    for (const item of run) item.checked = item === checked;
    run = [];
  };
  for (const item of list) {
    if (item.parentId !== chosen.parentId) continue;
    if (item.type === 'radio') run.push(item);
    else settle();
  }
  settle();
}

/** What extensions add with chrome.contextMenus. Most do it once, when they are installed, so it is saved. */
export class ExtensionMenus {
  private readonly menus = new Map<string, ExtensionMenu>();
  private readonly json: JsonFile | null;

  constructor(file?: string) {
    this.json = file ? new JsonFile(file, 'extension-menus') : null;
    for (const [extensionId, saved] of Object.entries(objectOf(file && readJson(file)))) {
      const { version, items: savedItems } = objectOf(saved);
      if (typeof version !== 'string') continue;
      const items: MenuItem[] = [];
      for (const item of listOf(savedItems)) {
        try {
          createItem(items, objectOf(item));
        } catch (error) {
          console.warn('[extensions] a saved menu item is not usable:', error);
        }
      }
      this.menus.set(extensionId, { version, items });
    }
  }

  /**
   * Keeps the menu of an extension that loads again, also after a restart. Another version makes its own, when it hears
   * of its update. A background page makes its menu again at every start, so only that of a worker is saved.
   */
  loaded({ id, version, manifest }: Pick<Extension, 'id' | 'version' | 'manifest'>): void {
    const lasting = objectOf(objectOf(manifest).background).service_worker !== undefined;
    if (lasting && this.menus.get(id)?.version === version) return;
    this.menus.set(id, { version: lasting ? version : null, items: [] });
  }

  forget(extensionId: string): void {
    if (this.menus.delete(extensionId)) this.save();
  }

  saveNow(): void {
    this.json?.flush();
  }

  private save(delayMs?: number): void {
    this.json?.schedule(
      () =>
        Object.fromEntries([...this.menus].filter(([, { version, items }]) => version !== null && items.length > 0)),
      delayMs,
    );
  }

  call(extensionId: string, method: unknown, args: unknown[]): void {
    const menu = this.menus.get(extensionId) ?? { version: null, items: [] };
    this.menus.set(extensionId, menu);
    if (method === 'create') {
      createItem(menu.items, objectOf(args[0]));
    } else if (method === 'update') {
      const options = objectOf(args[1]);
      const item = findItem(menu.items, args[0]);
      if (options.parentId !== undefined) {
        const moved = branchOf(menu.items, item);
        const others = menu.items.filter((entry) => !moved.includes(entry));
        findItem(others, options.parentId);
        menu.items = [...others, ...moved];
      }
      applyProperties(item, options);
      settleRadios(menu.items, item);
      // Some extensions update an item whenever the user changes tabs.
      this.save(LAZY_SAVE_DELAY_MS);
      return;
    } else if (method === 'remove') {
      const removed = branchOf(menu.items, findItem(menu.items, args[0]));
      menu.items = menu.items.filter((item) => !removed.includes(item));
    } else if (method === 'removeAll') {
      menu.items = [];
    } else {
      throw new Error('Unsupported contextMenus method');
    }
    this.save();
  }

  /** What an extension adds to the right-click menu of a page. */
  template(
    extensionId: string,
    extensionName: string,
    context: MenuContext,
    onClick: (info: MenuClickInfo) => void,
  ): MenuItemConstructorOptions[] {
    const present = presentContexts(context);
    const top = this.build(extensionId, context, onClick, (item) => {
      const { contexts, documentUrlPatterns, targetUrlPatterns } = item;
      return (
        contexts.some((name) => present.has(name)) &&
        (!documentUrlPatterns || hostPermitted(documentUrlPatterns, context.pageURL)) &&
        (!targetUrlPatterns ||
          hostPermitted(targetUrlPatterns, context.linkURL) ||
          hostPermitted(targetUrlPatterns, context.srcURL))
      );
    });
    return top.length > 1 ? [{ label: extensionName, submenu: top }] : top;
  }

  /** What an extension adds to the menu of its button. Like Chrome, at most six items, whatever page is open. */
  buttonTemplate(extensionId: string, onClick: (info: MenuClickInfo) => void): MenuItemConstructorOptions[] {
    const forButton = ({ contexts }: MenuItem) => contexts.some((name) => BUTTON_CONTEXTS.has(name));
    return this.build(extensionId, NO_PAGE, onClick, forButton).slice(0, MAX_BUTTON_ITEMS);
  }

  private build(
    extensionId: string,
    context: MenuContext,
    onClick: (info: MenuClickInfo) => void,
    belongs: (item: MenuItem) => boolean,
  ): MenuItemConstructorOptions[] {
    const list = this.menus.get(extensionId)?.items ?? [];
    const shown = (item: MenuItem) => item.visible && belongs(item);
    const build = (item: MenuItem): MenuItemConstructorOptions => {
      if (item.type === 'separator') return { type: 'separator' };
      const children = list.filter((child) => child.parentId === item.id && shown(child)).map(build);
      const label = item.title.replaceAll('%s', snippet(context.selectionText));
      if (children.length > 0) return { label, enabled: item.enabled, submenu: children };
      return {
        label,
        type: item.type,
        checked: item.checked,
        enabled: item.enabled,
        click: () => {
          const wasChecked = item.checked;
          if (item.type === 'checkbox') item.checked = !wasChecked;
          if (item.type === 'radio') {
            item.checked = true;
            settleRadios(list, item);
          }
          if (item.checked !== wasChecked) this.save();
          onClick({
            menuItemId: item.id,
            ...(item.parentId !== undefined ? { parentMenuItemId: item.parentId } : {}),
            editable: context.isEditable,
            ...(context.pageURL ? { pageUrl: context.pageURL } : {}),
            ...(context.frameURL ? { frameUrl: context.frameURL } : {}),
            ...(context.linkURL ? { linkUrl: context.linkURL } : {}),
            ...(context.srcURL ? { srcUrl: context.srcURL, mediaType: context.mediaType } : {}),
            ...(context.selectionText ? { selectionText: context.selectionText } : {}),
            ...(item.type === 'checkbox' || item.type === 'radio' ? { wasChecked, checked: item.checked } : {}),
          });
        },
      };
    };
    return list.filter((item) => item.parentId === undefined && shown(item)).map(build);
  }
}

function presentContexts(context: MenuContext): Set<string> {
  const present = new Set(['all']);
  if (context.linkURL) present.add('link');
  if (context.selectionText) present.add('selection');
  if (context.isEditable) present.add('editable');
  if (['image', 'video', 'audio'].includes(context.mediaType)) present.add(context.mediaType);
  if (context.frameURL) present.add('frame');
  if (present.size === (context.frameURL ? 2 : 1)) present.add('page');
  return present;
}
