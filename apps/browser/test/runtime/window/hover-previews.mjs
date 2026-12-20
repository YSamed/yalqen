import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import { windowAppearance } from '../../helpers/window-appearance.mjs';
import types from '../../../dist/shared/types.js';
import overlay from '../../../dist/main/window/hover-preview.js';
import agentPanel from '../../../dist/shared/agent-panel.js';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-hover-previews-'));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30_000);
const { IpcChannel } = types;
const { HoverPreview } = overlay;
const { EMPTY_AGENT_SESSION, EMPTY_AGENT_CHAT, EMPTY_PROJECT_RUN } = agentPanel;
const tab = (id, fields = {}) => ({
  id,
  title: `Tab ${id}`,
  url: `https://${id}.example/`,
  faviconUrl: null,
  live: true,
  frozen: false,
  loading: false,
  pinned: false,
  security: 'secure',
  isPrivate: false,
  bookmarked: false,
  blockedPopups: 0,
  overrides: {},
  translation: { available: false, translated: false, language: null },
  autoReloadSeconds: null,
  audible: false,
  muted: false,
  canGoBack: false,
  canGoForward: false,
  agentObserved: false,
  agentReadAt: null,
  agentEpisode: null,
  agentRules: 0,
  ...fields,
});

let window;
const state = {
  tabs: [
    tab('a'),
    tab('p', { isPrivate: true }),
    tab('m', { title: 'Inbox (2) - someone@gmail.com - Gmail', url: 'https://mail.google.com/mail/u/0/#inbox' }),
  ],
  listOrder: ['a', 'p', 'm'],
  developer: false,
  activeTabId: 'a',
  selectedTabIds: [],
  splitTabIds: [],
  pageFullScreen: false,
  windowFullScreen: false,
  panelCollapsed: false,
  favorites: [],
  spaces: [],
  activeSpaceId: '',
  sidebarVisible: true,
  media: null,
  toolbarButtons: ['settings'],
  ...windowAppearance,
  device: null,
  zoom: 1,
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
};
const actions = [];
async function eventually(predicate) {
  const start = Date.now();
  while (!(await window.webContents.executeJavaScript(predicate))) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${predicate}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

app
  .whenReady()
  .then(async () => {
    window = new BrowserWindow({
      show: false,
      width: 1000,
      height: 700,
      webPreferences: { preload: path.resolve('dist/preload/preload.js'), sandbox: true, contextIsolation: true },
    });
    window.webContents.on('console-message', ({ level, message }) => {
      if (level === 'error') console.error(message);
    });
    ipcMain.handle(IpcChannel.getState, () => state);
    ipcMain.on(IpcChannel.action, (_event, action) => actions.push(action));
    await window.loadFile(path.resolve('dist/renderer/index.html'));
    const run = (script) => window.webContents.executeJavaScript(script);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const rowOf = (title) =>
      `[...document.querySelectorAll('aside li.row')].find((row) => row.textContent.includes(${JSON.stringify(title)}))`;
    await eventually("document.querySelectorAll('aside li.row').length === 3");

    assert.equal(await run(`${rowOf('Inbox (2)')}.hasAttribute('data-hover-preview')`), true);
    assert.equal(await run(`${rowOf('Tab a')}.hasAttribute('data-hover-preview')`), true);
    assert.equal(await run(`${rowOf('Tab p')}.hasAttribute('data-hover-preview')`), false);

    const count = actions.length;
    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await wait(150);
    assert.equal(
      actions.slice(count).some((action) => action.type === 'show-preview'),
      false,
    );
    const start = Date.now();
    while (!actions.slice(count).some((action) => action.type === 'show-preview')) {
      if (Date.now() - start > 3000) throw new Error('No preview was requested');
      await wait(20);
    }
    const shown = actions.findLast((action) => action.type === 'show-preview').preview;
    assert.equal(shown.tabId, 'm');
    assert.equal(shown.url, 'https://mail.google.com/mail/u/0/#inbox');
    assert.ok(shown.anchor.width > 0 && shown.anchor.height > 0);
    assert.equal(typeof shown.theme.dark, 'boolean');

    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    assert.equal(actions.at(-1).type, 'leave-preview');
    const back = actions.length;
    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    assert.equal(actions.slice(back).at(0)?.type, 'show-preview');
    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    const crossing = actions.length;
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await wait(50);
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    await wait(300);
    assert.equal(
      actions.slice(crossing).some((action) => action.type === 'show-preview'),
      false,
    );
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    const shownTab = () => actions.findLast((action) => action.type === 'show-preview').preview.tabId;
    const waitStart = Date.now();
    while (shownTab() !== 'a' && Date.now() - waitStart < 3000) await wait(20);
    assert.equal(shownTab(), 'a');
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    await run(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    assert.equal(actions.at(-1).type, 'hide-preview');
    const before = actions.length;
    await run(`${rowOf('Tab p')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await wait(700);
    assert.equal(
      actions.slice(before).some((action) => action.type === 'show-preview'),
      false,
    );

    const shownCount = actions.filter((action) => action.type === 'show-preview').length;
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await wait(700);
    assert.equal(actions.filter((action) => action.type === 'show-preview').length, shownCount + 1);
    assert.equal(actions.findLast((action) => action.type === 'show-preview').preview.tabId, 'a');
    window.webContents.send(IpcChannel.state, JSON.stringify({ ...state, sidebarVisible: false }));
    await eventually("!document.querySelector('aside.panel')");
    assert.equal(actions.at(-1).type, 'hide-preview');

    const chosen = [];
    const preview = new HoverPreview(window, (choice) => chosen.push(choice));
    const mail = {
      heading: '5 unread',
      items: [
        { primary: 'WeQuel', secondary: 'Ett nytt jobb', meta: '3m', live: false },
        { primary: 'Bob', secondary: 'Lunch', meta: '3h', live: false },
      ],
      message: null,
      footer: '+3 more unread',
    };
    const anchor = { x: 10, y: 120, width: 200, height: 34 };
    const placed = async () => {
      const begun = Date.now();
      while (!preview.isShowing('mail') || !view() || view().getBounds().x < 0) {
        if (Date.now() - begun > 5000) throw new Error('The preview was never placed');
        await wait(20);
      }
      await wait(100);
    };
    const view = () => window.contentView.children.at(-1);
    const card = (script) => view().webContents.executeJavaScript(script);
    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    const bounds = view().getBounds();
    assert.ok(bounds.x + 14 >= 10 + 200, JSON.stringify(bounds));
    assert.ok(bounds.x + bounds.width <= 1000, JSON.stringify(bounds));
    assert.deepEqual(
      await card(
        "[...document.querySelectorAll('.primary')].map((node) => node.textContent).concat(document.getElementById('footer').textContent)",
      ),
      ['WeQuel', 'Bob', '+3 more unread'],
    );

    await card("document.getElementById('card').dispatchEvent(new MouseEvent('mouseenter'))");
    await wait(100);
    preview.release();
    await wait(500);
    assert.equal(preview.isShowing('mail'), true);
    await card("document.getElementById('card').dispatchEvent(new MouseEvent('mouseleave'))");
    await wait(500);
    assert.equal(preview.isShowing('mail'), false);

    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    preview.release();
    assert.equal(preview.isShowing('mail'), true);
    await wait(500);
    assert.equal(preview.isShowing('mail'), false);

    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    await card("document.querySelectorAll('.item')[1].click()");
    await wait(200);
    assert.deepEqual(chosen, [1]);
    assert.equal(preview.isShowing('mail'), false);
    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    await card("document.getElementById('footer').click()");
    await wait(200);
    assert.deepEqual(chosen, [1, 'tab']);

    const late = preview.begin();
    preview.hide();
    const children = window.contentView.children.length;
    preview.show(late, 'mail', { heading: null, items: [], message: 'late', footer: null }, anchor, shown.theme);
    await wait(300);
    assert.equal(window.contentView.children.length, children);
    preview.destroy();
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
