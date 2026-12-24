import { dialog } from 'electron';
import { t } from '../../shared/i18n.js';
import type { WorkspaceStore } from '../library/workspaces.js';
import { deleteSpacePrompt } from '../window/space-menus.js';

type SpaceStore = Pick<WorkspaceStore, 'spaces' | 'create' | 'rename' | 'setProfile' | 'remove'>;

const confirmRemoval = async (name: string): Promise<boolean> =>
  (await dialog.showMessageBox(deleteSpacePrompt(name))).response === 1;

// Runs a space command from the settings page and answers with the space it changed, or null when nothing changed.
export async function runSpaceAction(
  workspaces: SpaceStore,
  action: unknown,
  id: unknown,
  value: unknown,
  confirm = confirmRemoval,
): Promise<string | null> {
  if (action === 'create') {
    const names = new Set(workspaces.spaces().map(({ name }) => name));
    let number = 1;
    while (names.has(t('spaces.newName', { number }))) number++;
    return workspaces.create(t('spaces.newName', { number }));
  }
  if (typeof id !== 'string') return null;
  if (action === 'rename') return workspaces.rename(id, value) ? id : null;
  if (action === 'share')
    return (value === null || typeof value === 'string') && workspaces.setProfile(id, value) ? id : null;
  if (action !== 'remove') return null;
  const space = workspaces.spaces().find((entry) => entry.id === id);
  if (!space) return null;
  return (await confirm(space.name)) && workspaces.remove(id) ? id : null;
}
