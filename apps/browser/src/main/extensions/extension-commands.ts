import type { Session } from 'electron';
import { shortcutMatches, suggestedShortcut } from '../../shared/extension-bridge.js';

const ACTION_COMMANDS = new Set(['_execute_action', '_execute_browser_action', '_execute_page_action']);

export const opensAction = (command: string): boolean => ACTION_COMMANDS.has(command);

// shortcut: fires only while a Yalqen window has focus (no "global" commands).
export function commandFor(session: Session, input: Electron.Input): { extensionId: string; name: string } | null {
  if (input.type !== 'keyDown' || input.isAutoRepeat) return null;
  if (!input.control && !input.meta && !input.alt) return null;
  for (const { id, manifest } of session.extensions.getAllExtensions()) {
    const commands = (manifest as { commands?: Record<string, { suggested_key?: unknown }> }).commands ?? {};
    for (const [name, { suggested_key }] of Object.entries(commands)) {
      if (name.startsWith('_execute_') && !opensAction(name)) continue;
      if (shortcutMatches(suggestedShortcut(suggested_key, process.platform), input, process.platform))
        return { extensionId: id, name };
    }
  }
  return null;
}
