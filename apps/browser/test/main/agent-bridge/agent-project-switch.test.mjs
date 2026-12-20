import assert from 'node:assert/strict';
import { test } from 'node:test';
import windowModule from '../../../dist/main/window/window.js';
import projectsModule from '../../../dist/main/window/window-agent-projects.js';
import messagesModule from '../../../dist/main/window/window-agent-messages.js';

const { YalqenWindow } = windowModule;
const { WindowAgentProjects } = projectsModule;
const { WindowAgentMessages } = messagesModule;

function fixture() {
  const sent = [];
  const disposed = [];
  const cancelled = [];
  const tabs = new Map();
  let activeTabId = null;
  const host = Object.create(YalqenWindow.prototype);
  Object.assign(host, {
    isPrivate: false,
    isDeveloper: false,
    visualComparisons: new Map(),
    responsiveScans: new Map([
      ['shop', { cancel: () => cancelled.push('shop'), clear: () => {} }],
      ['admin', { cancel: () => cancelled.push('admin'), clear: () => {} }],
      ['loose', { cancel: () => cancelled.push('loose'), clear: () => {} }],
    ]),
    app: { agentConnection: async () => null, releaseAgentConnection: () => {} },
    uiContents: { isDestroyed: () => false, send: (channel, data) => sent.push({ channel, data }) },
    floatingChat: { contents: null },
    pushState: () => {},
  });
  host.messages = new WindowAgentMessages(host, () => {});
  host.projects = new WindowAgentProjects(host, host.app, {
    panelContents: () => host.agentPanelContents(),
    forgetMessages: (id) => host.messages.forgetProject(id),
    visualComparisons: host.visualComparisons,
    responsiveScans: host.responsiveScans,
  });
  host.projects.activeProjectId = 'shop';
  host.projects.agentProjects = ['shop', 'admin', 'loose'].map((id) => ({
    id,
    directory: id === 'loose' ? null : `/code/${id}`,
    origins: new Set(),
    busy: false,
    chat: {
      state: () => ({ id }),
      snapshot: () => ({ state: { id }, messages: [{ text: `${id} conversation` }] }),
    },
    dispose: () => disposed.push(id),
    focusTab: () => false,
    shareConversation: () => {},
    retainTabs: () => {},
  }));
  host.tabs = {
    get activeTabId() {
      return activeTabId;
    },
    snapshotFor: (id = activeTabId) => tabs.get(id) ?? null,
    open: (url, { activate } = {}) => {
      const id = `tab-${tabs.size}`;
      tabs.set(id, { id, url, isPrivate: false });
      if (activate !== false) host.tabs.activate(id);
      else host.projects.syncAgentProjectWithTab();
      return id;
    },
    activate: (id) => {
      activeTabId = id;
      host.projects.syncAgentProjectWithTab();
    },
  };
  const open = (id, isPrivate = false) => {
    tabs.set(id, { id, url: 'about:blank', isPrivate });
    host.tabs.activate(id);
  };
  return { host, tabs, open, sent, disposed, cancelled };
}

test('browser tab switches restore the selected chat and picked elements without stopping a busy project', () => {
  const { host, open, sent, disposed, cancelled } = fixture();
  open('shop-tab');
  assert.equal(host.selectAgentProject('shop'), true);
  host.messages.setPickedElements([{ id: 'shop-element' }]);
  open('admin-tab');
  assert.equal(host.selectAgentProject('admin'), true);
  assert.deepEqual(host.messages.pickedElements, []);
  host.messages.setPickedElements([{ id: 'admin-element' }]);
  host.projects.agentProjects[1].busy = true;

  host.tabs.activate('shop-tab');
  assert.equal(host.agentProject.id, 'shop');
  assert.deepEqual(host.messages.pickedElements, [{ id: 'shop-element' }]);
  assert.equal(JSON.parse(sent.at(-1).data).messages[0].text, 'shop conversation');
  host.tabs.activate('admin-tab');
  assert.equal(host.agentProject.id, 'admin');
  assert.deepEqual(host.messages.pickedElements, [{ id: 'admin-element' }]);
  assert.equal(JSON.parse(sent.at(-1).data).messages[0].text, 'admin conversation');
  assert.deepEqual(disposed, []);
  assert.deepEqual(cancelled, ['shop', 'loose', 'shop', 'loose', 'admin', 'shop']);
});

test('tabs without a project show the folderless project and leave other tab assignments alone', () => {
  const { host, open } = fixture();
  open('shop-tab');
  host.selectAgentProject('shop');
  open('admin-tab');
  host.selectAgentProject('admin');
  open('unrelated-tab');
  assert.equal(host.agentProject.id, 'loose');
  open('private-tab', true);
  host.selectAgentProject('shop');
  host.tabs.activate('admin-tab');
  assert.equal(host.agentProject.id, 'admin');
  host.tabs.activate('private-tab');
  assert.equal(host.agentProject.id, 'loose');
  host.tabs.activate('shop-tab');
  assert.equal(host.agentProject.id, 'shop');
  assert.equal(host.selectAgentProject('missing'), false);
});

test('a dev server tab is bound to its own project before activation, including shared origins', () => {
  const { host, open } = fixture();
  open('shop-tab');
  host.selectAgentProject('shop');
  host.projects.agentProjects[0].origins.add('http://localhost:3000');
  const project = host.projects.addProject();
  project.claim('http://localhost:3000');
  project.options.onUrl(project, 'http://localhost:3000/');
  assert.equal(host.agentProject, project);
  const serverTabId = host.tabs.activeTabId;
  host.tabs.activate('shop-tab');
  assert.equal(host.agentProject.id, 'shop');
  host.tabs.activate(serverTabId);
  assert.equal(host.agentProject, project);
  project.dispose();
});

