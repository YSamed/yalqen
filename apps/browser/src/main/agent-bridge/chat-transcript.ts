import { randomUUID } from 'node:crypto';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentChatMessage, AgentChatPart, AgentChatState } from '../../shared/agent.js';
import { verificationResult } from '../../shared/verification-result.js';

export const MAX_TEXT = 64 * 1024;
export const MAX_MESSAGES = 120;
const MAX_HISTORY = 1024 * 1024;
const MAX_TASK_DESCRIPTION = 500;
const MAX_TASK_SUMMARY = 2000;
const MAX_STEP_LINE = 160;
const VERIFYING_TOOLS = new Set(['mcp__yalqen__replay_episode', 'mcp__yalqen__run_flow', 'run_flow', 'replay_episode']);
const MAX_STEPS = 30;
const STEP_FIELDS = ['file_path', 'notebook_path', 'path', 'pattern', 'command', 'url', 'query', 'description'];
type SystemMessage = Extract<SDKMessage, { type: 'system' }>;
type TaskMessage = Extract<SystemMessage, { subtype: 'task_started' | 'task_progress' | 'task_notification' }>;

function textOf(content: unknown): string {
  if (typeof content === 'string') return content.slice(0, MAX_TEXT);
  if (!Array.isArray(content)) return '';
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .slice(0, MAX_TEXT);
}

export function jsonOf(input: unknown): string {
  return JSON.stringify(input, null, 2)?.slice(0, MAX_TEXT) ?? '';
}

function stepOf(name: string, input: unknown): string {
  const values = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const detail = STEP_FIELDS.map((field) => values[field]).find((value) => typeof value === 'string');
  const line = `${name.replace(/^mcp__yalqen__/, 'Yalqen · ')}${detail ? ` ${String(detail).split('\n')[0]}` : ''}`;
  return line.length > MAX_STEP_LINE ? `${line.slice(0, MAX_STEP_LINE - 1)}…` : line;
}

export class ChatTranscript {
  messages: AgentChatMessage[] = [];
  private streamId: string | null = null;
  private streamParts = new Map<number, AgentChatPart>();
  private toolInput = new Map<number, string>();

  constructor(
    private readonly changed: () => void,
    private readonly fail: (error: AgentChatState['error']) => void,
  ) {}

  resetStream(): void {
    this.streamId = null;
    this.streamParts.clear();
    this.toolInput.clear();
  }

  stopTools(): void {
    for (const message of this.messages)
      for (const part of message.parts) if (part.type === 'tool' && part.status === 'running') part.status = 'stopped';
  }

  appendResult(message: Extract<SDKMessage, { type: 'result' }>): void {
    const lastUser = this.messages.findLastIndex((entry) => entry.role === 'user');
    if (
      message.subtype === 'success' &&
      message.result &&
      !this.messages.slice(lastUser + 1).some((entry) => entry.parts.some((part) => part.type === 'text' && part.text))
    ) {
      this.assistant(randomUUID()).parts.push({ type: 'text', text: message.result.slice(0, MAX_TEXT) });
    }
  }

  serialize(): string {
    let messages = JSON.stringify(this.messages);
    if (this.messages.length > MAX_MESSAGES || messages.length > MAX_HISTORY) {
      let length = messages.length;
      while (this.messages.length > MAX_MESSAGES || (length > MAX_HISTORY && this.messages.length > 2))
        length -= JSON.stringify(this.messages.shift()!).length;
      messages = JSON.stringify(this.messages);
    }
    return messages;
  }

  updateTask(message: TaskMessage): void {
    const part = message.tool_use_id ? this.toolPart(message.tool_use_id) : undefined;
    if (!part) return;
    const task = part.task ?? { description: '', status: 'running', toolUses: 0, summary: null };
    if (message.subtype === 'task_notification')
      part.task = {
        ...task,
        status: message.status,
        toolUses: message.usage?.tool_uses ?? task.toolUses,
        summary: message.summary?.slice(0, MAX_TASK_SUMMARY) || task.summary,
      };
    else
      part.task = {
        ...task,
        description: message.description.slice(0, MAX_TASK_DESCRIPTION),
        toolUses: message.subtype === 'task_progress' ? message.usage.tool_uses : task.toolUses,
        summary:
          (message.subtype === 'task_progress' ? message.summary?.slice(0, MAX_TASK_SUMMARY) : undefined) ??
          task.summary,
      };
    this.changed();
  }

