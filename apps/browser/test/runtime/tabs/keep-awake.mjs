import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';
import keepAwake from '../../../dist/main/tabs/keep-awake.js';
import memorySaver from '../../../dist/main/tabs/memory-saver.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-keep-awake-')));
app.setPath('userData', path.join(profile, 'profile'));
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Keep awake</title><p>Page</p>');
});

let tabManager;
async function eventually(predicate, label) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > 5000) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

app
  .whenReady()
  .then(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    // localhost and 127.0.0.1 are different sites, so one can be kept awake and the other not.
    const awakeSite = `http://localhost:${port}/`;
    const otherSite = `http://127.0.0.1:${port}/`;
    let awakeList = [`http://localhost:${port}`];
    const window = new BaseWindow({ show: false, width: 1200, height: 800 });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('keep-awake'),
      privateSession: session.fromPartition('private-keep-awake'),
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => true,
      keepAwake: (url) => keepAwake.keepsAwake(awakeList, url),
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    tabManager.setPageLayout({ x: 0, y: 0, width: 1000, height: 700 }, 0);
    const opened = async (url) => {
      const id = tabManager.open(url);
      await eventually(() => tabManager.snapshotFor(id)?.url === url && !tabManager.snapshotFor(id).loading, url);
      return id;
    };
    const awake = await opened(awakeSite);
    const pinned = await opened(otherSite);
    tabManager.togglePin(pinned);
    const plain = await opened(otherSite);
    await opened(otherSite);

    const longAgo = Date.now() - 60 * 60_000;
    for (const id of [awake, pinned, plain]) tabManager.find(id).inactiveSince = longAgo;
    tabManager.applyFreezeSetting();
    await eventually(() => tabManager.find(plain).frozen, 'an idle plain tab freezes');
    assert.equal(tabManager.find(awake).frozen, false);
    assert.equal(tabManager.find(pinned).frozen, false);

    const candidates = () => Object.fromEntries(tabManager.discardCandidates().map((item) => [item.id, item]));
    assert.equal(candidates()[awake].keepAwake, true);
    assert.equal(candidates()[pinned].keepAwake, false);
    assert.equal(memorySaver.pressureVictim(Object.values(candidates()), Date.now()).id, plain);

    assert.equal(tabManager.discardInactive(Date.now(), 30), 1);
    assert.equal(tabManager.find(plain).view, null);
    assert.ok(tabManager.find(pinned).view, 'the timer leaves the pinned tab running');
    assert.ok(tabManager.find(awake).view, 'the timer leaves the site kept awake running');
    assert.equal(
      memorySaver.pressureVictim(Object.values(candidates()), Date.now()).id,
      pinned,
      'under pressure the pinned tab goes once no plain tab is left',
    );

    awakeList = [];
    tabManager.applyFreezeSetting();
    await eventually(() => tabManager.find(awake).frozen, 'a site freezes again once it is taken off the list');
    awakeList = [`http://localhost:${port}`];
    tabManager.applyFreezeSetting();
    await eventually(() => !tabManager.find(awake).frozen, 'a site added to the list wakes up');
    console.log(
      'PASS: sites kept awake never freeze or unload, pinned tabs run until memory runs low and go after plain tabs, and list changes apply at once',
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => app.quit());

registerBeforeQuit(() => {
  clearTimeout(deadline);
  tabManager?.destroyAll();
  server.close();
});

registerWillQuit(async () => {
  await removeDirectory(profile);
});
