import type { Session } from 'electron';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';
import { isPrivacyService, type LevelOfControl, type PrivacyService } from '../../shared/privacy-services.js';
import { objectOf } from '../../shared/untyped.js';
import type { ExtensionGrants } from './extension-grants.js';

export interface PrivacyServicesHost {
  get(extensionId: string, service: PrivacyService): { value: boolean; levelOfControl: LevelOfControl };
  set(extensionId: string, service: PrivacyService, value: boolean | null): void;
  /** The WebRTC IP handling policy pages run with now: Yalqen's proxy setting decides it, extensions only read it. */
  webRtcPolicy?(): string;
}

export class ExtensionPrivacy {
  private host: PrivacyServicesHost | null = null;

  constructor(
    private readonly session: Session,
    private readonly grants: Pick<ExtensionGrants, 'ids'>,
    private readonly deliver: (id: string, name: ExtensionBridgeEvent, args: unknown[]) => void,
  ) {}

  attach(host: PrivacyServicesHost): void {
    this.host = host;
  }

  changed(service: PrivacyService): void {
    const { host } = this;
    if (!host) return;
    for (const id of this.grants.ids())
      if (this.mayUse(id)) this.deliver(id, 'privacy.onChange', [service, host.get(id, service)]);
  }

  // shortcut: an optional privacy permission counts as granted without a prompt; add a grant store when another optional permission needs one.
  private mayUse(extensionId: string): boolean {
    const manifest = this.session.extensions.getExtension(extensionId)?.manifest as Record<string, unknown> | undefined;
    return ['permissions', 'optional_permissions'].some((key) => {
      const list = manifest?.[key];
      return Array.isArray(list) && list.includes('privacy');
    });
  }

  call(extensionId: string, method: string, [service, details]: unknown[]): unknown {
    // Readable without the permission as before; it reports what pages really use.
    if (service === 'webRTCIPHandlingPolicy') {
      const current = this.host?.webRtcPolicy?.() ?? 'default';
      if (method === 'get') return { value: current, levelOfControl: 'not_controllable' };
      // The proxy sets this policy, so a request only succeeds when pages already use the value it asks for.
      const wanted = method === 'clear' ? 'default' : objectOf(details).value;
      if ((method === 'set' || method === 'clear') && wanted === current) return undefined;
      throw new Error("Can't modify regular settings from an extension.");
    }
    if (!this.mayUse(extensionId)) throw new Error('Missing privacy permission');
    if (!this.host || !isPrivacyService(service)) throw new Error('Unsupported privacy setting');
    if (method === 'get') return this.host.get(extensionId, service);
    if (method === 'clear') return void this.host.set(extensionId, service, null);
    if (method !== 'set') throw new Error('Unsupported privacy method');
    const { value } = objectOf(details);
    if (typeof value !== 'boolean') throw new Error('The value must be a boolean.');
    this.host.set(extensionId, service, value);
    return undefined;
  }
}
