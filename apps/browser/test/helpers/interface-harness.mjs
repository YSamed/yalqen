import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, WebContentsView } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from './cleanup-tasks.mjs';
import tabs from '../../dist/main/tabs/tabs.js';
import types from '../../dist/shared/types.js';
import agentPanel from '../../dist/shared/agent-panel.js';

const { IpcChannel } = types;
const { EMPTY_AGENT_SESSION, EMPTY_AGENT_CHAT, EMPTY_PROJECT_RUN } = agentPanel;

export function tab(id, extra = {}) {
  return {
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
    overrides: {
      cacheDisabled: false,
      network: null,
      colorScheme: null,
      reducedMotion: false,
      printMedia: false,
      userAgent: null,
      requestRules: false,
    },
    translation: { status: 'idle', available: false },
    autoReloadSeconds: null,
    audible: false,
    muted: false,
    canGoBack: false,
    canGoForward: false,
    agentObserved: false,
    agentEpisode: null,
    agentRules: 0,
    ...extra,
  };
}

export function browserState(tabs, extra = {}) {
  return {
    tabs,
    listOrder: tabs.map((entry) => entry.id),
    developer: false,
    activeTabId: tabs[0]?.id ?? null,
    selectedTabIds: [],
    splitTabIds: [],
    pageFullScreen: false,
    windowFullScreen: false,
    panelCollapsed: false,
    favorites: [],
    spaces: [{ id: '', name: 'Default', icon: null }],
    activeSpaceId: '',
    sidebarVisible: true,
    media: null,
    sidebarFooterItems: ['history'],
    material: 'opaque',
    accent: '#0a84ff',
    device: null,
    zoom: 1,
    defaultZoom: 1,
    downloads: { active: 0, progress: null, started: 0, completed: 0 },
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
    ...extra,
  };
}

export const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

// CI runs several apps at once on three cores, where a page that loads in one second alone can take over five.
export async function waitUntil(predicate, label) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 15_000) throw new Error(`Timed out: ${label}`);
    await settle(30);
  }
}

// Runs `send` and waits until the page handled the event. A fixed wait is not enough: a busy machine can take longer
// than any short delay.
export async function deliver(contents, event, send) {
  await contents.executeJavaScript(`window.inputHandled = false;
    window.addEventListener('${event}', () => (window.inputHandled = true), { capture: true, once: true });`);
  await send();
  await waitUntil(() => contents.executeJavaScript('window.inputHandled'), `the page to handle ${event}`);
}

// Chromium holds a mouse move until the next frame, which a hidden window may not draw for seconds. Any other input
// releases it at once, so a key release follows each move and marks it as handled.
const lastEvent = { mouseDown: 'pointerdown', mouseMove: 'keyup', mouseUp: 'pointerup' };
export const sendMouse = (contents, type, { x, y }, button = 'left', modifiers = []) =>
  deliver(contents, lastEvent[type], () => {
    contents.sendInputEvent({
      type,
      button,
      clickCount: 1,
      modifiers: type === 'mouseMove' ? ['leftButtonDown', ...modifiers] : modifiers,
      x,
      y,
    });
    if (type === 'mouseMove') contents.sendInputEvent({ type: 'keyUp', keyCode: 'F24' });
  });

