// The page side of system passkeys. routePasskeys and framePasskeyBridge run in a page's own world, the tab's through
// the preload (src/preload/system-passkeys.ts) and a frame's as source text the main process injects, so neither may
// reach anything outside its own body.

export type PasskeyReply = { error: { name: string; message: string } } | { credential: Record<string, unknown> };

export interface PasskeyAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PasskeyBridge {
  create(options: unknown): Promise<PasskeyReply>;
  get(options: unknown): Promise<PasskeyReply>;
  cancel(): void;
  // Passkey autofill, only in the tab's own frame: conditional() lists the passkeys for the request, and pick()
  // shows them beside a field and answers with the chosen credential ID, '' for another device, or null.
  conditional?(options: unknown): Promise<PasskeyReply | { ready: true }>;
  pick?(anchor: PasskeyAnchor): Promise<string | null>;
}

// Whether an iframe's allow attribute grants a permissions policy feature to the origin it shows.
export function iframeAllows(allow: string | null, feature: string, origin: string): boolean {
  for (const directive of (allow ?? '').split(';')) {
    const [name, ...list] = directive.trim().split(/\s+/);
    if (name !== feature) continue;
    if (!list.length) return true;
    return list.some((entry) => entry === '*' || entry === "'src'" || entry === origin);
  }
  return false;
}

// navigator.credentials asks the main process for passkeys, which shows the macOS sheet; password credentials keep
// the original behaviour.
export function routePasskeys(bridge: PasskeyBridge): void {
  if (!('PublicKeyCredential' in window)) return;
  const container = CredentialsContainer.prototype;
  if ((container.create as { yalqen?: boolean }).yalqen) return;
  const original = { create: container.create, get: container.get };

  const encode = (source: BufferSource): string => {
    const view = ArrayBuffer.isView(source)
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
      : new Uint8Array(source);
    let binary = '';
    for (const byte of view) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const decode = (value: string): ArrayBuffer => {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes.buffer;
  };
  const descriptors = (list?: readonly PublicKeyCredentialDescriptor[]) =>
    list?.map((item) => ({ type: item.type, id: encode(item.id), transports: item.transports }));

  // Own data properties shadow the prototype's native getters, so instanceof checks still pass.
  const build = (proto: object, fields: Record<string, unknown>) => {
    const object = Object.create(proto) as object;
    for (const [key, value] of Object.entries(fields))
      Object.defineProperty(object, key, { value, enumerable: true, configurable: true });
    return object;
  };

  const credential = (kind: 'create' | 'get', fields: Record<string, unknown>, extensions: Record<string, unknown>) => {
    const field = (key: string) => (typeof fields[key] === 'string' ? decode(fields[key] as string) : null);
    const json: Record<string, unknown> = { clientDataJSON: fields.clientDataJSON };
    let response: object;
    if (kind === 'create') {
      Object.assign(json, {
        attestationObject: fields.attestationObject,
        authenticatorData: fields.authenticatorData,
        transports: fields.transports,
        publicKey: fields.publicKey ?? undefined,
        publicKeyAlgorithm: fields.publicKeyAlgorithm,
      });
      response = build(AuthenticatorAttestationResponse.prototype, {
        clientDataJSON: field('clientDataJSON'),
        attestationObject: field('attestationObject'),
        getTransports: () => [...(fields.transports as string[])],
        getAuthenticatorData: () => field('authenticatorData'),
        getPublicKey: () => field('publicKey'),
        getPublicKeyAlgorithm: () => fields.publicKeyAlgorithm,
      });
    } else {
      Object.assign(json, {
        authenticatorData: fields.authenticatorData,
        signature: fields.signature,
        userHandle: fields.userHandle ?? undefined,
      });
      response = build(AuthenticatorAssertionResponse.prototype, {
        clientDataJSON: field('clientDataJSON'),
        authenticatorData: field('authenticatorData'),
        signature: field('signature'),
        userHandle: field('userHandle'),
      });
    }
    return build(PublicKeyCredential.prototype, {
      id: fields.id,
      rawId: field('id'),
      type: 'public-key',
      authenticatorAttachment: fields.authenticatorAttachment,
      response,
      getClientExtensionResults: () => ({ ...extensions }),
      toJSON: () => ({
        id: fields.id,
        rawId: fields.id,
        type: 'public-key',
        authenticatorAttachment: fields.authenticatorAttachment,
        response: { ...json },
        clientExtensionResults: { ...extensions },
      }),
    }) as PublicKeyCredential;
  };

  const failure = ({ name, message }: { name: string; message: string }) =>
    name === 'TypeError' ? new TypeError(message) : new DOMException(message, name);

  const ask = (
    kind: 'create' | 'get',
    payload: unknown,
    signal: AbortSignal | undefined,
    extensions: Record<string, unknown>,
  ): Promise<PublicKeyCredential> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const abort = () => {
        bridge.cancel();
        reject(signal?.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });
      bridge[kind](payload).then(
        (reply) => {
          signal?.removeEventListener('abort', abort);
          if (signal?.aborted) return;
          if ('error' in reply) reject(failure(reply.error));
          else resolve(credential(kind, reply.credential, extensions));
        },
        () => reject(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError')),
      );
    });

  // Passkey autofill: the request waits, as WebAuthn says, until the user picks a passkey beside a field marked
  // autocomplete="… webauthn", or the page aborts it. A refused or cancelled sheet keeps it waiting.
  const autofill = (payload: Record<string, unknown>, signal: AbortSignal | undefined): Promise<PublicKeyCredential> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      let done = false;
      let picking = false;
      const stop = () => {
        done = true;
        document.removeEventListener('focusin', offer, true);
        document.removeEventListener('click', offer, true);
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        if (picking) bridge.cancel();
        stop();
        reject(signal?.reason);
      };
      const offer = (event: Event) => {
        const input = event.target;
        if (done || picking || !(input instanceof HTMLInputElement)) return;
        if (!/(^|\s)webauthn(\s|$)/i.test(input.getAttribute('autocomplete') ?? '')) return;
        picking = true;
        const { x, y, width, height } = input.getBoundingClientRect();
        bridge.pick!({ x, y, width, height })
          .then((picked) => {
            if (done || picked === null) return;
            const allowCredentials = picked ? [{ type: 'public-key', id: picked }] : payload.allowCredentials;
            return bridge.get({ ...payload, allowCredentials }).then((reply) => {
              if (done || 'error' in reply) return;
              stop();
              resolve(credential('get', reply.credential, {}));
            });
          })
          .catch(() => {})
          .finally(() => (picking = false));
      };
      signal?.addEventListener('abort', abort, { once: true });
      bridge.conditional!(payload).then(
        (reply) => {
          if (done) return;
          if ('error' in reply) {
            stop();
            return reject(failure(reply.error));
          }
          document.addEventListener('focusin', offer, true);
          document.addEventListener('click', offer, true);
          if (document.activeElement) offer({ target: document.activeElement } as unknown as Event);
        },
        () => {},
      );
    });

  const create = function create(this: CredentialsContainer, options?: CredentialCreationOptions) {
    const key = options?.publicKey;
    if (!key) return original.create.call(this, options);
    const selection = key.authenticatorSelection;
    return ask(
      'create',
      {
        rp: { id: key.rp?.id, name: key.rp?.name },
        user: { id: encode(key.user.id), name: key.user.name, displayName: key.user.displayName },
        challenge: encode(key.challenge),
        pubKeyCredParams: key.pubKeyCredParams?.map(({ type, alg }) => ({ type, alg })),
        excludeCredentials: descriptors(key.excludeCredentials),
        authenticatorSelection: {
          authenticatorAttachment: selection?.authenticatorAttachment,
          residentKey: selection?.residentKey,
          requireResidentKey: selection?.requireResidentKey,
          userVerification: selection?.userVerification,
        },
        attestation: key.attestation,
      },
      options.signal,
      key.extensions && 'credProps' in key.extensions ? { credProps: { rk: true } } : {},
    );
  };
  Object.defineProperty(create, 'yalqen', { value: true });
  Object.defineProperty(container, 'create', { configurable: true, writable: true, value: create });
  Object.defineProperty(container, 'get', {
    configurable: true,
    writable: true,
    value: function get(this: CredentialsContainer, options?: CredentialRequestOptions) {
      const key = options?.publicKey;
      if (!key) return original.get.call(this, options);
      const payload = {
        rpId: key.rpId,
        challenge: encode(key.challenge),
        allowCredentials: descriptors(key.allowCredentials),
        userVerification: key.userVerification,
      };
      if (options.mediation === 'conditional')
        return bridge.conditional && bridge.pick ? autofill(payload, options.signal) : original.get.call(this, options);
      return ask('get', payload, options.signal, {});
    },
  });
  const resolves = (name: string, value: boolean) =>
    Object.defineProperty(PublicKeyCredential, name, {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(value),
    });
  resolves('isUserVerifyingPlatformAuthenticatorAvailable', true);
  if (bridge.conditional) resolves('isConditionalMediationAvailable', true);
}

