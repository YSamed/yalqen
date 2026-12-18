import assert from 'node:assert/strict';
import { test } from 'node:test';
import state from '../../dist/shared/browser-state.js';

const { createOrderKeeper, reuseBrowserState } = state;
const tab = (id) => ({
  id,
  title: 'Example',
  url: 'https://example.com/',
  faviconUrl: null,
  live: true,
  frozen: false,
  loading: false,
  pinned: false,
  security: 'secure',
  isPrivate: false,
  bookmarked: false,
  blockedPopups: 0,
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
  agentReadAt: null,
  agentEpisode: null,
  agentRules: 0,
});
const fixture = () => ({
  tabs: [tab('a'), tab('b')],
  listOrder: ['a', 'b'],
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
  toolbarButtons: ['settings', 'downloads'],
  material: 'opaque',
  accent: '#0a84ff',
  device: {
    label: 'Phone',
    width: 300,
    height: 600,
    scale: 1,
    cornerRadius: 12,
    resizable: false,
    deviceScaleFactor: 2,
    x: 100,
    y: 100,
    viewWidth: 300,
    viewHeight: 600,
  },
  zoom: 1,
  defaultZoom: 1,
  downloads: { active: 0, progress: null, started: 0 },
  extensions: false,
  profile: 'personal',
  agentPanelOpen: false,
  agentSession: { id: null, directory: null, status: 'idle', exitCode: null, error: null },
  agentChat: { id: null, directory: null, status: 'idle', model: null, error: null },
  projectRun: { directory: null, command: null, status: 'idle', url: null, exitCode: null },
  agentProviders: ['claude', 'codex'],
  agentElements: [],
  agentTerminal: false,
  agentProjects: [{ id: 'project-1', directory: '/work/site', busy: false, waiting: false }],
  agentProjectId: 'project-1',
  agentConversationId: 'conversation-1',
  agentBackgroundChats: [{ id: 'chat-1', title: 'Fix the header', status: 'thinking' }],
});
const changed = (value) =>
  typeof value === 'boolean'
    ? !value
    : typeof value === 'number'
      ? value + 1
      : value === null
        ? 'changed'
        : `${value}-changed`;
const freeze = (value) => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

test('identical IPC snapshots reuse the root without mutating either input', () => {
  const previous = freeze(fixture());
  const next = freeze(structuredClone(previous));
  assert.equal(reuseBrowserState(previous, next), previous);
  assert.equal(reuseBrowserState(previous, previous), previous);
});

test('picked elements keep their identity until one changes', () => {
  const element = {
    id: 'yk_a1b2c3',
    tabId: 'tab-1',
    url: 'http://localhost/',
    label: 'div',
    component: null,
    source: null,
  };
  const previous = freeze({ ...fixture(), agentElements: [element] });
  const same = freeze(structuredClone(previous));
  assert.equal(reuseBrowserState(previous, same), previous);
  const added = freeze({ ...structuredClone(previous), agentElements: [element, { ...element, id: 'yk_d4e5f6' }] });
  const result = reuseBrowserState(previous, added);
  assert.deepEqual(result.agentElements, added.agentElements);
  assert.equal(result.agentElements[0], previous.agentElements[0]);
});

test('agent lists keep their identity until an entry changes', () => {
  const previous = freeze(fixture());
  const busy = structuredClone(previous);
  busy.agentProjects[0].busy = true;
  busy.agentProjects.push({ id: 'project-2', directory: null, busy: false, waiting: false });
  const result = reuseBrowserState(previous, freeze(busy));
  assert.deepEqual(result, busy);
  assert.notEqual(result.agentProjects, previous.agentProjects);
  assert.equal(result.agentProviders, previous.agentProviders);
  assert.equal(result.agentBackgroundChats, previous.agentBackgroundChats);
  assert.equal(result.agentBackgroundChats[0], previous.agentBackgroundChats[0]);

  const finished = structuredClone(previous);
  finished.agentBackgroundChats[0].status = 'ready';
  finished.agentProviders = ['claude'];
  const next = reuseBrowserState(previous, freeze(finished));
  assert.deepEqual(next, finished);
  assert.equal(next.agentProjects, previous.agentProjects);
  assert.notEqual(next.agentBackgroundChats[0], previous.agentBackgroundChats[0]);
});

