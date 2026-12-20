import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, WebContentsView, ipcMain } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import { windowAppearance } from '../../helpers/window-appearance.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';
import types from '../../../dist/shared/types.js';
import agentPanel from '../../../dist/shared/agent-panel.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-tab-cleanup-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
let window;
let manager;
const { IpcChannel } = types;
const { EMPTY_AGENT_SESSION, EMPTY_AGENT_CHAT, EMPTY_PROJECT_RUN } = agentPanel;
async function eventually(predicate) {
  const start = Date.now();
  while (!(await window.webContents.executeJavaScript(predicate))) {
    if (Date.now() - start > 5000) {
      console.error(await window.webContents.executeJavaScript('document.querySelector("aside")?.textContent'));
      throw new Error(`Timed out: ${predicate}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
async function click(selector, modifiers = []) {
  const rect = await window.webContents.executeJavaScript(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x: Math.round(r.x+r.width/2),y: Math.round(r.y+r.height/2)};
  })()`);
  window.webContents.focus();
  window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, modifiers, ...rect });
  window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, modifiers, ...rect });
}

app
  .whenReady()
  .then(async () => {
    window = new BrowserWindow({
      show: false,
      width: 900,
      height: 640,
      webPreferences: { preload: path.resolve('dist/preload/preload.js'), sandbox: true, contextIsolation: true },
    });
    window.webContents.on('console-message', ({ level, message }) => {
      if (level === 'error') console.error(message);
    });
    const view = () => ({
      ...manager.state(),
      developer: false,
      pageFullScreen: false,
      windowFullScreen: false,
      panelCollapsed: false,
      favorites: [],
      spaces: [{ id: '', name: 'Default', icon: null }],
      activeSpaceId: '',
      sidebarVisible: true,
      media: null,
      toolbarButtons: ['settings'],
      ...windowAppearance,
      sidebarFooterItems: ['clean-tabs'],
      defaultZoom: 1,
      downloads: { active: 0, progress: null, started: 0 },
      extensions: false,
      profile: 'personal',
      agentPanelOpen: false,
      agentSession: EMPTY_AGENT_SESSION,
      agentChat: EMPTY_AGENT_CHAT,
      agentProviders: ['claude'],
      projectRun: EMPTY_PROJECT_RUN,
      agentElements: [],
      agentTerminal: false,
      agentProjects: [],
      agentProjectId: '',
      agentConversationId: '',
      agentBackgroundChats: [],
    });
    const changed = () => window.webContents.send(IpcChannel.state, JSON.stringify(view()));
    manager = new tabs.TabManager({
      window,
      onChange: changed,
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      isBookmarked: () => false,
      hasCertificateException: () => false,
      translation: () => ({ enabled: false, language: 'en' }),
      hasOwnZoom: () => false,
      defaultZoom: () => 1,
      closed: [],
    });
    for (const id of ['a', 's', 'm', 'b', 'c', 'd'])
      manager.tabs.push(manager.createRecord({ id, url: `https://${id}.example/`, title: `Tab ${id}` }));
    manager.tabs.push(
      manager.createRecord({ id: 'p', url: 'https://p.example/', pinnedUrl: 'https://p.example/', title: 'Pinned' }),
    );
    const loaded = new WebContentsView();
    await loaded.webContents.loadURL('data:text/html,<p>Loaded tab</p>');
    manager.tabs.find((tab) => tab.id === 'b').view = loaded;
    window.contentView.addChildView(loaded);
    const playing = new WebContentsView();
    await playing.webContents.loadURL('data:text/html,<p>Playing tab</p>');
    playing.webContents.isCurrentlyAudible = () => true;
    manager.tabs.find((tab) => tab.id === 'm').view = playing;
    window.contentView.addChildView(playing);
    manager.tabs.splice(-1, 0, manager.createRecord({ id: 'r', url: 'https://r.example/', title: 'Private' }, true));
    manager.splits.push(['a', 's']);
    manager.activeId = 'a';
    ipcMain.handle(IpcChannel.getState, () => view());
    ipcMain.on(IpcChannel.action, (_event, action) => {
      if (action.type === 'clean-tabs') void manager.cleanTabs();
    });
    await window.loadFile(path.resolve('dist/renderer/index.html'));

    const cleanButton = 'aside .footer-tools .tool-button';
    await eventually(`document.querySelector('${cleanButton}')?.getAttribute('aria-label') === 'Clean 3 tabs'`);
    await click(cleanButton);
    await eventually("!/Tab [bcd]/.test(document.querySelector('aside').textContent)");
    assert.deepEqual(
      manager.tabs.map(({ id }) => id),
      ['a', 's', 'm', 'r', 'p'],
    );
    assert.deepEqual(manager.options.closed.map(({ id }) => id).sort(), ['b', 'c', 'd']);
    assert.equal(manager.activeId, 'a');

    await eventually(`document.querySelector('${cleanButton}').getAttribute('aria-label') === 'No tab to clean'`);
    assert.equal(
      await window.webContents.executeJavaScript(`document.querySelector('${cleanButton}').disabled`),
      false,
    );
    await click(cleanButton);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(manager.tabs.length, 5);

    manager.tabs.push(manager.createRecord({ id: 'e', url: 'https://e.example/', title: 'Tab e' }));
    changed();
    await eventually(`document.querySelector('${cleanButton}')?.getAttribute('aria-label') === 'Clean 1 tab'`);
    console.log(
      'PASS: the sidebar footer clean button stays active and closes loaded and sleeping tabs but keeps the visible, playing, private and pinned ones',
    );
  })
  .then(() => app.quit())
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

registerBeforeQuit(() => {
  clearTimeout(deadline);
  manager?.destroyAll();
  window?.destroy();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