// Opens the production window interface in a hidden window and drives it with real input events.
// `invoke` answers renderer requests by channel name; every call and every UI action is recorded.
// `prepare` runs before the page loads and may push the first state itself.
export async function openInterface(name, { state, prepare, onAction, invoke = {}, width = 1100, height = 760 }) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `yalqen-${name}-`));
  app.setPath('userData', profile);
  const deadline = setTimeout(() => app.exit(1), 40_000);
  let window;
  registerBeforeQuit(() => {
    clearTimeout(deadline);
    window?.destroy();
  });
  registerWillQuit(() => removeDirectory(profile));
  await app.whenReady();

  const actions = [];
  const calls = [];
  ipcMain.handle(IpcChannel.getState, () => state);
  let flushed = 0;
  ipcMain.on(IpcChannel.action, (_event, action) => {
    if (action.type === 'test-flush') {
      flushed = action.id;
      return;
    }
    actions.push(action);
    onAction?.(action);
  });
  ipcMain.on(IpcChannel.agentDraftUpdate, (_event, ...args) => calls.push({ channel: 'agentDraftUpdate', args }));
  for (const [channel, answer] of Object.entries(invoke))
    ipcMain.handle(IpcChannel[channel], (_event, ...args) => {
      calls.push({ channel, args });
      return answer(...args);
    });

  window = new BrowserWindow({
    show: false,
    width,
    height,
    webPreferences: { preload: path.resolve('dist/preload/preload.js'), sandbox: true, contextIsolation: true },
  });
  window.webContents.on('console-message', ({ level, message }) => {
    if (level === 'error') console.error(message);
  });
  const push = (next) => {
    state = next;
    window.webContents.send(IpcChannel.state, JSON.stringify(state));
  };
  await prepare?.(window, push);
  await window.loadFile(path.resolve('dist/renderer/index.html'));
  window.webContents.focus();

  const run = (script) => window.webContents.executeJavaScript(script);
  const eventually = (predicate, label = predicate) =>
    waitUntil(typeof predicate === 'function' ? predicate : () => run(predicate), label);
  async function input(event, send) {
    await deliver(window.webContents, event, send);
    await flush();
  }
  // Waits until every message the page has sent arrived.
  let flushes = 0;
  async function flush() {
    const id = ++flushes;
    const start = Date.now();
    await run(`window.yalqen.send({ type: 'test-flush', id: ${id} })`);
    while (flushed < id) {
      if (Date.now() - start > 5000) throw new Error('Timed out: messages from the page');
      await settle(5);
    }
  }
  // Stops the page's timers so a pause between two inputs on a busy machine does not count as one by the user.
  async function holdTimers() {
    await run(`{
      const { setTimeout, clearTimeout } = window;
      const held = new Map();
      window.setTimeout = (...timer) => {
        const id = setTimeout(() => {}, 2 ** 30);
        held.set(id, timer);
        return id;
      };
      window.clearTimeout = (id) => {
        held.delete(id);
        clearTimeout(id);
      };
      window.resumeTimers = () => {
        Object.assign(window, { setTimeout, clearTimeout });
        for (const timer of held.values()) setTimeout(...timer);
      };
      undefined;
    }`);
    return () => run('window.resumeTimers()');
  }
  async function center(selector) {
    await eventually(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
    return run(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    })()`);
  }
  async function mouse(type, point, button, modifiers) {
    await sendMouse(window.webContents, type, point, button, modifiers);
    await flush();
  }
  // A late layout change would move the target between measuring and clicking.
  async function steadyCenter(selector) {
    let last;
    await eventually(async () => {
      const next = await center(selector);
      const steady = last?.x === next.x && last.y === next.y;
      last = next;
      return (
        steady &&
        run(
          `document.querySelector(${JSON.stringify(selector)}).contains(document.elementFromPoint(${next.x}, ${next.y}))`,
        )
      );
    }, `${selector} to stay in place, uncovered`);
    return last;
  }
  async function click(selector, button, modifiers) {
    const point = await steadyCenter(selector);
    await mouse('mouseDown', point, button, modifiers);
    await mouse('mouseUp', point, button, modifiers);
  }
  async function drag(from, path, { release = true } = {}) {
    await mouse('mouseDown', from);
    for (const point of path) await mouse('mouseMove', point);
    if (release) await mouse('mouseUp', path.at(-1));
  }
  async function key(keyCode, modifiers = []) {
    await input('keyup', () => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode === 'Return') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    });
  }
  async function type(text) {
    await window.webContents.insertText(text);
    await flush();
  }

  return {
    window,
    actions,
    calls,
    run,
    eventually,
    input,
    holdTimers,
    center,
    mouse,
    click,
    drag,
    key,
    type,
    push,
  };
}

// The same interface over a real TabManager that starts with these tabs. `extra()` gives the fields the window itself
// reports, and `show()` sends them again.
export async function openTabs(name, { records, extra, prepare, onAction }) {
  let manager;
  let show;
  registerBeforeQuit(() => manager?.destroyAll());
  const ui = await openInterface(name, {
    width: 900,
    height: 640,
    onAction: (action) => onAction?.(action, manager),
    prepare: async (window, push) => {
      show = () => push(browserState([], { ...manager.state(), ...extra?.() }));
      manager = new tabs.TabManager({
        window,
        onChange: show,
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
      for (const record of records)
        manager.tabs.push(
          manager.createRecord({ url: `https://${record.id}.example/`, title: `Tab ${record.id}`, ...record }),
        );
      manager.activeId = records[0].id;
      await prepare?.(manager, window);
      show();
    },
  });
  return { ...ui, manager, show };
}

/** A real page view that holds `text`, for a tab that must count as loaded. */
export async function loadedView(window, text) {
  const view = new WebContentsView();
  await view.webContents.loadURL(`data:text/html,<p>${text}</p>`);
  window.contentView.addChildView(view);
  return view;
}

export function finish(test) {
  test.then(
    () => app.quit(),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
}