test('every tab field change reaches the renderer while other tabs remain stable', () => {
  const previous = freeze(fixture());
  for (const [key, value] of Object.entries(previous.tabs[1])) {
    if (typeof value === 'object' && value !== null) continue;
    const next = structuredClone(previous);
    next.tabs[1][key] = changed(value);
    freeze(next);
    const result = reuseBrowserState(previous, next);
    assert.deepEqual(result, next, key);
    assert.equal(result.tabs[0], previous.tabs[0], key);
    assert.notEqual(result.tabs[1], previous.tabs[1], key);
    assert.equal(result.listOrder, previous.listOrder, key);
    assert.equal(result.downloads, previous.downloads, key);
  }
});

test('nested tab changes invalidate only the changed value', () => {
  const previous = freeze(fixture());
  for (const nested of ['overrides', 'translation']) {
    for (const [key, value] of Object.entries(previous.tabs[1][nested])) {
      const next = structuredClone(previous);
      next.tabs[1][nested][key] = changed(value);
      const result = reuseBrowserState(previous, freeze(next));
      assert.deepEqual(result, next);
      assert.notEqual(result.tabs[1][nested], previous.tabs[1][nested]);
      assert.equal(
        result.tabs[1][nested === 'overrides' ? 'translation' : 'overrides'],
        previous.tabs[1][nested === 'overrides' ? 'translation' : 'overrides'],
      );
    }
  }
});

test('tab identity survives reorder, insertion and removal', () => {
  const previous = freeze(fixture());
  for (const ids of [['b', 'a'], ['b'], ['c', 'a', 'b'], []]) {
    const next = structuredClone(previous);
    next.tabs = ids.map(tab);
    next.listOrder = ids;
    const result = reuseBrowserState(previous, freeze(next));
    assert.deepEqual(result, next);
    for (const entry of result.tabs) {
      const old = previous.tabs.find((item) => item.id === entry.id);
      if (old) assert.equal(entry, old);
    }
  }
});

test('all window fields and nested summaries remain current while tabs are reused', () => {
  const previous = freeze(fixture());
  for (const [key, value] of Object.entries(previous)) {
    if (typeof value === 'object') continue;
    const next = structuredClone(previous);
    next[key] = changed(value);
    const result = reuseBrowserState(previous, freeze(next));
    assert.deepEqual(result, next, key);
    assert.equal(result.tabs, previous.tabs, key);
  }
  for (const nested of ['device', 'downloads', 'agentSession']) {
    for (const [key, value] of Object.entries(previous[nested])) {
      const next = structuredClone(previous);
      next[nested][key] = changed(value);
      const result = reuseBrowserState(previous, freeze(next));
      assert.deepEqual(result, next);
      assert.equal(result.tabs, previous.tabs);
      assert.notEqual(result[nested], previous[nested]);
    }
  }
  for (const [key, value] of [
    ['device', null],
    ['toolbarButtons', ['downloads', 'settings']],
    [
      'media',
      {
        tabId: 'a',
        title: 'Song',
        site: 'song.example',
        faviconUrl: null,
        duration: 200,
        position: 12,
        playing: true,
        canPrevious: false,
        canNext: true,
        updatedAt: 1,
      },
    ],
    ['listOrder', ['b', 'a']],
    ['selectedTabIds', ['a', 'b']],
    ['splitTabIds', ['a', 'b']],
  ]) {
    const next = structuredClone(previous);
    next[key] = value;
    assert.deepEqual(reuseBrowserState(previous, freeze(next)), next);
  }
});

