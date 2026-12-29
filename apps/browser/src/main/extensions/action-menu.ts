import type { MenuItemConstructorOptions, NativeImage } from 'electron';
import { t } from '../../shared/i18n.js';

export interface ExtensionAction {
  path?: string;
  id?: string;
  requestAccess?: boolean;
  title: string;
  icon: NativeImage | null;
  popupUrl: string | null;
  optionsUrl: string | null;
  sidePanel?: string | null;
  sidePanelOnAction?: boolean;
  badge?: string;
  enabled?: boolean;
  listens?: boolean;
}

interface ExtensionsMenuHandlers {
  openPopup(url: string): void;
  openOptions(url: string): void;
  clickAction?(extensionId: string): void;
  openStore(): void;
  manage(): void;
  requestAccess?(directory: string): void;
  canRequestAccess?: boolean;
  toggleSidePanel?(extensionId: string): void;
  sidePanelOpen?: string | null;
  /** What the extension itself adds to the menu of its button. */
  ownItems?(extensionId: string): MenuItemConstructorOptions[];
}

/** The right-click menu of the extensions button: each extension with a check when it is pinned to the sidebar. */
export function extensionPinsMenuTemplate(
  actions: readonly ExtensionAction[],
  pinned: ReadonlySet<string>,
  togglePin: (extensionId: string) => void,
): MenuItemConstructorOptions[] {
  const pinnable = [...actions]
    .filter((action) => action.id)
    .sort((a, b) => a.title.localeCompare(b.title, 'tr'))
    .map((action): MenuItemConstructorOptions => ({
      label: action.title,
      icon: action.icon ?? undefined,
      type: 'checkbox',
      checked: pinned.has(action.id!),
      click: () => togglePin(action.id!),
    }));
  return [
    { label: t('extensions.pinToSidebar'), enabled: false },
    ...(pinnable.length > 0 ? pinnable : [{ label: t('extensions.noneToPin'), enabled: false }]),
  ];
}

/** The menu of one extension starts with what the extension itself adds. */
export function ownItemsFirst(
  own: MenuItemConstructorOptions[],
  items: MenuItemConstructorOptions[],
): MenuItemConstructorOptions[] {
  return own.length > 0 ? [...own, { type: 'separator' }, ...items] : items;
}

/** The right-click menu of an extension that is pinned to the sidebar. */
export function pinnedExtensionMenuTemplate(
  { optionsUrl }: Pick<ExtensionAction, 'optionsUrl'>,
  own: MenuItemConstructorOptions[],
  handlers: { unpin(): void; openOptions(url: string): void },
): MenuItemConstructorOptions[] {
  return ownItemsFirst(own, [
    { label: t('extensions.unpinFromSidebar'), click: handlers.unpin },
    ...(optionsUrl ? [{ label: t('extensions.options'), click: () => handlers.openOptions(optionsUrl) }] : []),
  ]);
}

const panelOnAction = (action: ExtensionAction) => Boolean(action.sidePanel && action.sidePanelOnAction);

type ActionTarget = 'popup' | 'clicked' | 'panel' | 'options' | null;

export function actionTarget(action: ExtensionAction): ActionTarget {
  if (action.enabled === false) return null;
  if (action.popupUrl) return 'popup';
  if (panelOnAction(action)) return 'panel';
  if (action.listens && action.id) return 'clicked';
  return action.optionsUrl ? 'options' : null;
}

type ActionHandlers = Pick<ExtensionsMenuHandlers, 'openPopup' | 'openOptions' | 'clickAction' | 'toggleSidePanel'>;

export function runAction(action: ExtensionAction, handlers: ActionHandlers): void {
  const target = actionTarget(action);
  if (target === 'popup') handlers.openPopup(action.popupUrl!);
  else if (target === 'clicked') handlers.clickAction?.(action.id!);
  else if (target === 'panel') handlers.toggleSidePanel?.(action.sidePanel!);
  else if (target === 'options') handlers.openOptions(action.optionsUrl!);
}

/** The entry that runs the extension first, then whatever else it offers. */
export function extensionItems(
  action: ExtensionAction,
  handlers: ExtensionsMenuHandlers,
): MenuItemConstructorOptions[] {
  const own = (action.id && handlers.ownItems?.(action.id)) || [];
  return [
    {
      label: action.badge ? `${action.title} (${action.badge})` : action.title,
      icon: action.icon ?? undefined,
      enabled: actionTarget(action) !== null,
      click: () => runAction(action, handlers),
    },
    ...(own.length > 0 ? [{ label: t('extensions.ownMenu', { name: action.title }), submenu: own }] : []),
    ...(action.sidePanel && handlers.toggleSidePanel
      ? [
          {
            label: t(
              handlers.sidePanelOpen === action.sidePanel ? 'extensions.hideSidePanel' : 'extensions.showSidePanel',
              {
                name: action.title,
              },
            ),
            click: () => handlers.toggleSidePanel!(action.sidePanel!),
          },
        ]
      : []),
    ...(action.requestAccess && action.path && handlers.requestAccess
      ? [
          {
            label: t('extensions.allowCurrentSite', { name: action.title }),
            enabled: handlers.canRequestAccess === true,
            click: () => handlers.requestAccess!(action.path!),
          },
        ]
      : []),
  ];
}

export function extensionsMenuTemplate(
  actions: readonly ExtensionAction[],
  handlers: ExtensionsMenuHandlers,
): MenuItemConstructorOptions[] {
  const items = [...actions]
    .sort((a, b) => a.title.localeCompare(b.title))
    .flatMap((action) => extensionItems(action, handlers));
  return [
    ...items,
    ...(items.length > 0 ? [{ type: 'separator' as const }] : []),
    { label: t('extensions.openStore'), click: handlers.openStore },
    { label: t('extensions.manage'), click: handlers.manage },
  ];
}
