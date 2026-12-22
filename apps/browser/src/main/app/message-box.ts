import { dialog, type BaseWindow, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron';

/** Shows the box on the window when there is one, and on its own otherwise. */
export function showMessageBox(
  parent: BaseWindow | undefined,
  options: MessageBoxOptions,
  dialogs: Pick<typeof dialog, 'showMessageBox'> = dialog,
): Promise<MessageBoxReturnValue> {
  return parent ? dialogs.showMessageBox(parent, options) : dialogs.showMessageBox(options);
}
