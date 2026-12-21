import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { EMPTY_AGENT_CHAT, normalizeAgentContexts } from '../../shared/agent-panel.js';
import type {
  AgentChatContext,
  AgentChatImage,
  AgentChatSession,
  AgentChatSettings,
  AgentElementRef,
  AgentEpisodePreview,
  AgentProviderId,
  AgentReplyLength,
  AgentRewindPreview,
  AgentWorkMode,
  AgentChatMessage,
  AgentChatSnapshot,
  AgentChatState,
} from '../../shared/agent.js';
import type { AgentConnection } from './agent-session.js';
import { historyMessages, sessionOf } from './chat-history.js';
import { EFFORTS, MAX_MODELS, type ChatPreferences } from './chat-preferences.js';
import { attachedPages, chatPrompt, imagesOf } from './chat-input.js';
import type { PageText } from './page-text.js';
import { MAX_REFERENCES, type ReferenceCapture } from './reference.js';
import { findCommand } from './shell-command.js';
import { READ_ONLY_TOOLS } from './tool-definitions.js';
import { ChatPermissions, isPermissionMode, REVIEW_DENIAL } from './chat-permissions.js';
import { ChatTranscript, MAX_MESSAGES, MAX_TEXT } from './chat-transcript.js';
import { InputStream } from './chat-input-stream.js';
import { FILE_EDIT_TOOLS } from '../../shared/file-change.js';

const MAX_QUEUE = 5;
const MAX_SESSIONS = 50;
const MAX_COMMANDS = 200;
const MAX_COMMAND_NAME = 100;
const MAX_COMMAND_DESCRIPTION = 300;
const MAX_COMMAND_HINT = 100;
const MAX_MODEL_LABEL = 200;
const MAX_REWIND_ERROR = 500;
const MAX_REWIND_FILES = 50;
const MAX_PATH = 1024;
const MAX_REVERT_QUOTE = 200;
const WORK_MODES: AgentWorkMode[] = ['normal', 'verify', 'review', 'design'];
const REPLY_LENGTHS: AgentReplyLength[] = ['short', 'detailed'];
type SystemMessage = Extract<SDKMessage, { type: 'system' }>;
export type ChatQuery = AsyncIterable<SDKMessage> &
  Pick<
    Query,
    | 'interrupt'
    | 'close'
    | 'setPermissionMode'
    | 'setModel'
    | 'applyFlagSettings'
    | 'supportedModels'
    | 'getContextUsage'
    | 'rewindFiles'
    | 'supportedCommands'
  >;
export type Client = {
  query(params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): ChatQuery;
  executable: string;
  env?: NodeJS.ProcessEnv;
};

export type SessionStore = Pick<
  typeof import('@anthropic-ai/claude-agent-sdk'),
  'listSessions' | 'getSessionMessages' | 'deleteSession'
>;

interface AgentChatOptions {
  connect(): Promise<AgentConnection>;
  onState(): void;
  onUpdate(serialized: string): void;
  loadClient?(): Promise<Client>;
  loadSessions?(): Promise<SessionStore>;
  preferences?: { get(): ChatPreferences; set(preferences: Partial<ChatPreferences>): void };
  provider?: AgentProviderId;
  workspace?(): Promise<string>;
}

function loadSessions(): Promise<SessionStore> {
  return import('@anthropic-ai/claude-agent-sdk');
}

async function loadClient(): Promise<Client> {
  const { executable, env } = await findCommand('claude');
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  return { query, executable, env };
}

export class AgentChat {
  private view: AgentChatState;
  private readonly transcript = new ChatTranscript(
    () => this.changed(),
    (error) => this.fail(error),
  );
  private readonly permissions = new ChatPermissions({
    disposed: () => this.disposed,
    reviewing: () => this.turnMode === 'review',
    status: (status) => this.setState({ ...this.view, status }),
    permissionMode: (permissionMode) => this.setState({ ...this.view, permissionMode }),
  });
  private queue: {
    message: AgentChatMessage;
    images: AgentChatImage[];
    pages: Record<string, PageText>;
    references: ReferenceCapture[];
  }[] = [];
  private costBase = 0;
  private modelsLoaded = false;
  private modelsRequested = false;
  private revertNote: string | null = null;
  private forkNext = false;
  private turnMode: AgentWorkMode = 'normal';
  private turnCost = 0;
  private client: ChatQuery | null = null;
  private input: InputStream | null = null;
  private generation = 0;
  private revision = 0;
  private resumeId: string | undefined;
  private updateTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(private readonly options: AgentChatOptions) {
    this.view = { ...EMPTY_AGENT_CHAT, provider: options.provider ?? 'claude' };
    if (this.view.provider === 'claude' && options.preferences)
      this.view = { ...this.view, ...options.preferences.get() };
  }

