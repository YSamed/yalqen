import { app } from 'electron';
import type { Cipher } from '../privacy/passwords.js';
import type { AppContext, YalqenWindow } from '../window/window.js';
import type { SettingsStore } from './settings.js';
import { broadcastAgentBridge } from './settings-page.js';
import type { AgentBridgeView } from '../../shared/agent.js';
import { registerAgentBridgeIpc } from '../agent-bridge/agent-ipc.js';
import { AgentBridge, mcpUrl, setupSnippet } from '../agent-bridge/bridge.js';
import type { BridgeHost } from '../agent-bridge/tools.js';
import type { AgentProject } from '../agent-bridge/agent-project.js';
import {
  DEFAULT_TARGETS,
  connectionStates,
  repairConnections,
  type McpEndpoint,
} from '../agent-bridge/agent-connections.js';
import { ActionRunner } from '../agent-bridge/action-runner.js';
import { generateToken, tokenMatches } from '../agent-bridge/auth.js';
import { createElectronHost } from '../agent-bridge/electron-host.js';
import { isInScope } from '../agent-bridge/tab-scope.js';
import { parseOtlpTraces } from '../agent-bridge/tracing.js';
import { AgentTokenStore } from '../agent-bridge/token-store.js';

interface ConnectionOptions {
  userData: string;
  cipher: Cipher;
  settings: Pick<SettingsStore, 'get'>;
  windows: readonly YalqenWindow[];
  eachWindow(run: (window: YalqenWindow) => void): void;
  focusedFirst(): readonly YalqenWindow[];
  updateSettings(patch: unknown): void;
}

export function installAgentConnections({
  userData,
  cipher,
  settings,
  windows,
  eachWindow,
  focusedFirst,
  updateSettings,
}: ConnectionOptions) {
  const agentTokens = new AgentTokenStore(userData, cipher);
  const projectAgents = new Map<AgentProject, { token: string; host: BridgeHost }>();
  const projectAgent = (window: YalqenWindow, project: AgentProject) => {
    let agent = projectAgents.get(project);
    if (!agent) {
      const host = createElectronHost(
        () => [window.tabs],
        agentActions,
        (url) => window.projectIncludes(project, url),
      );
      agent = { token: generateToken(), host };
      projectAgents.set(project, agent);
    }
    return agent;
  };
  const agentActions = new ActionRunner({
    policy: () => settings.get().agentActions,
    windows: () => focusedFirst().map((window) => window.agentActionWindow()),
    inScope: (url) => isInScope({ url, isPrivate: false }, settings.get().agentOrigins),
  });
  const agentBridge = new AgentBridge({
    enabled: () => settings.get().agentBridge,
    host: createElectronHost(() => focusedFirst().map((window) => window.tabs), agentActions),
    token: () => agentTokens.get(),
    scopedHost: (token) => [...projectAgents.values()].find((agent) => tokenMatches(token, agent.token))?.host ?? null,
    version: app.getVersion(),
    onChange: () => {
      eachWindow((window) => window.tabs.syncAgent());
      broadcastAgentBridge(agentView());
      repairAgentConnections();
    },
    onTraces: (body) => {
      if (!settings.get().agentTracing) return;
      const spans = parseOtlpTraces(body);
      eachWindow((window) => {
        for (const tab of window.tabs.observedTabs()) tab.agent?.addSpans(spans);
      });
    },
  });
  const mcpEndpoint = (): McpEndpoint | null => {
    const port = agentBridge.port;
    return port ? { url: mcpUrl(port), token: agentTokens.get() } : null;
  };
  let connectionsRevision = 0;
  const connectionsChanged = () => {
    connectionsRevision++;
    broadcastAgentBridge(agentView());
  };
  let repairedFor = '';
  const repairAgentConnections = () => {
    const endpoint = mcpEndpoint();
    const key = endpoint ? `${endpoint.url} ${endpoint.token}` : '';
    if (!endpoint || key === repairedFor) return;
    repairedFor = key;
    void repairConnections(endpoint).then(
      (repaired) => repaired.length > 0 && connectionsChanged(),
      () => undefined,
    );
  };
  const agentView = (): AgentBridgeView => {
    const status = agentBridge.status();
    const port = status.port;
    return {
      ...status,
      url: port ? mcpUrl(port) : null,
      claudeCommand: port ? setupSnippet('claude', port, '<token>') : null,
      codexConfig: port ? setupSnippet('codex', port, '<token>') : null,
      otelConfig: port ? setupSnippet('otel', port, '<token>') : null,
      observedTabs: windows.reduce((count, window) => count + window.tabs.observedTabs().length, 0),
      connectionsRevision,
    };
  };
  registerAgentBridgeIpc({
    view: agentView,
    snippet: (kind) => agentBridge.snippet(kind),
    regenerateToken: () => {
      agentTokens.regenerate();
      broadcastAgentBridge(agentView());
      repairAgentConnections();
    },
    connections: async () => {
      const endpoint = mcpEndpoint();
      return endpoint ? connectionStates(endpoint) : null;
    },
    connect: async (id) => {
      const endpoint = mcpEndpoint();
      if (!endpoint) return { ok: false, reason: 'failed', detail: 'The agent connection is not running.' };
      const result = await DEFAULT_TARGETS[id].connect(endpoint);
      connectionsChanged();
      return result;
    },
    disconnect: async (id) => {
      const result = await DEFAULT_TARGETS[id].disconnect();
      connectionsChanged();
      return result;
    },
  });

  const agentConnections: Pick<AppContext, 'agentScope' | 'agentConnection' | 'releaseAgentConnection'> = {
    agentScope: (url, privateBrowsing) =>
      agentBridge.port !== null && isInScope({ url, isPrivate: privateBrowsing }, settings.get().agentOrigins),
    agentConnection: async (window, project) => {
      if (!settings.get().agentBridge) updateSettings({ agentBridge: true });
      await agentBridge.sync();
      if (agentBridge.port === null) throw new Error('Agent connection unavailable');
      return { url: mcpUrl(agentBridge.port), token: projectAgent(window, project).token };
    },
    releaseAgentConnection: (project) => projectAgents.delete(project),
  };
  return { agentBridge, agentConnections };
}
