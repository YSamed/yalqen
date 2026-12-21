import type { Session } from 'electron';
import type { AddressSuggestion } from '../../shared/command-bar-types.js';
import type { ExtensionBridgeEvent } from '../../shared/extension-bridge.js';

// Chrome marks up suggestion descriptions with <match>, <dim> and <url>; Yalqen shows the plain text.
function omniboxSuggestion(keyword: string, content: string, description: string, name: string): AddressSuggestion {
  const title = description
    .replace(/<\/?(?:match|dim|url)>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
  return { kind: 'extension', title: title || content, url: `${keyword} ${content}`, hint: name };
}

export class ExtensionOmnibox {
  private omniboxSession: { extensionId: string; keyword: string } | null = null;
  private nextOmniboxRequest = 1;
  private readonly omniboxRequests = new Map<
    number,
    { extensionId: string; keyword: string; text: string; show: (list: AddressSuggestion[]) => void }
  >();
  private readonly omniboxDefaults = new Map<string, string>();

  constructor(
    private readonly session: Session,
    private readonly deliver: (id: string, name: ExtensionBridgeEvent, args: unknown[]) => void,
  ) {}

  private omniboxMatch(input: string): { extensionId: string; keyword: string; text: string } | null {
    for (const { id, manifest } of this.session.extensions.getAllExtensions()) {
      const keyword = (manifest as { omnibox?: { keyword?: unknown } }).omnibox?.keyword;
      if (typeof keyword !== 'string' || keyword === '') continue;
      if (input.toLowerCase().startsWith(`${keyword.toLowerCase()} `))
        return { extensionId: id, keyword, text: input.slice(keyword.length + 1) };
    }
    return null;
  }

  // Text typed after an extension's keyword and a space goes to that extension, as in Chrome's keyword mode.
  input(input: string, show: (list: AddressSuggestion[]) => void): boolean {
    const match = this.omniboxMatch(input);
    if (!match) {
      this.cancel();
      return false;
    }
    if (this.omniboxSession?.extensionId !== match.extensionId) {
      this.cancel();
      this.omniboxSession = { extensionId: match.extensionId, keyword: match.keyword };
      this.deliver(match.extensionId, 'omnibox.onInputStarted', []);
    }
    const requestId = this.nextOmniboxRequest++;
    for (const [id, request] of this.omniboxRequests)
      if (request.extensionId === match.extensionId) this.omniboxRequests.delete(id);
    this.omniboxRequests.set(requestId, { ...match, show });
    show([this.omniboxDefault(match)]);
    this.deliver(match.extensionId, 'omnibox.onInputChanged', [match.text, requestId]);
    return true;
  }

  submit(input: string, newTab: boolean): boolean {
    const match = this.omniboxMatch(input);
    if (!match) return false;
    this.omniboxSession = null;
    this.omniboxRequests.clear();
    this.deliver(match.extensionId, 'omnibox.onInputEntered', [match.text, newTab ? 'newForegroundTab' : 'currentTab']);
    return true;
  }

  cancel(): void {
    const session = this.omniboxSession;
    if (!session) return;
    this.omniboxSession = null;
    this.omniboxRequests.clear();
    this.deliver(session.extensionId, 'omnibox.onInputCancelled', []);
  }

  private omniboxDefault({ extensionId, keyword, text }: { extensionId: string; keyword: string; text: string }) {
    const extension = this.session.extensions.getExtension(extensionId);
    const description = this.omniboxDefaults.get(extensionId)?.replaceAll('%s', text) ?? text;
    return omniboxSuggestion(keyword, text, description, extension?.name ?? '');
  }

  call(extensionId: string, method: unknown, raw: unknown): void {
    const args = Array.isArray(raw) ? raw : [];
    if (method === 'setDefaultSuggestion') {
      const { description } = (args[0] ?? {}) as { description?: unknown };
      if (typeof description !== 'string') throw new Error('A suggestion needs a description.');
      this.omniboxDefaults.set(extensionId, description);
      return;
    }
    if (method === 'suggest') {
      const request = typeof args[0] === 'number' ? this.omniboxRequests.get(args[0]) : undefined;
      if (!request || request.extensionId !== extensionId || !Array.isArray(args[1])) return;
      const name = this.session.extensions.getExtension(extensionId)?.name ?? '';
      const results = args[1].slice(0, 8).flatMap((item: unknown) => {
        const { content, description } = (item ?? {}) as { content?: unknown; description?: unknown };
        return typeof content === 'string' && typeof description === 'string'
          ? [omniboxSuggestion(request.keyword, content, description, name)]
          : [];
      });
      request.show([this.omniboxDefault(request), ...results]);
      return;
    }
    throw new Error(`Unsupported omnibox method: ${String(method)}`);
  }
}