test('closing a project releases its tab links and captured references', () => {
  const { host, open, disposed } = fixture();
  open('shop-tab');
  host.selectAgentProject('shop');
  host.messages.references.set('shop-reference', { id: 'shop-reference' });
  host.messages.setPickedElements([{ id: 'shop-reference' }]);
  open('admin-tab');
  host.selectAgentProject('admin');
  host.messages.references.set('admin-reference', { id: 'admin-reference' });
  host.messages.setPickedElements([{ id: 'admin-reference' }]);
  assert.equal(host.messages.references.size, 2);
  assert.equal(host.closeAgentProject('shop'), true);
  assert.deepEqual(disposed, ['shop']);
  assert.equal(host.messages.references.has('shop-reference'), false);
  assert.equal(host.messages.references.has('admin-reference'), true);
  assert.equal(
    host.projects.projectTabs.projectFor(host.tabs.snapshotFor('shop-tab'), host.projects.agentProjects),
    null,
  );
});

test('finishing a send after a tab switch clears only the sending project attachments', async () => {
  const { host, open, tabs } = fixture();
  host.state = () => ({ tabs: [...tabs.values()] });
  let finishSend;
  host.projects.agentProjects[0].chat.send = () => new Promise((resolve) => (finishSend = resolve));
  open('shop-tab');
  host.selectAgentProject('shop');
  host.messages.setPickedElements([{ id: 'shop-element' }]);
  const sending = host.sendAgentChat('shop', 'Fix this', []);
  await new Promise((resolve) => setImmediate(resolve));
  open('admin-tab');
  host.selectAgentProject('admin');
  host.messages.setPickedElements([{ id: 'admin-element' }]);
  finishSend(true);
  assert.equal(await sending, true);
  assert.deepEqual(host.messages.pickedElements, [{ id: 'admin-element' }]);
  host.tabs.activate('shop-tab');
  assert.deepEqual(host.messages.pickedElements, []);
});

test('choosing another folder moves the tab to that folder project instead of changing a shared one', () => {
  const projects = new WindowAgentProjects({}, {}, {});
  const created = [];
  const project = (id, directory, busy = false) => ({ id, directory, busy });
  const shop = project('shop', '/code/shop', true);
  const admin = project('admin', '/code/admin');
  const fresh = project('fresh', null);
  projects.agentProjects = [shop, admin, fresh];
  projects.addProject = () => {
    const next = project(`new-${created.length}`, null);
    created.push(next);
    projects.agentProjects.push(next);
    return next;
  };
  assert.equal(projects.projectForDirectory(shop, '/code/shop'), shop);
  assert.equal(projects.projectForDirectory(shop, '/code/admin'), admin);
  assert.equal(projects.projectForDirectory(fresh, '/code/admin'), admin);
  const blog = projects.projectForDirectory(fresh, '/code/blog');
  assert.notEqual(blog, fresh);
  assert.deepEqual(created, [blog]);
  while (projects.agentProjects.length < 6) projects.addProject();
  assert.equal(projects.projectForDirectory(shop, '/code/other'), null);
});

test('a project with a folder closes with its last tab, and the folderless one stays', () => {
  const { host, tabs, open, disposed } = fixture();
  open('shop-tab');
  host.selectAgentProject('shop');
  open('shop-docs');
  host.selectAgentProject('shop');
  open('other-tab');
  tabs.delete('shop-tab');
  host.projects.syncAgentProjectWithTab();
  assert.deepEqual(disposed, []);
  tabs.delete('shop-docs');
  host.projects.syncAgentProjectWithTab();
  assert.deepEqual(disposed, ['shop']);
  assert.deepEqual(
    host.projects.agentProjects.map((project) => project.id),
    ['admin', 'loose'],
  );
  assert.equal(host.agentProject.id, 'loose');
});

test('switching projects during page capture cancels the send and leaves the original attachments intact', async () => {
  const { host, tabs, open } = fixture();
  open('shop-tab');
  host.selectAgentProject('shop');
  host.messages.setPickedElements([{ id: 'shop-element' }]);
  tabs.get('shop-tab').url = 'https://shop.example/';
  host.state = () => ({ tabs: [...tabs.values()] });
  const capture = Promise.withResolvers();
  host.tabs.pageText = () => capture.promise;
  host.agentChat.send = () => assert.fail('the project changed during capture');
  const sending = host.sendAgentChat('shop', 'Describe this page', ['shop-tab']);
  open('admin-tab');
  host.selectAgentProject('admin');
  capture.resolve({ text: 'Shop' });
  assert.equal(await sending, false);
  assert.deepEqual(host.messages.pickedElements, []);
  host.tabs.activate('shop-tab');
  assert.deepEqual(host.messages.pickedElements, [{ id: 'shop-element' }]);
});

test('a busy project stays open and window disposal releases each remaining connection once', () => {
  const { host, open, disposed } = fixture();
  const released = [];
  host.app.releaseAgentConnection = (project) => released.push(project.id);
  open('shop-tab');
  host.selectAgentProject('shop');
  host.agentProject.busy = true;
  assert.equal(host.closeAgentProject('shop'), false);
  assert.deepEqual(disposed, []);
  assert.equal(host.closeAgentProject('admin'), true);
  host.projects.dispose();
  assert.deepEqual(disposed, ['admin', 'shop', 'loose']);
  assert.deepEqual(released, disposed);
});
