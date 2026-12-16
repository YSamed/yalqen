import assert from 'node:assert/strict';
import { test } from 'node:test';
import windowIpc from '../../../dist/main/window/window-ipc.js';
import agentPanelIpc from '../../../dist/main/window/agent-panel-ipc.js';
import types from '../../../dist/shared/types.js';

const { registerWindowIpc } = windowIpc;
const { registerAgentPanelIpc } = agentPanelIpc;
const { IpcChannel, PageChannel } = types;

const AGENT_CHANNELS = [
  ['handle', 'agentDraft'],
  ['on', 'agentDraftUpdate'],
  ['handle', 'agentSnapshot'],
  ['handle', 'agentSelectDirectory'],
  ['handle', 'agentStart'],
  ['handle', 'agentStop'],
  ['on', 'agentInput'],
  ['on', 'agentResize'],
  ['handle', 'agentElementRemove'],
  ['handle', 'agentElementHighlight'],
  ['handle', 'projectRunStart'],
  ['handle', 'projectRunStop'],
  ['handle', 'agentChatSnapshot'],
  ['handle', 'visualComparisonGet'],
  ['handle', 'visualComparisonCapture'],
  ['handle', 'visualComparisonClear'],
  ['handle', 'visualComparisonReview'],
  ['handle', 'responsiveScanGet'],
  ['handle', 'responsiveScanRun'],
  ['handle', 'responsiveScanCancel'],
  ['handle', 'responsiveScanClear'],
  ['handle', 'responsiveScanReview'],
  ['handle', 'agentChatSend'],
  ['handle', 'agentChatFix'],
  ['handle', 'agentChatInterrupt'],
  ['handle', 'agentChatSignIn'],
  ['handle', 'agentChatSignOut'],
  ['handle', 'agentChatNew'],
  ['handle', 'agentChatShowBackground'],
  ['handle', 'agentChatDismissBackground'],
  ['handle', 'agentChatOpenBackground'],
  ['handle', 'agentChatContinueBackground'],
  ['handle', 'agentChatPermission'],
  ['handle', 'agentChatConfigure'],
  ['handle', 'agentChatRewind'],
  ['handle', 'agentChatHistory'],
  ['handle', 'agentChatOpen'],
  ['handle', 'agentChatDelete'],
  ['handle', 'agentChatProvider'],
  ['handle', 'agentChatFiles'],
  ['handle', 'agentChatOpenFile'],
  ['handle', 'agentChatCancelQueued'],
];

function fakeIpc() {
  const registered = [];
  const listeners = new Map();
  const add = (kind) => (channel, listener) => {
    assert.ok(!listeners.has(channel), `${channel} registered twice`);
    registered.push([kind, channel]);
    listeners.set(channel, listener);
  };
  return {
    ipc: { handle: add('handle'), on: add('on') },
    registered,
    call: (channel, ...args) => listeners.get(channel)(...args),
  };
}

function fakeWindow() {
  const ui = { mainFrame: {} };
  const panel = { mainFrame: {} };
  const calls = [];
  const window = {
    uiContents: ui,
    ownsAgentPanel: (contents) => contents === ui || contents === panel,
    state: () => 'state',
    setLayout: (layout) => calls.push(['setLayout', layout]),
    handleAction: (action) => calls.push(['action', action]),
    sendAgentChat: (...args) => {
      calls.push(['send', ...args]);
      return true;
    },
    captureVisualComparison: (...args) => ['captured', ...args],
    agentChat: { history: () => ['chat'] },
  };
  const from = (contents, frame = contents.mainFrame) => ({ sender: contents, senderFrame: frame });
  return { window, calls, ui, panel, from };
}

test('the window and agent panel register the same channels main.ts registered', () => {
  const { ipc, registered } = fakeIpc();
  registerWindowIpc(ipc, { windows: [], accent: () => '#000000' });
  registerAgentPanelIpc(ipc, []);
  const expected = [
    ['handle', PageChannel.pickerAccent],
    ['handle', IpcChannel.getState],
    ['handle', IpcChannel.sidebarPeekHeld],
    ['on', IpcChannel.setLayout],
    ['on', IpcChannel.action],
    ...AGENT_CHANNELS.map(([kind, name]) => [kind, IpcChannel[name]]),
  ];
  for (const [, channel] of expected) assert.equal(typeof channel, 'string');
  assert.deepEqual(registered, expected);
});

test('window calls go to the window that owns the sender, and only its UI may change the layout', () => {
  const { ipc, call } = fakeIpc();
  const { window, calls, ui, panel, from } = fakeWindow();
  registerWindowIpc(ipc, { windows: [window], accent: () => '#123456' });
  assert.equal(call(PageChannel.pickerAccent, from({ mainFrame: {} })), '#123456');
  assert.equal(call(IpcChannel.getState, from(panel)), 'state');
  assert.equal(call(IpcChannel.getState, from({ mainFrame: {} })), null);
  call(IpcChannel.setLayout, from(panel), 'ignored');
  call(IpcChannel.setLayout, from(ui), 'layout');
  call(IpcChannel.action, from(panel), 'act');
  assert.deepEqual(calls, [
    ['setLayout', 'layout'],
    ['action', 'act'],
  ]);
});

test('agent calls only count from the top frame of a window that owns the panel', async () => {
  const { ipc, call } = fakeIpc();
  const { window, calls, panel, from } = fakeWindow();
  registerAgentPanelIpc(ipc, [window]);
  assert.deepEqual(call(IpcChannel.agentChatHistory, from(panel)), ['chat']);
  assert.deepEqual(call(IpcChannel.agentChatHistory, from(panel, {})), []);
  assert.deepEqual(call(IpcChannel.agentChatHistory, from({ mainFrame: {} })), []);
  assert.equal(call(IpcChannel.agentChatSend, from(panel), 'id', 'text', ['tab'], []), true);
  assert.equal(call(IpcChannel.agentChatSend, from(panel, {}), 'id', 'text', ['tab'], []), false);
  assert.deepEqual(calls, [['send', 'id', 'text', ['tab'], []]]);
  assert.deepEqual(call(IpcChannel.visualComparisonCapture, from(panel), 'before', 3), ['captured', 'before', 3]);
  assert.throws(
    () => call(IpcChannel.visualComparisonCapture, from(panel, {}), 'before', 3),
    /visual-comparison:unavailable/,
  );
  assert.throws(() => call(IpcChannel.responsiveScanRun, from(panel, {}), 3), /responsive-scan:unavailable/);
});