  state(): AgentChatState {
    return { ...this.view };
  }

  snapshot(messages = this.transcript.messages): AgentChatSnapshot {
    return structuredClone({
      state: this.state(),
      revision: this.revision,
      messages,
      queue: this.queue.map((entry) => entry.message),
      permissions: this.permissions.snapshot(),
    });
  }

  get active(): boolean {
    return this.client !== null || this.view.status === 'starting';
  }

  selectDirectory(directory: string): void {
    if (this.disposed || this.active) return;
    this.reset(this.view.id);
    this.setState({ ...this.preferences(), directory });
  }

  configure(id: unknown, settings: unknown): void {
    if (this.disposed || id !== this.view.id || !settings || typeof settings !== 'object') return;
    const { workMode, replyLength, permissionMode, model, effort } = settings as AgentChatSettings;
    const next = { ...this.view };
    if (replyLength !== undefined) {
      if (!REPLY_LENGTHS.includes(replyLength)) return;
      next.replyLength = replyLength;
    }
    if (workMode !== undefined) {
      if (!WORK_MODES.includes(workMode)) return;
      next.workMode = workMode;
    }
    if (permissionMode !== undefined) {
      if (!isPermissionMode(permissionMode)) return;
      next.permissionMode = permissionMode;
    }
    if (model !== undefined) {
      if (model !== null && !this.view.models.some((entry) => entry.value === model)) return;
      next.modelChoice = model;
      const efforts = this.view.models.find((entry) => entry.value === model)?.efforts;
      if (next.effort && efforts && !efforts.includes(next.effort)) next.effort = null;
    }
    if (effort !== undefined) {
      if (effort !== null && !EFFORTS.includes(effort)) return;
      next.effort = effort;
    }
    const client = this.client;
    const effortChanged = next.effort !== this.view.effort;
    this.setState(next);
    if (model !== undefined || effortChanged)
      this.savePreferences({ modelChoice: next.modelChoice, effort: next.effort });
    if (!client) return;
    const apply = async () => {
      if (permissionMode !== undefined) await client.setPermissionMode(next.permissionMode);
      if (model !== undefined) await client.setModel(next.modelChoice ?? undefined);
      if (effortChanged) await client.applyFlagSettings({ effortLevel: next.effort });
    };
    apply().catch(() => undefined);
  }

  cancelQueued(id: unknown, messageId: unknown): void {
    if (id !== this.view.id || typeof messageId !== 'string') return;
    const length = this.queue.length;
    this.queue = this.queue.filter((entry) => entry.message.id !== messageId);
    if (this.queue.length !== length) this.publish();
  }

