import type { Extension } from 'electron';
import { extensionGrant, type ExtensionGrant } from './extension-cookies.js';
import type { Manifest } from './extension-manifest.js';

// What each loaded extension may do. Electron copies the whole manifest on every read, and every tab, cookie and
// navigation event asks this for every extension.
export class ExtensionGrants {
  private readonly grants = new Map<string, ExtensionGrant>();
  private readonly manifests = new Map<string, Manifest>();

  add({ id, manifest }: Pick<Extension, 'id' | 'manifest'>): void {
    this.grants.set(id, extensionGrant(manifest));
    this.manifests.set(id, manifest as Manifest);
  }

  remove(id: string): void {
    this.grants.delete(id);
    this.manifests.delete(id);
  }

  knows(id: string): boolean {
    return this.grants.has(id);
  }

  ids(): string[] {
    return [...this.grants.keys()];
  }

  of(id: string): ExtensionGrant {
    return this.grants.get(id) ?? { permissions: [], hosts: [] };
  }

  manifest(id: string): Manifest {
    return this.manifests.get(id) ?? {};
  }

  has(id: string, permission: string): boolean {
    return this.of(id).permissions.includes(permission);
  }

  seesUrls(id: string): boolean {
    return this.has(id, 'tabs');
  }

  check(id: string, permission: string): void {
    if (!this.has(id, permission)) throw new Error(`Missing ${permission} permission`);
  }

  holders(permission: string): string[] {
    return this.ids().filter((id) => this.has(id, permission));
  }
}
