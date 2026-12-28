import assert from 'node:assert/strict';
import { app } from 'electron';
import spaceMenus from '../../../dist/main/window/space-menus.js';

// The menu of the empty part of the sidebar, in a regular window and in one that keeps nothing.
function openMenu({ isPrivate = false } = {}) {
  const opened = [];
  let template = [];
  const owner = {
    isPrivate,
    webApp: null,
    tabs: {
      activeSpaceId: 'default',
      activeTabId: null,
      state: () => ({ tabs: [] }),
      open: (...args) => opened.push(args),
    },
  };
  const appContext = {
    settings: { get: () => ({ shortcuts: {}, panelCollapsed: false }) },
    closedTabs: [],
  };
  const menus = new spaceMenus.SpaceMenus(
    owner,
    appContext,
    () => [],
    {},
    (items) => (template = items),
  );
  menus.openSidebarContextMenu();
  return { template, opened };
}

app
  .whenReady()
  .then(() => {
    const { template, opened } = openMenu();
    assert.deepEqual(
      template.slice(0, 2).map(({ label }) => label),
      ['New Tab', 'New Private Tab'],
    );
    template[1].click();
    assert.deepEqual(opened, [['yalqen://newtab/', { isPrivate: true }]]);

    const inPrivate = openMenu({ isPrivate: true }).template;
    assert.equal(
      inPrivate.some(({ label }) => label === 'New Private Tab'),
      false,
    );
    console.log('PASS: the sidebar menu opens a private tab in a regular window');
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
