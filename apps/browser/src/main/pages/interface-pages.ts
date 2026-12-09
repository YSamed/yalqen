import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Session } from 'electron';
import { INTERNAL_SCHEME } from '../../shared/types.js';
import { notFound } from './responses.js';

const INTERFACE_HOST = 'interface';
const FILE_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export const INTERFACE_URL = `${INTERNAL_SCHEME}://${INTERFACE_HOST}/`;

export async function interfaceResponse(address: string, directory: string): Promise<Response> {
  const url = new URL(address);
  const [, folder = '', name = ''] = /^\/(assets\/)?([\w.-]+)$/.exec(url.pathname) ?? [];
  const type = FILE_TYPES[path.extname(name)];
  if (url.host !== INTERFACE_HOST || !type) return notFound();
  try {
    const content = await readFile(path.join(directory, folder, name));
    return new Response(content, { headers: { 'content-type': type } });
  } catch {
    return notFound();
  }
}

// Only the session of the window interface gets this handler, so a web page can never load these files.
export function serveInterface(session: Session, directory: string): void {
  session.protocol.handle(INTERNAL_SCHEME, (request) => interfaceResponse(request.url, directory));
}
