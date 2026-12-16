import { contextBridge } from 'electron';

// Electron's permission check answers only granted or denied, so a site with no camera or microphone decision
// reads 'denied' where Chrome says 'prompt'. Google Meet then never calls getUserMedia and its button does nothing.
// The request handler still decides, so a blocked site gets NotAllowedError from getUserMedia as before.
function reportUndecidedMediaAsPrompt(): void {
  const proto = (window as unknown as { PermissionStatus?: { prototype: object } }).PermissionStatus?.prototype;
  const state = proto && Object.getOwnPropertyDescriptor(proto, 'state');
  const name = proto && Object.getOwnPropertyDescriptor(proto, 'name');
  if (!proto || !state?.get || !name?.get) return;
  const readState = state.get;
  const readName = name.get;
  Object.defineProperty(proto, 'state', {
    ...state,
    get: function state(this: object) {
      const value = readState.call(this) as string;
      const kind = readName.call(this) as string;
      return value === 'denied' && (kind === 'camera' || kind === 'microphone') ? 'prompt' : value;
    },
  });
}

contextBridge.executeInMainWorld({ func: reportUndecidedMediaAsPrompt });
