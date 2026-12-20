import fs from 'node:fs/promises';
import path from 'node:path';
import { app, dialog } from 'electron';
import { t } from '../../shared/i18n.js';
import { NEW_TAB_URL, IpcChannel } from '../../shared/types.js';
import type { AgentProviderId } from '../../shared/agent.js';
import type { AgentSession } from '../agent-bridge/agent-session.js';
import { ProjectFiles } from '../agent-bridge/project-files.js';
import { availableProviders, isAgentProvider } from '../agent-bridge/agent-providers.js';
import { projectIncludes } from '../agent-bridge/tab-scope.js';
import { chatDigest } from '../agent-bridge/chat-digest.js';
import { AgentProject } from '../agent-bridge/agent-project.js';
import { AgentProjectTabs } from '../agent-bridge/agent-project-tabs.js';
import type { VisualComparisonManager } from '../agent-bridge/visual-comparison.js';
import type { ResponsiveScanManager } from '../agent-bridge/responsive-scan.js';
import { openAsText } from '../platform.js';
import type { AppContext } from './window-context.js';
import type { YalqenWindow } from './window.js';

const MAX_AGENT_PROJECTS = 6;

interface ProjectHost {
  panelContents(): Electron.WebContents | null;
  forgetMessages(id: string): void;
  visualComparisons: Map<string, VisualComparisonManager>;
  responsiveScans: Map<string, ResponsiveScanManager>;
}

export class WindowAgentProjects {
  private readonly agentProjects: AgentProject[] = [];
  private activeProjectId = '';
  private readonly projectTabs = new AgentProjectTabs();
  private agentProviders: AgentProviderId[] = ['claude'];
  private readonly projectFiles = new ProjectFiles();
  private selectingAgentDirectory = false;

  constructor(
    private readonly owner: YalqenWindow,
    private readonly app: Pick<AppContext, 'agentConnection' | 'chatPreferences' | 'releaseAgentConnection'>,
    private readonly host: ProjectHost,
  ) {}

  initialize(): void {
    this.activeProjectId = this.addProject().id;
  }

  dispose(): void {
    for (const project of this.agentProjects) {
      project.dispose();
      this.app.releaseAgentConnection(project);
    }
  }

  retainTabs(): void {
    const ids = this.owner.tabs.tabIds;
    for (const project of this.agentProjects) project.retainTabs(ids);
  }

  state() {
    const project = this.agentProject;
    return {
      agentSession: project.session.state(),
      agentChat: project.chat.state(),
      agentProviders: this.agentProviders,
      projectRun: project.runner.state(),
      agentProjects: this.agentProjects.map((item) => item.summary()),
      agentProjectId: this.activeProjectId,
      agentConversationId: project.conversationId,
      agentBackgroundChats: project.backgroundChats(),
    };
  }

  bindActiveTab(): void {
    if (this.agentProject.directory)
      this.projectTabs.bind(this.owner.tabs.snapshotFor(), this.activeProjectId, this.owner.isDeveloper);
  }

  refreshProviders(): void {
    void this.agentProject.chat.refreshModels();
    void availableProviders().then((providers) => {
      if (providers.length === this.agentProviders.length) return;
      this.agentProviders = providers;
      this.owner.pushState();
    });
  }

  async selectAgentDirectory(): Promise<ReturnType<AgentSession['state']>> {
    if ((this.owner.isPrivate && !this.owner.isDeveloper) || this.selectingAgentDirectory)
      return this.agentProject.session.state();
    this.selectingAgentDirectory = true;
    const project = this.agentProject;
    const tabId = this.owner.tabs.activeTabId;
    try {
      const result = await dialog.showOpenDialog(this.owner.window, {
        title: t('agentPanel.chooseProject'),
        defaultPath: this.agentProject.session.state().directory ?? app.getPath('documents'),
        properties: ['openDirectory'],
      });
      const directory = result.filePaths[0];
      if (this.owner.window.isDestroyed() || result.canceled || !directory || this.agentProject !== project) {
        return this.agentProject.session.state();
      }
      const target = this.projectForDirectory(project, directory);
      if (!target) return this.agentProject.session.state();
      if (target.directory !== directory) {
        this.host.visualComparisons.get(target.id)?.clear();
        void this.host.responsiveScans.get(target.id)?.clear();
        target.selectDirectory(directory);
      }
      this.projectTabs.bind(this.owner.tabs.snapshotFor(tabId), target.id, this.owner.isDeveloper);
      if (target !== project) this.activateAgentProject(target.id);
    } finally {
      this.selectingAgentDirectory = false;
    }
    return this.agentProject.session.state();
  }