  async send(
    id: unknown,
    text: unknown,
    context: AgentChatContext | AgentChatContext[] | null = null,
    elements: AgentElementRef[] = [],
    attachments: {
      episode?: AgentEpisodePreview | null;
      images?: unknown;
      page?: PageText | null;
      pages?: Record<string, PageText>;
      references?: ReferenceCapture[];
    } = {},
  ): Promise<boolean> {
    if (this.disposed || id !== this.view.id || typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT)
      return false;
    const images = imagesOf(attachments.images);
    if (!images) return false;
    const contexts = normalizeAgentContexts(context);
    if (!contexts) return false;
    const pages = attachedPages(contexts, attachments);
    if (!pages) return false;
    const references = structuredClone((attachments.references ?? []).slice(0, MAX_REFERENCES));
    const message: AgentChatMessage = {
      id: randomUUID(),
      role: 'user',
      parts: [{ type: 'text', text: text.trim() }],
      context: contexts[0] ?? null,
      contexts,
      elements: structuredClone(elements),
      episode: structuredClone(attachments.episode ?? null),
      images: images.map((image) => image.thumbnail),
      reverted: false,
      workMode: this.view.workMode,
    };
    if (this.view.status === 'starting') return false;
    if (this.client && ['thinking', 'approval'].includes(this.view.status)) {
      if (this.queue.length >= MAX_QUEUE) return false;
      this.queue.push({ message, images, pages, references });
      this.publish();
      return true;
    }
    if (!this.client) {
      const generation = ++this.generation;
      const current = () => !this.disposed && generation === this.generation;
      this.setState({ ...this.view, id: this.view.id ?? randomUUID(), status: 'starting', error: null });
      const directory = this.view.directory ?? (await this.options.workspace?.().catch(() => null)) ?? null;
      try {
        if (!directory || !(await fs.stat(directory)).isDirectory()) throw new Error('Invalid directory');
      } catch {
        if (current()) this.fail('invalid-directory');
        return false;
      }
      if (!current()) return false;
      let provider: Client;
      try {
        provider = await (this.options.loadClient ?? loadClient)();
      } catch (error) {
        const code = (error as { code?: string | number }).code;
        if (current()) this.fail(code === 'ENOENT' || code === 127 ? 'claude-not-found' : 'start-failed');
        return false;
      }
      if (!current()) return false;
      let connection: AgentConnection;
      try {
        connection = await this.options.connect();
      } catch {
        if (current()) this.fail('connection-failed');
        return false;
      }
      if (!current()) return false;
      this.input = new InputStream();
      const env: NodeJS.ProcessEnv = {
        ...(provider.env ?? process.env),
        YALQEN_MCP_URL: connection.url,
        YALQEN_MCP_TOKEN: connection.token,
      };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ELECTRON_NO_ASAR;
      delete env.CLAUDECODE;
      try {
        this.client = provider.query({
          prompt: this.input,
          options: {
            cwd: directory,
            pathToClaudeCodeExecutable: provider.executable,
            env,
            resume: this.resumeId,
            model: this.view.modelChoice ?? undefined,
            effort: this.view.effort ?? undefined,
            allowedTools: READ_ONLY_TOOLS.map((tool) => `mcp__yalqen__${tool}`),
            systemPrompt: { type: 'preset', preset: 'claude_code' },
            settingSources: ['user', 'project', 'local'],
            permissionMode: this.view.permissionMode,
            includePartialMessages: true,
            enableFileCheckpointing: true,
            forkSession: this.forkNext || undefined,
            hooks: {
              PreToolUse: [
                {
                  matcher: FILE_EDIT_TOOLS.join('|'),
                  hooks: [
                    async () =>
                      this.turnMode === 'review'
                        ? {
                            hookSpecificOutput: {
                              hookEventName: 'PreToolUse',
                              permissionDecision: 'deny',
                              permissionDecisionReason: REVIEW_DENIAL,
                            },
                          }
                        : {},
                  ],
                },
              ],
            },
            canUseTool: (...args) =>
              current()
                ? this.permissions.ask(...args)
                : Promise.resolve({ behavior: 'deny', message: 'Session ended.' }),
            stderr: () => undefined,
            mcpServers: {
              yalqen: {
                type: 'http',
                url: '${YALQEN_MCP_URL}',
                headers: { Authorization: 'Bearer ${YALQEN_MCP_TOKEN}' },
              },
            },
          },
        });
        this.forkNext = false;
        void this.read(this.client, generation);
      } catch {
        this.input.close();
        this.input = null;
        this.fail('start-failed');
        return false;
      }
    }
    this.deliver(message, images, pages, references);
    return true;
  }

