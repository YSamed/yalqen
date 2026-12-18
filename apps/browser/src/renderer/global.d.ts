import type {
  CommandBarApi,
  ConfirmApi,
  SitePromptApi,
  FindBarApi,
  ImportApi,
  AutofillPickerApi,
  PeekApi,
  SettingsApi,
  YalqenApi,
} from '../shared/types';
import type { WhatsNewApi } from '../shared/whats-new';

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
    yalqenSitePrompt: SitePromptApi;
    yalqenImport: ImportApi;
    yalqenAutofillPicker: AutofillPickerApi;
    yalqenWhatsNew: WhatsNewApi;
  }

  interface Navigator {
    readonly windowControlsOverlay?: WindowControlsOverlay;
  }
}
