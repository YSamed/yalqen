import type { AgentElementRef } from '../../shared/agent.js';
import { resolveAgentContexts } from '../../shared/agent-panel.js';
import type { PageText } from '../agent-bridge/page-text.js';
import { selectionRef, type ElementSelection } from '../agent-bridge/selection.js';
import { MAX_REFERENCES, referenceRef, type ReferenceCapture } from '../agent-bridge/reference.js';
import type { YalqenWindow } from './window.js';

const MAX_PICKED_ELEMENTS = 5;

// Attachments belong to the sending project even if another tab becomes active while a send is in flight.
export class WindowAgentMessages {
  private readonly projectElements = new Map<string, AgentElementRef[]>();
  private readonly references = new Map<string, ReferenceCapture>();

  constructor(
    private readonly owner: Pick<
      YalqenWindow,
      'isPrivate' | 'isDeveloper' | 'pushState' | 'tabs' | 'state' | 'agentProject' | 'agentChat'
    >,
    private readonly showPanel: () => void,
  ) {}

  get pickedElements(): AgentElementRef[] {
    return this.projectElements.get(this.owner.agentProject.id) ?? [];
  }

  forgetProject(id: string): void {
    this.projectElements.delete(id);
    this.pruneAgentReferences();
  }

  addPickedElement(selection: ElementSelection): void {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return;
    this.setPickedElements([
      ...this.pickedElements.filter((element) => element.id !== selection.id),
      selectionRef(selection),
    ]);
    this.showPanel();
  }

  addPickedReference(tabId: string, reference: ReferenceCapture): void {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return;
    const older = this.pickedElements.filter((element) => element.reference);
    const dropped = new Set(older.slice(0, Math.max(0, older.length - MAX_REFERENCES + 1)).map(({ id }) => id));
    this.references.set(reference.id, reference);
    this.setPickedElements([
      ...this.pickedElements.filter((element) => !dropped.has(element.id)),
      referenceRef(reference, tabId),
    ]);
    this.showPanel();
  }

  private setPickedElements(elements: AgentElementRef[], projectId = this.owner.agentProject.id): void {
    const picked = elements.slice(-MAX_PICKED_ELEMENTS);
    this.projectElements.set(projectId, picked);
    this.pruneAgentReferences();
  }

  private pruneAgentReferences(): void {
    const kept = new Set([...this.projectElements.values()].flat().map(({ id }) => id));
    for (const id of this.references.keys()) if (!kept.has(id)) this.references.delete(id);
  }

  removeAgentElement(id: unknown): void {
    this.setPickedElements(this.pickedElements.filter((element) => element.id !== id));
    this.owner.pushState();
  }

  async sendAgentChat(id: unknown, text: unknown, tabIds: unknown, images?: unknown): Promise<boolean> {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return false;
    const project = this.owner.agentProject;
    const chat = project.chat;
    const directory = project.directory;
    const sessionId = chat.state().id;
    const elements = this.pickedElements;
    const references = elements
      .map((element) => this.references.get(element.id))
      .filter((reference) => reference !== undefined);
    const contexts = resolveAgentContexts(tabIds, this.owner.tabs.state().tabs, this.owner.isDeveloper);
    if (!contexts) return false;
    const pages: Record<string, PageText> = Object.create(null);
    const external = contexts.filter((context) => !context.local);
    const capturedPages = await Promise.all(external.map((context) => this.owner.tabs.pageText(context.id)));
    if (capturedPages.some((page) => !page)) return false;
    external.forEach((context, index) => {
      pages[context.id] = capturedPages[index]!;
    });
    const current = resolveAgentContexts(
      contexts.map((context) => context.id),
      this.owner.tabs.state().tabs,
      this.owner.isDeveloper,
    );
    if (
      this.owner.agentProject !== project ||
      this.owner.agentChat !== chat ||
      project.directory !== directory ||
      chat.state().id !== sessionId
    )
      return false;
    if (
      !current ||
      contexts.some((context, index) => context.url !== current[index].url || context.local !== current[index].local)
    )
      return false;
    for (const context of contexts) if (context.local) project.claim(context.url);
    const sent = await chat.send(id, text, contexts, elements, { images, pages, references });
    if (sent) {
      this.setPickedElements(
        (this.projectElements.get(project.id) ?? []).filter((element) => !elements.includes(element)),
        project.id,
      );
      this.owner.pushState();
    }
    return sent;
  }
}
