import type { AnchorRect } from './chrome-types.js';
import type { PeekFrame } from './link-peek.js';
export interface ConfirmRequest {
  icon: 'extensions' | 'trash' | 'close' | 'folder' | 'warning';
  image?: string;
  title: string;
  message?: string;
  items: string[];
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  // Adds a third button that answers 'always', and makes Enter confirm instead of cancel.
  alwaysLabel?: string;
}

export type ConfirmAnswer = boolean | 'always';

export interface ConfirmOpen extends ConfirmRequest {
  accent: string;
  tint: string | null;
}

export const ConfirmChannel = {
  open: 'yalqen-confirm:open',
  answer: 'yalqen-confirm:answer',
} as const;

export interface ConfirmApi {
  onOpen(listener: (open: ConfirmOpen) => void): () => void;
  answer(answer: ConfirmAnswer): void;
}

export interface PickerItem {
  id: string;
  title: string;
  detail?: string;
  icon?: 'card' | 'home' | 'key';
  muted?: boolean;
}

export interface PickerRequest {
  title: string;
  items: PickerItem[];
  emptyLabel?: string;
  manageLabel?: string;
  // Starting text for lists that narrow as the user types.
  filter?: string;
  // The card takes keyboard focus and handles keys itself instead of the page forwarding them.
  focus?: boolean;
}

export interface AutofillPickerOpen extends PickerRequest {
  token: number;
  // Of the field, so the list can be as wide.
  width: number;
}

export type PickerKey = 'ArrowUp' | 'ArrowDown' | 'Enter' | 'Escape';

export const AutofillPickerChannel = {
  open: 'yalqen-autofill-picker:open',
  key: 'yalqen-autofill-picker:key',
  filter: 'yalqen-autofill-picker:filter',
  size: 'yalqen-autofill-picker:size',
  answer: 'yalqen-autofill-picker:answer',
  manage: 'yalqen-autofill-picker:manage',
} as const;

export interface AutofillPickerApi {
  onOpen(listener: (open: AutofillPickerOpen) => void): () => void;
  onKey(listener: (key: PickerKey) => void): () => void;
  onFilter(listener: (text: string) => void): () => void;
  size(token: number, width: number, height: number): void;
  answer(token: number, id: string | null): void;
  manage(token: number): void;
}

export interface BrowserImportResult {
  bookmarks: number;
  visits: number;
  workspaces: number;
  error: string | null;
}

export const ImportChannel = {
  open: 'yalqen-import:open',
  run: 'yalqen-import:run',
  close: 'yalqen-import:close',
  area: 'yalqen-import:area',
} as const;

export interface ImportApi {
  onOpen(listener: (browsers: string[]) => void): () => void;
  onArea(listener: (area: AnchorRect) => void): () => void;
  run(name: string): Promise<BrowserImportResult>;
  close(): void;
}

export interface FindResult {
  active: number;
  matches: number;
}

export type FindBarAction = { type: 'find'; text: string; forward: boolean; next: boolean } | { type: 'close' };

export const FindBarChannel = {
  open: 'yalqen-find:open',
  result: 'yalqen-find:result',
  action: 'yalqen-find:action',
} as const;

export interface FindBarApi {
  onOpen(listener: (tint: string | null) => void): () => void;
  onResult(listener: (result: FindResult) => void): () => void;
  send(action: FindBarAction): void;
}

export const PeekChannel = {
  update: 'yalqen-peek:update',
  action: 'yalqen-peek:action',
  frame: 'yalqen-peek:frame',
  extensions: 'yalqen-peek:extensions',
} as const;

export interface PeekColors {
  accent: string;
  tint: string | null;
}

export interface PeekState extends PeekColors {
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  canSplit: boolean;
  hasExtensions: boolean;
  closing: boolean;
}

export type PeekAction = 'back' | 'forward' | 'reload' | 'split' | 'promote' | 'close' | 'opened' | 'closed';

export interface PeekApi {
  onUpdate(listener: (state: PeekState) => void): () => void;
  send(action: PeekAction): void;
  setFrame(frame: PeekFrame): void;
  openExtensions(anchor: AnchorRect): void;
}

export type SitePromptIcon =
  | 'check'
  | 'clock'
  | 'block'
  | 'close'
  | 'external'
  | 'shield'
  | 'camera'
  | 'microphone'
  | 'globe'
  | 'bell'
  | 'warning'
  | 'key'
  | 'profile'
  | 'back'
  | 'forward'
  | 'plus'
  | 'trash'
  | 'sparkle'
  | 'extensions';

interface SitePromptAction {
  id: string;
  label: string;
  icon: SitePromptIcon;
}

export interface SitePromptRequest {
  title: string;
  detail?: string;
  badge: SitePromptIcon[];
  actions: SitePromptAction[];
  // Closing the bubble answers with this action instead of leaving the request waiting behind its chip.
  dismissAs?: string;
  keepOnNavigation?: boolean;
  userStarted?: boolean;
  siteSettings?: boolean;
}

export interface SitePromptBadge {
  id: number;
  icons: SitePromptIcon[];
  open: boolean;
}

export interface SitePromptOpen extends SitePromptRequest {
  anchor: AnchorRect;
  favicon: string | null;
  tint: string | null;
  settingsLabel: string | null;
}

export const SitePromptChannel = {
  open: 'yalqen-site-prompt:open',
  answer: 'yalqen-site-prompt:answer',
  dismiss: 'yalqen-site-prompt:dismiss',
  settings: 'yalqen-site-prompt:settings',
  menu: 'yalqen-site-prompt:menu',
  pick: 'yalqen-site-prompt:pick',
} as const;

export interface CardMenuRow {
  id: number;
  label: string;
  type: 'normal' | 'checkbox' | 'radio' | 'separator' | 'submenu';
  enabled: boolean;
  checked?: boolean;
  items?: CardMenuRow[];
}

export interface CardMenuOpen {
  anchor: AnchorRect;
  tint: string | null;
  items: CardMenuRow[];
}

export interface SitePromptApi {
  onOpen(listener: (open: SitePromptOpen) => void): () => void;
  onMenu(listener: (open: CardMenuOpen) => void): () => void;
  pick(id: number): void;
  answer(action: string): void;
  dismiss(): void;
  openSettings(): void;
}