  private projectForDirectory(current: AgentProject, directory: string): AgentProject | null {
    if (current.directory === directory) return current;
    const existing = this.agentProjects.find((candidate) => candidate.directory === directory);
    if (existing) return existing;
    if (this.agentProjects.length >= MAX_AGENT_PROJECTS) return null;
    return this.addProject();
  }

  startAgentSession(size: unknown): Promise<ReturnType<AgentSession['state']>> {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return Promise.resolve(this.agentProject.session.state());
    return this.agentProject.session.start(size);
  }

  startProjectRun(): boolean {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return false;
    return this.agentProject.runner.start();
  }

  projectById(id: string): AgentProject | undefined {
    return this.agentProjects.find((project) => project.id === id);
  }

  get agentProject(): AgentProject {
    return this.projectById(this.activeProjectId) ?? this.agentProjects[0];
  }

  projectIncludes(project: AgentProject, url: string): boolean {
    const others = this.agentProjects.filter((other) => other !== project).map((other) => other.origins);
    return projectIncludes(project.origins, others, url);
  }

  private addProject(): AgentProject {
    const isActive = (project: AgentProject) => project.id === this.activeProjectId;
    const project = new AgentProject({
      connect: (target) => this.app.agentConnection(this.owner, target),
      preferences: this.app.chatPreferences,
      onState: this.owner.pushState,
      onOutput: (target, output) => {
        if (isActive(target)) this.host.panelContents()?.send(IpcChannel.agentOutput, output);
      },
      onChatUpdate: (target, serialized) => {
        if (isActive(target)) this.host.panelContents()?.send(IpcChannel.agentChatUpdate, serialized);
      },
      onUrl: (target, url) => {
        const id = this.owner.tabs.open(url, { activate: false });
        this.projectTabs.bind(this.owner.tabs.snapshotFor(id), target.id, this.owner.isDeveloper);
        target.shareConversation(id);
        this.owner.tabs.activate(id);
      },
    });
    this.agentProjects.push(project);
    return project;
  }

  selectAgentProject(id: unknown): boolean {
    if (typeof id !== 'string' || !this.projectById(id)) return false;
    this.projectTabs.bind(this.owner.tabs.snapshotFor(), id, this.owner.isDeveloper);
    this.activateAgentProject(id);
    return true;
  }

  syncAgentProjectWithTab(): void {
    this.closeAbandonedProjects();
    const tab = this.owner.tabs.snapshotFor();
    const id =
      this.projectTabs.projectFor(tab, this.agentProjects, this.owner.isDeveloper) ?? this.folderlessProject().id;
    if (id !== this.activeProjectId) this.activateAgentProject(id);
    else if (this.agentProject.focusTab(tab?.id ?? '')) this.showAgentChat();
  }

  newAgentChat(): void {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return;
    const chat = this.agentProject.chat;
    if (this.agentProject.setAsideChat()) this.showAgentChat();
    else if (!['starting', 'thinking', 'approval'].includes(chat.state().status)) chat.reset(chat.state().id);
  }

  async continueAgentChatInProject(id: unknown): Promise<boolean> {
    if (typeof id !== 'string' || (this.owner.isPrivate && !this.owner.isDeveloper) || this.selectingAgentDirectory)
      return false;
    const source = this.agentProject;
    const chat = source.backgroundChat(id);
    if (!chat) return false;
    this.selectingAgentDirectory = true;
    try {
      const result = await dialog.showOpenDialog(this.owner.window, {
        title: t('backgroundChats.continueIn'),
        defaultPath: source.directory ?? app.getPath('documents'),
        properties: ['openDirectory'],
      });
      const directory = result.filePaths[0];
      if (this.owner.window.isDestroyed() || result.canceled || !directory) return false;
      const target = this.projectForDirectory(source, directory);
      if (!target) return false;
      if (target.directory !== directory) target.selectDirectory(directory);
      const digest = chatDigest(chat.snapshot().messages, {
        user: t('backgroundChats.digestUser'),
        assistant: t('backgroundChats.digestAssistant'),
        omitted: t('backgroundChats.digestOmitted'),
      });
      const text = t('backgroundChats.continuePrompt', {
        from: source.directory ?? t('backgroundChats.noProject'),
        digest,
      });
      const tabId = this.owner.tabs.open(NEW_TAB_URL, { activate: false });
      this.projectTabs.bind(this.owner.tabs.snapshotFor(tabId), target.id, this.owner.isDeveloper);
      const sent = await target.startChat(tabId, text);
      this.owner.tabs.activate(tabId);
      return sent;
    } finally {
      this.selectingAgentDirectory = false;
    }
  }