  receiveAssistant(message: Extract<SDKMessage, { type: 'assistant' }>): void {
    const entry = this.assistant(message.message.id);
    for (const block of message.message.content) {
      if (block.type === 'text') this.addText(entry, block.text);
      else if (block.type === 'tool_use') this.addToolUse(entry, block.id, block.name, block.input);
    }
    if (message.error)
      this.fail(message.error === 'authentication_failed' ? 'authentication-required' : 'request-failed');
    this.changed();
  }

  private addText(entry: AgentChatMessage, text: string): void {
    const existing = entry.parts.findLast((part) => part.type === 'text' && text.startsWith(part.text));
    if (existing?.type === 'text') existing.text = text.slice(0, MAX_TEXT);
    else entry.parts.push({ type: 'text', text: text.slice(0, MAX_TEXT) });
  }

  private addToolUse(entry: AgentChatMessage, id: string, name: string, input: unknown): void {
    const existing = entry.parts.find((part) => part.type === 'tool' && part.id === id);
    if (existing?.type === 'tool') existing.input = jsonOf(input);
    else
      entry.parts.push({
        type: 'tool',
        id,
        name,
        input: jsonOf(input),
        output: '',
        status: 'running',
        verification: null,
        task: null,
        steps: [],
      });
  }

  receiveToolResults(message: Extract<SDKMessage, { type: 'user' }>): void {
    if (!Array.isArray(message.message.content)) return;
    for (const block of message.message.content)
      if (block.type === 'tool_result')
        this.settleTool(block.tool_use_id, textOf(block.content), block.is_error === true);
    this.changed();
  }

  private settleTool(id: string, output: string, failed: boolean): void {
    for (const entry of this.messages)
      for (const part of entry.parts) {
        if (part.type !== 'tool' || part.id !== id) continue;
        part.output = output;
        part.status = failed ? 'error' : 'done';
        if (VERIFYING_TOOLS.has(part.name) && !failed) part.verification = verificationResult(part.output);
      }
  }

  private toolPart(id: string): Extract<AgentChatPart, { type: 'tool' }> | undefined {
    for (let index = this.messages.length - 1; index >= 0; index--)
      for (const part of this.messages[index].parts) if (part.type === 'tool' && part.id === id) return part;
    return undefined;
  }

  addSteps(parentId: string, content: unknown): void {
    const part = this.toolPart(parentId);
    if (!part || !Array.isArray(content)) return;
    for (const block of content)
      if (block?.type === 'tool_use' && typeof block.name === 'string')
        part.steps.push(stepOf(block.name, block.input));
    part.steps = part.steps.slice(-MAX_STEPS);
    this.changed();
  }

  private assistant(id: string): AgentChatMessage {
    let entry = this.messages.find((message) => message.id === id && message.role === 'assistant');
    if (!entry) {
      entry = {
        id,
        role: 'assistant',
        parts: [],
        context: null,
        contexts: [],
        elements: [],
        episode: null,
        images: [],
        reverted: false,
        workMode: 'normal',
      };
      this.messages.push(entry);
    }
    return entry;
  }

  stream(message: Extract<SDKMessage, { type: 'stream_event' }>): void {
    const event = message.event;
    if (event.type === 'message_start') {
      this.streamId = event.message.id;
      this.streamParts.clear();
      this.toolInput.clear();
    } else if (event.type === 'content_block_start' && this.streamId) {
      const block = event.content_block;
      let part: AgentChatPart | undefined;
      if (block.type === 'text') part = { type: 'text', text: block.text };
      else if (block.type === 'tool_use')
        part = {
          type: 'tool',
          id: block.id,
          name: block.name,
          input: jsonOf(block.input),
          output: '',
          status: 'running',
          verification: null,
          task: null,
          steps: [],
        };
      if (part) {
        this.assistant(this.streamId).parts.push(part);
        this.streamParts.set(event.index, part);
      }
    } else if (event.type === 'content_block_delta') {
      const part = this.streamParts.get(event.index);
      if (part?.type === 'text' && event.delta.type === 'text_delta')
        part.text = (part.text + event.delta.text).slice(0, MAX_TEXT);
      else if (part?.type === 'tool' && event.delta.type === 'input_json_delta') {
        const input = ((this.toolInput.get(event.index) ?? '') + event.delta.partial_json).slice(0, MAX_TEXT);
        this.toolInput.set(event.index, input);
        part.input = input;
      }
    }
    this.changed();
  }
}
