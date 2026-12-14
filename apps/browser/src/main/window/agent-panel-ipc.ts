import { IpcChannel } from '../../shared/types.js';
import type { YalqenWindow } from './window.js';
import { senderWindow, type IpcEvent, type IpcRegistrar } from './window-ipc.js';

// Agent calls only count from the panel's own top frame, never from a page or frame embedded in it.
export const agentSenderWindow = (windows: readonly YalqenWindow[], event: IpcEvent) =>
  event.senderFrame === event.sender.mainFrame ? senderWindow(windows, event) : undefined;

export function registerAgentPanelIpc(ipc: IpcRegistrar, windows: readonly YalqenWindow[]): void {
  const agentWindow = (event: IpcEvent) => agentSenderWindow(windows, event);
  ipc.handle(
    IpcChannel.agentDraft,
    (event, projectId: string, id: string) => agentWindow(event)?.projectById(projectId)?.draftFor(id) ?? null,
  );
  ipc.on(IpcChannel.agentDraftUpdate, (event, projectId: string, id: string, patch) => {
    agentWindow(event)?.projectById(projectId)?.updateDraft(id, patch);
  });
  ipc.handle(IpcChannel.agentSnapshot, (event) => agentWindow(event)?.agentSession.snapshot() ?? null);
  ipc.handle(IpcChannel.agentSelectDirectory, (event) => agentWindow(event)?.selectAgentDirectory() ?? null);
  ipc.handle(IpcChannel.agentStart, (event, size: unknown) => agentWindow(event)?.startAgentSession(size) ?? null);
  ipc.handle(IpcChannel.agentStop, (event, id: unknown) => agentWindow(event)?.agentSession.stop(id));
  ipc.on(IpcChannel.agentInput, (event, id: unknown, data: unknown) =>
    agentWindow(event)?.agentSession.write(id, data),
  );
  ipc.on(IpcChannel.agentResize, (event, id: unknown, size: unknown) =>
    agentWindow(event)?.agentSession.resize(id, size),
  );
  ipc.handle(IpcChannel.agentElementRemove, (event, id: unknown) => agentWindow(event)?.removeAgentElement(id));
  ipc.handle(
    IpcChannel.agentElementHighlight,
    (event, id: unknown) => agentWindow(event)?.highlightAgentElement(id) ?? false,
  );
  ipc.handle(IpcChannel.projectRunStart, (event) => agentWindow(event)?.startProjectRun() ?? false);
  ipc.handle(IpcChannel.projectRunStop, (event) => agentWindow(event)?.projectRunner.stop());
  ipc.handle(IpcChannel.agentChatSnapshot, (event) => agentWindow(event)?.agentChat.snapshot() ?? null);
  ipc.handle(IpcChannel.visualComparisonGet, (event) => agentWindow(event)?.getVisualComparison() ?? null);
  ipc.handle(IpcChannel.visualComparisonCapture, (event, stage: unknown, tabId: unknown) => {
    const window = agentWindow(event);
    if (!window) throw new Error('visual-comparison:unavailable');
    return window.captureVisualComparison(stage, tabId);
  });
  ipc.handle(IpcChannel.visualComparisonClear, (event) => agentWindow(event)?.clearVisualComparison());
  ipc.handle(IpcChannel.visualComparisonReview, (event) => agentWindow(event)?.getVisualComparisonReview() ?? null);
  ipc.handle(IpcChannel.responsiveScanGet, (event) => agentWindow(event)?.getResponsiveScan() ?? null);
  ipc.handle(IpcChannel.responsiveScanRun, (event, tabId: unknown) => {
    const window = agentWindow(event);
    if (!window) throw new Error('responsive-scan:unavailable');
    return window.runResponsiveScan(tabId);
  });
  ipc.handle(IpcChannel.responsiveScanCancel, (event) => agentWindow(event)?.cancelResponsiveScan());
  ipc.handle(IpcChannel.responsiveScanClear, (event) => agentWindow(event)?.clearResponsiveScan());
  ipc.handle(IpcChannel.responsiveScanReview, (event) => agentWindow(event)?.getResponsiveScanReview() ?? null);
  ipc.handle(
    IpcChannel.agentChatSend,
    (event, id: unknown, text: unknown, tabIds: unknown, images: unknown) =>
      agentWindow(event)?.sendAgentChat(id, text, tabIds, images) ?? false,
  );
  ipc.handle(IpcChannel.agentChatFix, (event, tabId: unknown) => agentWindow(event)?.fixAgentEpisode(tabId) ?? false);
  ipc.handle(IpcChannel.agentChatInterrupt, (event, id: unknown) => agentWindow(event)?.agentChat.interrupt(id));
  ipc.handle(IpcChannel.agentChatSignIn, (event) => agentWindow(event)?.signInAgent() ?? false);
  ipc.handle(IpcChannel.agentChatSignOut, (event) => agentWindow(event)?.signOutAgent() ?? false);
  ipc.handle(IpcChannel.agentChatNew, (event) => agentWindow(event)?.newAgentChat());
  ipc.handle(
    IpcChannel.agentChatShowBackground,
    (event, id: unknown) => agentWindow(event)?.showBackgroundAgentChat(id) ?? false,
  );
  ipc.handle(
    IpcChannel.agentChatDismissBackground,
    (event, id: unknown) => agentWindow(event)?.dismissBackgroundAgentChat(id) ?? false,
  );
  ipc.handle(
    IpcChannel.agentChatOpenBackground,
    (event, id: unknown) => agentWindow(event)?.openBackgroundAgentChatInTab(id) ?? false,
  );
  ipc.handle(
    IpcChannel.agentChatContinueBackground,
    (event, id: unknown) => agentWindow(event)?.continueAgentChatInProject(id) ?? false,
  );
  ipc.handle(
    IpcChannel.agentChatPermission,
    (event, id: unknown, requestId: unknown, allow: unknown, answers: unknown, always: unknown) =>
      agentWindow(event)?.agentChat.respond(id, requestId, allow, answers, always),
  );
  ipc.handle(IpcChannel.agentChatConfigure, (event, id: unknown, settings: unknown) =>
    agentWindow(event)?.agentChat.configure(id, settings),
  );
  ipc.handle(
    IpcChannel.agentChatRewind,
    (event, id: unknown, messageId: unknown, dryRun: unknown) =>
      agentWindow(event)?.agentChat.rewind(id, messageId, dryRun) ?? null,
  );
  ipc.handle(IpcChannel.agentChatHistory, (event) => agentWindow(event)?.agentChat.history() ?? []);
  ipc.handle(
    IpcChannel.agentChatOpen,
    (event, sessionId: unknown, fork: unknown) => agentWindow(event)?.agentChat.open(sessionId, fork) ?? false,
  );
  ipc.handle(
    IpcChannel.agentChatDelete,
    (event, sessionId: unknown) => agentWindow(event)?.agentChat.delete(sessionId) ?? false,
  );
  ipc.handle(
    IpcChannel.agentChatProvider,
    (event, provider: unknown) => agentWindow(event)?.selectAgentProvider(provider) ?? false,
  );
  ipc.handle(IpcChannel.agentChatFiles, (event, query: unknown) => agentWindow(event)?.searchAgentFiles(query) ?? []);
  ipc.handle(IpcChannel.agentChatOpenFile, (event, path: unknown) => agentWindow(event)?.openAgentFile(path) ?? false);
  ipc.handle(IpcChannel.agentChatCancelQueued, (event, id: unknown, messageId: unknown) =>
    agentWindow(event)?.agentChat.cancelQueued(id, messageId),
  );
}