  private deliver(
    message: AgentChatMessage,
    images: AgentChatImage[],
    pages: Record<string, PageText>,
    references: ReferenceCapture[] = [],
  ): void {
    const prompt = chatPrompt(message, pages, references, this.revertNote, this.view.replyLength);
    const shots = references.map((reference) => reference.screenshot).filter((shot) => shot !== null);
    this.turnMode = message.workMode;
    this.revertNote = null;
    this.transcript.messages.push(message);
    this.setState({ ...this.view, status: 'thinking', error: null });
    this.input!.push({
      type: 'user',
      uuid: message.id as `${string}-${string}-${string}-${string}-${string}`,
      session_id: this.resumeId ?? '',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content:
          images.length || shots.length
            ? [
                { type: 'text', text: prompt },
                ...images.map((image) => ({
                  type: 'image' as const,
                  source: { type: 'base64' as const, media_type: image.mediaType, data: image.data },
                })),
                ...shots.map((data) => ({
                  type: 'image' as const,
                  source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data },
                })),
              ]
            : prompt,
      },
    });
    this.publish();
  }

  async interrupt(id: unknown): Promise<void> {
    if (id !== this.view.id || !['starting', 'thinking', 'approval'].includes(this.view.status)) return;
    this.queue = [];
    this.permissions.denyAll();
    if (!this.client) {
      this.stop();
      return;
    }
    const client = this.client;
    try {
      await client.interrupt();
    } catch {
      if (this.client === client) this.stop();
    }
  }

  respond(id: unknown, requestId: unknown, allow: unknown, answers: unknown, always: unknown = false): void {
    if (id !== this.view.id || typeof requestId !== 'string' || typeof allow !== 'boolean') return;
    this.permissions.respond(requestId, allow, answers, always);
  }

  async rewind(id: unknown, messageId: unknown, dryRun: unknown): Promise<AgentRewindPreview | null> {
    if (this.disposed || id !== this.view.id || typeof messageId !== 'string' || typeof dryRun !== 'boolean')
      return null;
    const client = this.client;
    const message = this.transcript.messages.find((entry) => entry.id === messageId && entry.role === 'user');
    if (!client || !message || this.view.status !== 'ready') return null;
    let preview: AgentRewindPreview;
    try {
      const result = await client.rewindFiles(messageId, { dryRun });
      preview = {
        canRewind: result.canRewind,
        error: result.error?.slice(0, MAX_REWIND_ERROR) ?? null,
        files: (result.filesChanged ?? []).slice(0, MAX_REWIND_FILES).map((file) => file.slice(0, MAX_PATH)),
        insertions: result.insertions ?? 0,
        deletions: result.deletions ?? 0,
      };
    } catch {
      return { canRewind: false, error: null, files: [], insertions: 0, deletions: 0 };
    }
    if (!dryRun && preview.canRewind && client === this.client) {
      message.reverted = true;
      this.revertNote = `[The user reverted the files you changed since their message "${(message.parts[0]?.type === 'text' ? message.parts[0].text : '').slice(0, MAX_REVERT_QUOTE)}". Files on disk are back to their state before it; read them again before editing.]\n\n`;
      this.publish();
    }
    return preview;
  }

  async history(): Promise<AgentChatSession[]> {
    const directory = this.view.directory;
    if (this.disposed || !directory) return [];
    try {
      const { listSessions } = await (this.options.loadSessions ?? loadSessions)();
      return (await listSessions({ dir: directory, limit: MAX_SESSIONS })).map(sessionOf);
    } catch {
      return [];
    }
  }

  async delete(sessionId: unknown): Promise<boolean> {
    const directory = this.view.directory;
    const busy = ['starting', 'thinking', 'approval'].includes(this.view.status);
    const current = sessionId === this.resumeId;
    if (this.disposed || !directory || typeof sessionId !== 'string' || !/^[\w-]{1,100}$/.test(sessionId)) return false;
    if (current && busy) return false;
    try {
      const { deleteSession } = await (this.options.loadSessions ?? loadSessions)();
      await deleteSession(sessionId, { dir: directory });
    } catch {
      return false;
    }
    if (current && sessionId === this.resumeId) this.reset(this.view.id);
    return true;
  }

  async open(sessionId: unknown, fork: unknown): Promise<boolean> {
    const directory = this.view.directory;
    const busy = () => ['starting', 'thinking', 'approval'].includes(this.view.status);
    if (
      this.disposed ||
      !directory ||
      busy() ||
      typeof fork !== 'boolean' ||
      typeof sessionId !== 'string' ||
      !/^[\w-]{1,100}$/.test(sessionId)
    )
      return false;
    let messages: AgentChatMessage[];
    try {
      const { getSessionMessages } = await (this.options.loadSessions ?? loadSessions)();
      messages = historyMessages(await getSessionMessages(sessionId, { dir: directory }), MAX_MESSAGES);
    } catch {
      return false;
    }
    if (this.disposed || directory !== this.view.directory || busy()) return false;
    this.reset(this.view.id);
    this.transcript.messages = messages;
    this.resumeId = sessionId;
    this.forkNext = fork;
    this.publish();
    return true;
  }

  signedOut(): void {
    if (this.client) this.stop();
    this.fail('authentication-required');
  }

  signedIn(): void {
    if (this.view.error === 'authentication-required') this.setState({ ...this.view, status: 'stopped', error: null });
  }

  reset(id: unknown): void {
    if (id !== this.view.id) return;
    this.stop();
    this.transcript.messages = [];
    this.revertNote = null;
    this.forkNext = false;
    this.resumeId = undefined;
    this.costBase = 0;
    this.turnCost = 0;
    this.transcript.resetStream();
    this.setState({ ...this.preferences(), directory: this.view.directory });
  }

  private preferences(): AgentChatState {
    const { provider, replyLength, modelChoice, effort, permissionMode, models, commands } = this.view;
    return { ...EMPTY_AGENT_CHAT, provider, replyLength, modelChoice, effort, permissionMode, models, commands };
  }

  async refreshModels(): Promise<void> {
    if (this.view.provider !== 'claude' || this.modelsLoaded || this.modelsRequested || this.client) return;
    this.modelsRequested = true;
    let client: ChatQuery | null = null;
    const input = new InputStream();
    try {
      const provider = await (this.options.loadClient ?? loadClient)();
      if (this.disposed || this.modelsLoaded) return;
      const env: NodeJS.ProcessEnv = { ...(provider.env ?? process.env) };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.ELECTRON_NO_ASAR;
      delete env.CLAUDECODE;
      client = provider.query({
        prompt: input,
        options: {
          pathToClaudeCodeExecutable: provider.executable,
          env,
          settingSources: ['user'],
          stderr: () => undefined,
        },
      });
      await this.loadModels(client, this.generation);
    } catch {
    } finally {
      input.close();
      client?.close();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    if (this.updateTimer) clearTimeout(this.updateTimer);
    this.updateTimer = null;
    this.transcript.messages = [];
    this.queue = [];
  }

  private stop(): void {
    ++this.generation;
    this.queue = [];
    this.costBase += this.turnCost;
    this.turnCost = 0;
    this.permissions.denyAll();
    const client = this.client;
    this.client = null;
    this.input?.close();
    this.input = null;
    client?.close();
    this.transcript.stopTools();
    this.setState({ ...this.view, status: 'stopped' });
  }

  private async read(client: ChatQuery, generation: number): Promise<void> {
    try {
      for await (const message of client) {
        if (this.disposed || generation !== this.generation) return;
        this.receive(message, client, generation);
      }
      if (!this.disposed && generation === this.generation) this.stop();
    } catch {
      if (!this.disposed && generation === this.generation) {
        this.stop();
        this.fail('request-failed');
      }
    }
  }

  private receive(message: SDKMessage, client: ChatQuery, generation: number): void {
    if ('parent_tool_use_id' in message && message.parent_tool_use_id) {
      if (message.type === 'assistant') this.transcript.addSteps(message.parent_tool_use_id, message.message.content);
      return;
    }
    if (message.type === 'system') this.receiveSystem(message, client, generation);
    else if (message.type === 'stream_event') this.transcript.stream(message);
    else if (message.type === 'assistant') this.transcript.receiveAssistant(message);
    else if (message.type === 'user') this.transcript.receiveToolResults(message);
    else if (message.type === 'result') this.finishTurn(message, client, generation);
  }

  private receiveSystem(message: SystemMessage, client: ChatQuery, generation: number): void {
    if (
      message.subtype === 'task_started' ||
      message.subtype === 'task_progress' ||
      message.subtype === 'task_notification'
    )
      this.transcript.updateTask(message);
    else if (message.subtype === 'init') {
      this.resumeId = message.session_id;
      this.setState({
        ...this.view,
        model: message.model,
        permissionMode: isPermissionMode(message.permissionMode) ? message.permissionMode : this.view.permissionMode,
      });
      if (!this.modelsLoaded) void this.loadModels(client, generation);
      if (!this.view.commands.length) void this.loadCommands(client, generation);
    } else if (message.subtype === 'status') {
      if (isPermissionMode(message.permissionMode) && message.permissionMode !== this.view.permissionMode)
        this.setState({ ...this.view, permissionMode: message.permissionMode });
    }
  }

  private finishTurn(message: Extract<SDKMessage, { type: 'result' }>, client: ChatQuery, generation: number): void {
    this.transcript.appendResult(message);
    this.permissions.denyAll();
    this.turnCost = message.total_cost_usd;
    this.view = { ...this.view, usage: { ...this.usage(), cost: this.costBase + this.turnCost } };
    void this.loadContextUsage(client, generation);
    if (message.is_error) {
      this.queue = [];
      this.fail(this.view.error ?? 'request-failed');
    } else {
      const next = this.queue.shift();
      if (next) this.deliver(next.message, next.images, next.pages, next.references);
      else this.setState({ ...this.view, status: 'ready', error: null });
    }
  }

  private usage(): NonNullable<AgentChatState['usage']> {
    return this.view.usage ?? { cost: this.costBase, contextTokens: null, contextLimit: null };
  }

  private async loadModels(client: ChatQuery, generation: number): Promise<void> {
    try {
      const models = (await client.supportedModels()).slice(0, MAX_MODELS).map((model) => ({
        value: model.value.slice(0, MAX_MODEL_LABEL),
        label: (model.displayName || model.value).slice(0, MAX_MODEL_LABEL),
        efforts: (model.supportedEffortLevels ?? []).filter((effort) => EFFORTS.includes(effort)),
      }));
      if (this.disposed || generation !== this.generation) return;
      this.modelsLoaded = true;
      this.setState({ ...this.view, models });
      this.savePreferences({ models });
    } catch {}
  }

  private savePreferences(preferences: Partial<ChatPreferences>): void {
    if (this.view.provider === 'claude') this.options.preferences?.set(preferences);
  }

  private async loadCommands(client: ChatQuery, generation: number): Promise<void> {
    try {
      const commands = (await client.supportedCommands()).slice(0, MAX_COMMANDS).map((command) => ({
        name: command.name.replace(/^\//, '').slice(0, MAX_COMMAND_NAME),
        description: (command.description ?? '').slice(0, MAX_COMMAND_DESCRIPTION),
        argumentHint: (command.argumentHint ?? '').slice(0, MAX_COMMAND_HINT),
      }));
      if (!this.disposed && generation === this.generation) this.setState({ ...this.view, commands });
    } catch {}
  }

  private async loadContextUsage(client: ChatQuery, generation: number): Promise<void> {
    try {
      const { totalTokens, maxTokens } = await client.getContextUsage({ detail: 'summary' });
      if (this.disposed || generation !== this.generation) return;
      this.setState({ ...this.view, usage: { ...this.usage(), contextTokens: totalTokens, contextLimit: maxTokens } });
    } catch {}
  }

  private fail(error: AgentChatState['error']): void {
    this.setState({ ...this.view, status: 'error', error });
  }

  private setState(state: AgentChatState): void {
    this.view = state;
    if (!this.disposed) this.options.onState();
    this.publish();
  }

  private changed(): void {
    if (!this.disposed) this.updateTimer ??= setTimeout(() => this.publish(), 32);
  }

  private publish(): void {
    if (this.updateTimer) clearTimeout(this.updateTimer);
    this.updateTimer = null;
    if (this.disposed) return;
    const messages = this.transcript.serialize();
    ++this.revision;
    const { messages: _messages, ...rest } = this.snapshot([]);
    this.options.onUpdate(`${JSON.stringify(rest).slice(0, -1)},"messages":${messages}}`);
  }
}
