import type { AgentChatSettings, AgentChatState, AgentReplyLength, AgentWorkMode } from '../../shared/agent.js';
import { isPermissionMode } from './chat-permissions.js';
import { EFFORTS } from './chat-preferences.js';

const WORK_MODES: AgentWorkMode[] = ['normal', 'verify', 'review', 'design'];
const REPLY_LENGTHS: AgentReplyLength[] = ['short', 'detailed'];

/** The chat with the new settings, or null when one of them is not valid. */
export function withSettings(
  chat: AgentChatState,
  { workMode, replyLength, permissionMode, model, effort }: AgentChatSettings,
): AgentChatState | null {
  const next = { ...chat };
  if (replyLength !== undefined) {
    if (!REPLY_LENGTHS.includes(replyLength)) return null;
    next.replyLength = replyLength;
  }
  if (workMode !== undefined) {
    if (!WORK_MODES.includes(workMode)) return null;
    next.workMode = workMode;
  }
  if (permissionMode !== undefined) {
    if (!isPermissionMode(permissionMode)) return null;
    next.permissionMode = permissionMode;
  }
  if (model !== undefined) {
    if (model !== null && !chat.models.some((entry) => entry.value === model)) return null;
    next.modelChoice = model;
    const efforts = chat.models.find((entry) => entry.value === model)?.efforts;
    if (next.effort && efforts && !efforts.includes(next.effort)) next.effort = null;
  }
  if (effort !== undefined) {
    if (effort !== null && !EFFORTS.includes(effort)) return null;
    next.effort = effort;
  }
  return next;
}