test('live folders keep their identity until their content changes', () => {
  const folder = {
    id: 'f',
    title: 'Feed',
    collapsed: false,
    failed: false,
    unread: 0,
    items: [{ id: '1', title: 'One', unread: false }],
  };
  const previous = freeze({ ...fixture(), liveFolders: [folder] });
  const same = freeze(structuredClone(previous));
  assert.equal(reuseBrowserState(previous, same), previous);
  const changed = structuredClone(previous);
  changed.liveFolders[0].items[0].unread = true;
  const result = reuseBrowserState(previous, freeze(changed));
  assert.deepEqual(result.liveFolders, changed.liveFolders);
  assert.notEqual(result.liveFolders[0], previous.liveFolders[0]);
});

test('nested window fields and tab episodes keep their identity until they change', () => {
  const nested = {
    splitGroups: [['a', 'b']],
    splitWeights: [[0.4, 0.6], null],
    devToolsDivider: { x: 0, y: 0, width: 6, height: 400, value: 0.5, side: 'right' },
    bookmarksPanel: {
      folders: [{ id: 'f', title: 'Work', parentId: null }],
      bookmarks: [{ id: 'b', title: 'Docs', url: 'https://example.com/', folderId: 'f', icon: null }],
    },
    sidebarFooterItems: ['history', 'downloads'],
    frameTheme: { colors: ['#ff0000'], intensity: 50, texture: 'grain', textureStrength: 20 },
    spaces: [
      { id: 's', name: 'Home', icon: null, theme: { colors: [], intensity: 0, texture: 'none', textureStrength: 0 } },
    ],
  };
  const previous = freeze({ ...fixture(), ...nested });
  const withEpisode = structuredClone(previous);
  withEpisode.tabs[0].agentEpisode = { id: 'e', lines: ['TypeError'] };
  const base = reuseBrowserState(previous, freeze(withEpisode));
  assert.equal(reuseBrowserState(base, freeze(structuredClone(withEpisode))), base);

  const renamed = structuredClone(withEpisode);
  renamed.bookmarksPanel.bookmarks[0].title = 'Guide';
  renamed.tabs.reverse();
  const result = reuseBrowserState(base, freeze(renamed));
  assert.deepEqual(result, renamed);
  assert.equal(result.bookmarksPanel.folders, base.bookmarksPanel.folders);
  assert.notEqual(result.bookmarksPanel.bookmarks, base.bookmarksPanel.bookmarks);
  for (const key of Object.keys(nested).filter((key) => key !== 'bookmarksPanel'))
    assert.equal(result[key], base[key], key);
  assert.equal(result.tabs[1], base.tabs[0]);
  assert.equal(result.tabs[0], base.tabs[1]);
});

test('removed and replaced fields do not survive from the previous state', () => {
  const previous = freeze({ ...fixture(), splitWeights: [[0.5, 0.5]], frameTheme: { colors: ['#fff'], intensity: 1 } });
  const next = structuredClone(previous);
  delete next.splitWeights;
  next.frameTheme = { colors: ['#fff'], texture: 'dots' };
  next.toolbarButtons.pop();
  const result = reuseBrowserState(previous, freeze(next));
  assert.deepEqual(result, next);
  assert.equal(result.frameTheme.colors, previous.frameTheme.colors);
});

test('an animated tab list keeps its array until its order changes', () => {
  const keep = createOrderKeeper();
  const first = [tab('a'), tab('b')];
  assert.equal(keep('listed', first), first);
  const retitled = [{ ...first[0], title: 'Changed' }, first[1]];
  assert.equal(keep('listed', retitled), first);
  const moved = [first[1], first[0]];
  assert.equal(keep('listed', moved), moved);
  const added = [...moved, tab('c')];
  assert.equal(keep('listed', added), added);
  const closed = added.slice(0, 2);
  assert.equal(keep('listed', closed), closed);
  const pinned = [tab('a')];
  assert.equal(keep('pinned', pinned), pinned);
  assert.equal(keep('listed', [...closed]), closed);
});
