import type { CanUseTool, Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentChatCommand, AgentChatModel, AgentChatState, AgentRewindPreview } from '../../shared/agent.js';
import { FILE_EDIT_TOOLS } from '../../shared/file-change.js';
import type { AgentConnection } from './agent-session.js';
import { REVIEW_DENIAL } from './chat-permissions.js';
import { EFFORTS, MAX_MODELS } from './chat-preferences.js';
import { childEnv, findCommand } from './shell-command.js';
import { READ_ONLY_TOOLS } from './tool-definitions.js';

const MAX_COMMANDS = 200;
const MAX_COMMAND_NAME = 100;
const MAX_COMMAND_DESCRIPTION = 300;
const MAX_COMMAND_HINT = 100;
const MAX_MODEL_LABEL = 200;
const MAX_REWIND_ERROR = 500;
const MAX_REWIND_FILES = 50;
const MAX_PATH = 1024;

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

export function loadSessions(): Promise<SessionStore> {
  return import('@anthropic-ai/claude-agent-sdk');
}

export async function loadClient(): Promise<Client> {
  const { executable, env } = await findCommand('claude');
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  return { query, executable, env };
}

interface SessionSetup {
  provider: Client;
  connection: AgentConnection;
  directory: string;
  chat: Pick<AgentChatState, 'modelChoice' | 'effort' | 'permissionMode'>;
  resume: string | undefined;
  fork: boolean;
  reviewing(): boolean;
  canUseTool: CanUseTool;
}

export function sessionOptions({
  provider,
  connection,
  directory,
  chat,
  resume,
  fork,
  reviewing,
  canUseTool,
}: SessionSetup): Options {
  return {
    cwd: directory,
    pathToClaudeCodeExecutable: provider.executable,
    env: { ...childEnv(provider.env), YALQEN_MCP_URL: connection.url, YALQEN_MCP_TOKEN: connection.token },
    resume,
    model: chat.modelChoice ?? undefined,
    effort: chat.effort ?? undefined,
    allowedTools: READ_ONLY_TOOLS.map((tool) => `mcp__yalqen__${tool}`),
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: ['user', 'project', 'local'],
    permissionMode: chat.permissionMode,
    includePartialMessages: true,
    enableFileCheckpointing: true,
    forkSession: fork || undefined,
    hooks: {
      PreToolUse: [
        {
          matcher: FILE_EDIT_TOOLS.join('|'),
          hooks: [
            async () =>
              reviewing()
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
    canUseTool,
    stderr: () => undefined,
    mcpServers: {
      yalqen: {
        type: 'http',
        url: '${YALQEN_MCP_URL}',
        headers: { Authorization: 'Bearer ${YALQEN_MCP_TOKEN}' },
      },
    },
  };
}

export async function chatModels(client: ChatQuery): Promise<AgentChatModel[]> {
  return (await client.supportedModels()).slice(0, MAX_MODELS).map((model) => ({
    value: model.value.slice(0, MAX_MODEL_LABEL),
    label: (model.displayName || model.value).slice(0, MAX_MODEL_LABEL),
    efforts: (model.supportedEffortLevels ?? []).filter((effort) => EFFORTS.includes(effort)),
  }));
}

export async function chatCommands(client: ChatQuery): Promise<AgentChatCommand[]> {
  return (await client.supportedCommands()).slice(0, MAX_COMMANDS).map((command) => ({
    name: command.name.replace(/^\//, '').slice(0, MAX_COMMAND_NAME),
    description: (command.description ?? '').slice(0, MAX_COMMAND_DESCRIPTION),
    argumentHint: (command.argumentHint ?? '').slice(0, MAX_COMMAND_HINT),
  }));
}

export async function rewindFiles(client: ChatQuery, messageId: string, dryRun: boolean): Promise<AgentRewindPreview> {
  const result = await client.rewindFiles(messageId, { dryRun });
  return {
    canRewind: result.canRewind,
    error: result.error?.slice(0, MAX_REWIND_ERROR) ?? null,
    files: (result.filesChanged ?? []).slice(0, MAX_REWIND_FILES).map((file) => file.slice(0, MAX_PATH)),
    insertions: result.insertions ?? 0,
    deletions: result.deletions ?? 0,
  };
}
