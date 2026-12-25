import { net, type Session } from 'electron';
import type { DarkFetchHost, DarkResponse } from './dark-fetch.js';

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';

export function darkFetchHost(session: Session): DarkFetchHost {
  return {
    load: (url) =>
      new Promise<DarkResponse | { redirect: string }>((resolve, reject) => {
        const request = net.request({ url, session, credentials: 'omit', redirect: 'manual' });
        request.on('redirect', (_status, _method, redirect) => resolve({ redirect }));
        request.on('error', reject);
        request.on('response', (response) =>
          resolve({
            status: response.statusCode,
            type: first(response.headers['content-type']),
            length: Number(first(response.headers['content-length']) || 0),
            body: response as unknown as AsyncIterable<Uint8Array>,
            cancel: () => request.abort(),
          }),
        );
        request.end();
      }),
    resolve: async (url, hostname) => {
      if (!(await session.resolveProxy(url)).startsWith('DIRECT')) return null;
      return (await session.resolveHost(hostname)).endpoints.map((endpoint) => endpoint.address);
    },
  };
}
