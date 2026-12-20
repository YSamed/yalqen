import { dialog } from 'electron';
import { t } from '../../shared/i18n.js';
import { AgentControl } from '../agent-bridge/agent-control.js';
import type { ActionWindow } from '../agent-bridge/action-runner.js';
import type { Verification } from '../agent-bridge/verification.js';
import { AGENT_LABELS } from '../../shared/agent-panel.js';
import { signIn, signOut } from '../agent-bridge/agent-login.js';
import type { AppContext } from './window-context.js';
import type { YalqenWindow } from './window.js';

export class WindowAgentActions {
  private signingIn = false;
  private readonly agentControl: AgentControl;

  constructor(
    private readonly owner: Pick<
      YalqenWindow,
      | 'tabs'
      | 'window'
      | 'isPrivate'
      | 'isDeveloper'
      | 'agentChat'
      | 'state'
      | 'agentProject'
      | 'openAgentPanel'
      | 'focus'
      | 'showNotice'
      | 'pageBounds'
    >,
    private readonly prompts: AppContext['sitePrompts'],
  ) {
    this.agentControl = new AgentControl({
      window: this.owner.window,
      area: () => this.owner.pageBounds,
      labels: () => ({ inControl: t('agentActions.inControl'), stop: t('agentActions.stop') }),
    });
  }

  layout(): void {
    this.agentControl.layout();
  }

  destroy(): void {
    this.agentControl.destroy();
  }

  async signInAgent(): Promise<boolean> {
    if ((this.owner.isPrivate && !this.owner.isDeveloper) || this.signingIn) return false;
    const chat = this.owner.agentChat;
    this.signingIn = true;
    try {
      const signedIn = await signIn(chat.state().provider, (url) => this.owner.tabs.open(url));
      if (signedIn) chat.signedIn();
      return signedIn;
    } finally {
      this.signingIn = false;
    }
  }

  async signOutAgent(): Promise<boolean> {
    if ((this.owner.isPrivate && !this.owner.isDeveloper) || this.signingIn) return false;
    const chat = this.owner.agentChat;
    const { provider, status } = chat.state();
    if (['starting', 'thinking', 'approval'].includes(status)) return false;
    const agent = AGENT_LABELS[provider];
    const { response } = await dialog.showMessageBox(this.owner.window, {
      type: 'question',
      message: t('agentChat.signOutConfirm', { agent }),
      detail: t('agentChat.signOutDetail', { agent }),
      buttons: [t('agentChat.signOut'), t('agentChat.cancel')],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return false;
    this.signingIn = true;
    try {
      const signedOut = await signOut(provider);
      if (signedOut) chat.signedOut();
      return signedOut;
    } finally {
      this.signingIn = false;
    }
  }

  async fixAgentEpisode(tabId: unknown): Promise<boolean> {
    if (this.owner.isPrivate && !this.owner.isDeveloper) return false;
    const tab =
      typeof tabId === 'string'
        ? this.owner.state().tabs.find((entry) => entry.id === tabId && entry.agentObserved)
        : null;
    if (!tab?.agentEpisode) return false;
    this.owner.openAgentPanel();
    this.owner.agentProject.claim(tab.url);
    return this.owner.agentChat.send(
      this.owner.agentChat.state().id,
      t('agentChat.fixPrompt', { id: tab.agentEpisode.id }),
      { id: tab.id, title: tab.title, url: tab.url, local: true },
      [],
      { episode: tab.agentEpisode },
    );
  }

  agentActionWindow(): ActionWindow {
    return {
      tabs: this.owner.tabs,
      confirm: async (action, detail, contents) => {
        if (this.owner.window.isDestroyed()) return false;
        this.owner.focus();
        const options: Electron.MessageBoxOptions = {
          type: 'question',
          buttons: [t('agentActions.allow'), t('agentActions.deny')],
          defaultId: 1,
          cancelId: 1,
          message: t('agentActions.confirm', { action }),
          detail: [detail, t('agentActions.confirmDetail')].filter(Boolean).join('\n\n'),
        };
        const asked = this.prompts.askMessage(contents, options, {
          badge: ['sparkle'],
          icons: ['check', 'block'],
          title: t('agentActions.bubbleTitle'),
          detail: action,
        });
        const { response } = asked
          ? { response: await asked }
          : await dialog.showMessageBox(this.owner.window, options);
        return response === 0;
      },
      showControl: (onStop) => this.agentControl.show(onStop),
      hideControl: () => this.agentControl.hide(),
      showVerification: (verification) => this.owner.showNotice(verificationLines(verification)),
    };
  }
}

function verificationLines({ result, requests, errors, lines }: Verification): string[] {
  if (requests.length === 0 && lines.length > 0)
    return [t(result === 'passed' ? 'agentActions.passed' : 'agentActions.failed'), ...lines].slice(0, 3);
  const failed = (status: number | null) => status !== null && (status === 0 || status >= 400);
  const status = (value: number | null) =>
    value === null ? t('agentActions.notSent') : value === 0 ? t('agentActions.requestFailed') : String(value);
  const changes = requests
    .filter(({ before, after }) => failed(before) || failed(after))
    .slice(0, 2)
    .map(({ request, after }) => `${request} → ${status(after)}`);
  return [
    t(result === 'passed' ? 'agentActions.passed' : 'agentActions.failed'),
    ...changes,
    errors.length === 0 ? t('agentActions.noErrors') : t('agentActions.errors', { count: errors.length }),
  ].slice(0, 3);
}
