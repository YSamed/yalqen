import {
  ipcMain,
  type BaseWindow,
  type IpcMainEvent,
  type Rectangle,
  type WebContents,
  type WebContentsView,
} from 'electron';
import { LoginPickerChannel, type SavedLoginChoice } from '../../shared/types.js';
import { getLocale, t } from '../../shared/i18n.js';
import { loadRenderer } from '../app/dev-renderer.js';
import { createOverlayView, raiseToTop } from './overlay-view.js';

interface LoginPickerOptions {
  preload: string;
  page: string;
  accent: () => string;
  tint?: (window: BaseWindow) => string | null;
  manage: () => void;
}

interface OpenPicker {
  window: BaseWindow;
  view: WebContentsView;
  choices: readonly SavedLoginChoice[];
  returnFocus: WebContents;
  resolve: (id: string | null) => void;
}

export class LoginPicker {
  private current: OpenPicker | null = null;

  constructor(private readonly options: LoginPickerOptions) {
    ipcMain.on(LoginPickerChannel.answer, this.onAnswer);
    ipcMain.on(LoginPickerChannel.manage, this.onManage);
  }

  choose(
    window: BaseWindow,
    choices: readonly SavedLoginChoice[],
    anchor: Rectangle,
    host: string,
    returnFocus: WebContents,
  ): Promise<string | null> {
    if (this.current || window.isDestroyed()) return Promise.resolve(null);
    return new Promise((resolve) => {
      const view = createOverlayView(this.options.preload);
      const contents = view.webContents;
      this.current = { window, view, choices, returnFocus, resolve };
      window.contentView.addChildView(view);
      window.on('resize', this.cancel);
      window.once('closed', this.cancel);
      const { width, height } = window.getContentBounds();
      view.setBounds({ x: 0, y: 0, width, height });
      void loadRenderer(contents, this.options.page, { lang: getLocale() })
        .then(() => {
          if (this.current?.view !== view || contents.isDestroyed()) return;
          contents.send(LoginPickerChannel.open, {
            choices: choices.map(({ id, username }) => ({ id, username })),
            anchor,
            title: t('loginPicker.title', { host }),
            noUsername: t('passwordsPanel.noUsername'),
            manageLabel: t('loginPicker.manage'),
            accent: this.options.accent(),
            tint: this.options.tint?.(window) ?? null,
          });
          contents.focus();
        })
        .catch(this.cancel);
    });
  }

  keepOnTop(window: BaseWindow): void {
    if (this.current?.window === window) raiseToTop(window, this.current.view);
  }

  destroy(): void {
    ipcMain.off(LoginPickerChannel.answer, this.onAnswer);
    ipcMain.off(LoginPickerChannel.manage, this.onManage);
    this.cancel();
  }

  private finish(id: string | null): void {
    const current = this.current;
    if (!current) return;
    this.current = null;
    const { window, view, returnFocus, resolve } = current;
    if (!window.isDestroyed()) {
      window.off('resize', this.cancel);
      window.off('closed', this.cancel);
      window.contentView.removeChildView(view);
    }
    if (!view.webContents.isDestroyed()) view.webContents.close();
    if (!returnFocus.isDestroyed()) returnFocus.focus();
    resolve(id);
  }

  private readonly cancel = (): void => this.finish(null);

  private readonly onAnswer = (event: IpcMainEvent, id: unknown): void => {
    const current = this.current;
    if (!current || event.sender !== current.view.webContents) return;
    this.finish(current.choices.some((choice) => choice.id === id) ? (id as string) : null);
  };

  private readonly onManage = (event: IpcMainEvent): void => {
    if (!this.current || event.sender !== this.current.view.webContents) return;
    this.cancel();
    this.options.manage();
  };
}