  showBackgroundAgentChat(id: unknown): boolean {
    if (typeof id !== 'string' || !this.agentProject.showBackgroundChat(id)) return false;
    this.showAgentChat();
    return true;
  }

  openBackgroundAgentChatInTab(id: unknown): boolean {
    if (typeof id !== 'string' || (this.owner.isPrivate && !this.owner.isDeveloper)) return false;
    const project = this.agentProject;
    const tabId = this.owner.tabs.open(NEW_TAB_URL, { activate: false });
    if (!project.moveBackgroundChat(id, tabId)) {
      this.owner.tabs.close(tabId);
      return false;
    }
    if (project.directory)
      this.projectTabs.bind(this.owner.tabs.snapshotFor(tabId), project.id, this.owner.isDeveloper);
    this.owner.tabs.activate(tabId);
    return true;
  }

  dismissBackgroundAgentChat(id: unknown): boolean {
    if (typeof id !== 'string' || !this.agentProject.dismissBackgroundChat(id)) return false;
    this.owner.pushState();
    return true;
  }

  private folderlessProject(): AgentProject {
    return this.agentProjects.find((project) => !project.directory) ?? this.addProject();
  }

  private closeAbandonedProjects(): void {
    for (const id of this.projectTabs.release((tabId) => this.owner.tabs.snapshotFor(tabId) !== null)) {
      const project = this.agentProjects.find((candidate) => candidate.id === id);
      if (project?.directory) this.disposeProject(project);
    }
  }

  private showAgentChat(): void {
    this.host.panelContents()?.send(IpcChannel.agentChatUpdate, JSON.stringify(this.agentProject.chat.snapshot()));
    this.owner.pushState();
  }

  private activateAgentProject(id: string): void {
    if (id !== this.activeProjectId) void this.host.responsiveScans.get(this.activeProjectId)?.cancel();
    this.activeProjectId = id;
    this.agentProject.focusTab(this.owner.tabs.activeTabId ?? '');
    this.showAgentChat();
  }

  closeAgentProject(id: unknown): boolean {
    const project = this.agentProjects.find((candidate) => candidate.id === id);
    if (!project || project.busy || this.agentProjects.length === 1) return false;
    const index = this.agentProjects.indexOf(project);
    this.disposeProject(project);
    if (this.activeProjectId === project.id)
      return this.selectAgentProject(this.agentProjects[Math.min(index, this.agentProjects.length - 1)].id);
    this.owner.pushState();
    return true;
  }

  private disposeProject(project: AgentProject): void {
    this.agentProjects.splice(this.agentProjects.indexOf(project), 1);
    this.projectTabs.removeProject(project.id);
    this.host.forgetMessages(project.id);
    this.host.visualComparisons.get(project.id)?.clear();
    this.host.visualComparisons.delete(project.id);
    void this.host.responsiveScans.get(project.id)?.clear();
    this.host.responsiveScans.delete(project.id);
    project.dispose();
    this.app.releaseAgentConnection(project);
  }

  selectAgentProvider(provider: unknown): boolean {
    if (
      (this.owner.isPrivate && !this.owner.isDeveloper) ||
      !isAgentProvider(provider) ||
      !this.agentProviders.includes(provider) ||
      !this.agentProject.selectProvider(provider)
    )
      return false;
    this.showAgentChat();
    return true;
  }

  searchAgentFiles(query: unknown): Promise<string[]> {
    const directory = this.agentProject.chat.state().directory;
    if (
      (this.owner.isPrivate && !this.owner.isDeveloper) ||
      typeof query !== 'string' ||
      query.length > 200 ||
      !directory
    )
      return Promise.resolve([]);
    return this.projectFiles.search(directory, query);
  }

  async openAgentFile(file: unknown): Promise<boolean> {
    const directory = this.agentProject.chat.state().directory;
    if (
      (this.owner.isPrivate && !this.owner.isDeveloper) ||
      typeof file !== 'string' ||
      !directory ||
      !path.isAbsolute(file)
    )
      return false;
    try {
      const [real, root] = await Promise.all([fs.realpath(file), fs.realpath(directory)]);
      if (!real.startsWith(root + path.sep) || !(await fs.stat(real)).isFile()) return false;
      await openAsText(real);
      return true;
    } catch {
      return false;
    }
  }
}
