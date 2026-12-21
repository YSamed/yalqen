import type { ApiContext, Callback, Listener } from './context.js';

export function installActions({ api, chromeApi, permissions, settle, lastArgument, event, define }: ApiContext): void {
  const sidePanelCall =
    (method: string) =>
    (...args: unknown[]) =>
      settle(
        api.sidePanel(
          method,
          args.filter((arg) => typeof arg !== 'function'),
        ),
        lastArgument(args),
      );
  if (!chromeApi.sidePanel && permissions.includes('sidePanel')) {
    define(chromeApi, 'sidePanel', {
      setOptions: sidePanelCall('setOptions'),
      getOptions: sidePanelCall('getOptions'),
      setPanelBehavior: sidePanelCall('setPanelBehavior'),
      getPanelBehavior: sidePanelCall('getPanelBehavior'),
      open: sidePanelCall('open'),
      close: sidePanelCall('close'),
      onOpened: event('sidePanel.onOpened'),
      onClosed: event('sidePanel.onClosed'),
    });
  }
  // Electron's own chrome.action is a stub that drops every value, so it is replaced, not only filled in.
  {
    type Pixels = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
    const isPixels = (value: unknown): value is Pixels =>
      typeof value === 'object' && value !== null && 'data' in value && typeof (value as Pixels).width === 'number';
    // ImageData does not survive IPC, so it crosses as a PNG data url.
    const pngUrl = async (pixels: Pixels): Promise<string> => {
      const canvas = new OffscreenCanvas(pixels.width, pixels.height);
      canvas.getContext('2d')!.putImageData(new ImageData(pixels.data, pixels.width, pixels.height), 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return `data:image/png;base64,${btoa(binary)}`;
    };
    const imageData = async (value: unknown): Promise<unknown> => {
      if (isPixels(value)) return pngUrl(value);
      if (typeof value !== 'object' || value === null) return value;
      const entries = await Promise.all(
        Object.entries(value).map(async ([size, pixels]) => [size, isPixels(pixels) ? await pngUrl(pixels) : pixels]),
      );
      return Object.fromEntries(entries);
    };
    const call =
      (method: string) =>
      (...args: unknown[]) =>
        settle(
          api.action(
            method,
            args.filter((arg) => typeof arg !== 'function'),
          ),
          lastArgument(args),
        );
    const clicked = event('action.onClicked');
    const actionApi = {
      ...Object.fromEntries(
        [
          'setBadgeText',
          'getBadgeText',
          'setBadgeBackgroundColor',
          'getBadgeBackgroundColor',
          'setBadgeTextColor',
          'getBadgeTextColor',
          'setTitle',
          'getTitle',
          'setPopup',
          'getPopup',
          'enable',
          'disable',
          'isEnabled',
          'openPopup',
        ].map((method) => [method, call(method)]),
      ),
      setIcon: (details: unknown, callback: Callback) => {
        const { imageData: raw, ...rest } = (typeof details === 'object' && details !== null ? details : {}) as {
          imageData?: unknown;
        };
        return settle(
          imageData(raw).then((converted) =>
            api.action('setIcon', [converted === undefined ? rest : { ...rest, imageData: converted }]),
          ),
          callback,
        );
      },
      getUserSettings: (callback: Callback) => settle(Promise.resolve({ isOnToolbar: true }), callback),
      onClicked: {
        ...clicked,
        addListener: (listener: Listener) => {
          clicked.addListener(listener);
          api.action('listen', []).catch(() => {});
        },
      },
    };
    define(chromeApi, 'action', actionApi);
    define(chromeApi, 'browserAction', actionApi);
  }
}