// What a frame inside a tab uses instead of the preload's IPC: it asks the tab's own frame, which checks that the
// frame is one of its iframes and that the iframe's allow attribute lets it use passkeys.
export function framePasskeyBridge(): PasskeyBridge {
  const pending = new Map<string, (reply: PasskeyReply) => void>();
  const top = window.top!;
  window.addEventListener('message', (event) => {
    const data = event.data as { yalqenPasskeyReply?: unknown; reply?: PasskeyReply } | null;
    if (event.source !== top || typeof data?.yalqenPasskeyReply !== 'string' || !data.reply) return;
    const resolve = pending.get(data.yalqenPasskeyReply);
    if (typeof resolve !== 'function') return;
    pending.delete(data.yalqenPasskeyReply);
    resolve(data.reply);
  });
  let sequence = 0;
  const call = (kind: 'create' | 'get', options: unknown) =>
    new Promise<PasskeyReply>((resolve) => {
      const id = `${Date.now()}-${++sequence}-${Math.random()}`;
      pending.set(id, resolve);
      top.postMessage({ yalqenPasskey: kind, id, options }, '*');
    });
  return {
    create: (options) => call('create', options),
    get: (options) => call('get', options),
    cancel: () => top.postMessage({ yalqenPasskey: 'cancel' }, '*'),
  };
}
