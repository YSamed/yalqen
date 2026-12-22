import type { AgentChatSnapshot } from './agent';
import { reuse } from './browser-state';

export function reuseChatSnapshot(previous: AgentChatSnapshot, next: AgentChatSnapshot): AgentChatSnapshot {
  const messages = new Map(previous.messages.map((message) => [message.id, message]));
  return {
    ...next,
    messages: next.messages.map((message) => reuse(messages.get(message.id), message)),
    queue: reuse(previous.queue, next.queue),
    permissions: reuse(previous.permissions, next.permissions),
  };
}
