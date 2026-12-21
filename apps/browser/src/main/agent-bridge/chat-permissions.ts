import { randomUUID } from 'node:crypto';
import type { CanUseTool, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import type { AgentChatPermission, AgentPermissionMode } from '../../shared/agent.js';
import { FILE_EDIT_TOOLS } from '../../shared/file-change.js';
import { MAX_TEXT, jsonOf } from './chat-transcript.js';

const MAX_QUESTIONS = 4;
const MAX_QUESTION = 4096;
const MAX_OPTIONS = 8;
const MAX_OPTION_LABEL = 512;
const MAX_OPTION_DESCRIPTION = 2048;
const MAX_PERMISSION_TITLE = 4096;
const PERMISSION_MODES: AgentPermissionMode[] = ['default', 'acceptEdits', 'auto', 'plan'];
export const REVIEW_DENIAL =
  'Yalqen is in review-only mode: do not change files. Report the change you would make instead.';

export function isPermissionMode(value: unknown): value is AgentPermissionMode {
  return PERMISSION_MODES.includes(value as AgentPermissionMode);
}

interface PermissionHost {
  disposed(): boolean;
  reviewing(): boolean;
  status(status: 'approval' | 'thinking'): void;
  permissionMode(mode: AgentPermissionMode): void;
}

export class ChatPermissions {
  private readonly permissions = new Map<
    string,
    {
      view: AgentChatPermission;
      input: Record<string, unknown>;
      suggestions: PermissionUpdate[];
      settle(result: PermissionResult): void;
    }
  >();

  constructor(private readonly host: PermissionHost) {}

  snapshot(): AgentChatPermission[] {
    return [...this.permissions.values()].map((permission) => permission.view);
  }

  readonly ask: CanUseTool = (tool, input, { signal, title, decisionReason, suggestions = [] }) => {
    if (this.host.disposed() || signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'Session ended.' });
    if (this.host.reviewing() && FILE_EDIT_TOOLS.includes(tool))
      return Promise.resolve({ behavior: 'deny', message: REVIEW_DENIAL });
    const id = randomUUID();
    const questions: AgentChatPermission['questions'] = [];
    if (tool === 'AskUserQuestion' && Array.isArray(input.questions)) {
      for (const question of input.questions.slice(0, MAX_QUESTIONS)) {
        if (typeof question?.question !== 'string' || !Array.isArray(question.options)) continue;
        questions.push({
          question: question.question.slice(0, MAX_QUESTION),
          multiSelect: question.multiSelect === true,
          options: question.options
            .filter((option: { label?: unknown }) => typeof option?.label === 'string')
            .slice(0, MAX_OPTIONS)
            .map((option: { label: string; description?: string }) => ({
              label: option.label.slice(0, MAX_OPTION_LABEL),
              description:
                typeof option.description === 'string' ? option.description.slice(0, MAX_OPTION_DESCRIPTION) : '',
            })),
        });
      }
    }
    return new Promise((resolve) => {
      const settle = (result: PermissionResult) => {
        if (!this.permissions.delete(id)) return;
        signal.removeEventListener('abort', abort);
        resolve(result);
        if (!this.host.disposed()) this.host.status(this.permissions.size ? 'approval' : 'thinking');
      };
      const abort = () => settle({ behavior: 'deny', message: 'Request cancelled.' });
      this.permissions.set(id, {
        input,
        suggestions,
        settle,
        view: {
          id,
          tool,
          title: (title ?? decisionReason ?? tool).slice(0, MAX_PERMISSION_TITLE),
          input: jsonOf(input),
          plan: tool === 'ExitPlanMode' && typeof input.plan === 'string' ? input.plan.slice(0, MAX_TEXT) : null,
          questions,
          canAlwaysAllow: !questions.length && suggestions.length > 0,
        },
      });
      signal.addEventListener('abort', abort, { once: true });
      this.host.status('approval');
    });
  };

  denyAll(): void {
    for (const request of this.permissions.values())
      request.settle({ behavior: 'deny', message: 'Session interrupted.' });
  }

  respond(requestId: string, allow: boolean, answers: unknown, always: unknown): void {
    const request = this.permissions.get(requestId);
    if (!request) return;
    let updatedInput = request.input;
    if (allow && request.view.questions.length) {
      if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return;
      const selected: Record<string, string> = {};
      for (const question of request.view.questions) {
        const answer = (answers as Record<string, unknown>)[question.question];
        if (typeof answer !== 'string' || !answer.trim() || answer.length > 4096) return;
        selected[question.question] = answer;
      }
      updatedInput = { ...request.input, answers: selected };
    }
    if (!allow) {
      request.settle({ behavior: 'deny', message: 'The user declined this request in Yalqen.' });
      return;
    }
    if (always !== true || !request.view.canAlwaysAllow) {
      request.settle({ behavior: 'allow', updatedInput });
      return;
    }
    const updatedPermissions = request.suggestions.map((update) => ({ ...update, destination: 'session' as const }));
    const mode = updatedPermissions.findLast((update) => update.type === 'setMode');
    if (mode?.type === 'setMode' && isPermissionMode(mode.mode)) this.host.permissionMode(mode.mode);
    request.settle({ behavior: 'allow', updatedInput, updatedPermissions });
  }
}
