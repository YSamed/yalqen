import type { Session, WebContents } from 'electron';
import { DEFAULT_SPACE_ID } from '../../shared/workspaces.js';
import type { WorkspaceStore } from '../library/workspaces.js';
import type { PermissionStore } from '../privacy/permissions.js';
import { partitionDataProfile, type ProfileData, type ProfileStores } from '../privacy/profile-stores.js';
import type { openBrowsingSessions } from './sessions.js';
import { settingsSpace } from './settings-page.js';

interface ProfileAccessOptions {
  sessions: Pick<ReturnType<typeof openBrowsingSessions>, 'daily' | 'spaces'>;
  workspaces: Pick<WorkspaceStore, 'spaces' | 'profile' | 'storedPartitions'>;
  profileStores: Pick<ProfileStores, 'get' | 'shared'>;
  privatePermissions(): PermissionStore;
  spaceOf?(contents: WebContents): string | null;
}

// Which profile's passwords, permissions and library a page, session or space may use.
export function createProfileAccess({
  sessions,
  workspaces,
  profileStores,
  privatePermissions,
  spaceOf = settingsSpace,
}: ProfileAccessOptions) {
  // undefined means the session or settings scope belongs to no known profile, so it gets no data at all.
  const profileOfSession = (browsing: Session): string | null | undefined => {
    if (browsing === sessions.daily) return null;
    const partition = [...sessions.spaces].find(([, candidate]) => candidate === browsing)?.[0];
    return partition === undefined ? undefined : (partitionDataProfile(partition) ?? undefined);
  };
  const profileOf = (contents: WebContents): string | null | undefined => {
    const space = spaceOf(contents);
    if (space === null) return profileOfSession(contents.session);
    return space === DEFAULT_SPACE_ID || workspaces.spaces().some(({ id }) => id === space)
      ? workspaces.profile(space)
      : undefined;
  };
  return {
    profileOfSession,
    dataFor: (contents: WebContents): ProfileData | null => {
      const profile = profileOf(contents);
      return profile === undefined ? null : profileStores.get(profile);
    },
    // Private and developer sessions belong to no profile; they read the shared pool, as before profiles had their own.
    libraryFor: (browsing: Session | null): ProfileData =>
      profileStores.get((browsing && profileOfSession(browsing)) ?? null) ?? profileStores.shared,
    libraryForSpace: (space: string): ProfileData =>
      profileStores.get(workspaces.profile(space)) ?? profileStores.shared,
    knownLibraries: (): ProfileData[] => [
      profileStores.shared,
      ...workspaces.storedPartitions().flatMap((partition) => {
        const profile = partitionDataProfile(partition);
        return (profile && profileStores.get(profile)) || [];
      }),
    ],
    permissionsFor: (browsing: Session | null, isPrivate: boolean): PermissionStore | null => {
      if (isPrivate) return privatePermissions();
      const profile = browsing ? profileOfSession(browsing) : undefined;
      return profile === undefined ? null : (profileStores.get(profile)?.permissions ?? null);
    },
  };
}
