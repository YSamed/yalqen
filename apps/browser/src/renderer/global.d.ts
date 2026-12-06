import type {
  CommandBarApi,
  ConfirmApi,
  FindBarApi,
  ImportApi,
  LoginPickerApi,
  PeekApi,
  SettingsApi,
  YalqenApi,
} from '../shared/types';

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
}

declare global {
  const __YALQEN_PLATFORM__: string;

  interface Window {
    yalqen: YalqenApi;
    yalqenSettings: SettingsApi;
    yalqenCommand: CommandBarApi;
    yalqenFind: FindBarApi;
    yalqenPeek: PeekApi;
    yalqenConfirm: ConfirmApi;
    yalqenImport: ImportApi;
    yalqenLoginPicker: LoginPickerApi;
  }

  interface Navigator {
    readonly windowControlsOverlay?: WindowControlsOverlay;
  }
}
