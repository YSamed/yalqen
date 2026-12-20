import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { app, BaseWindow, session } from 'electron';
import { registerBeforeQuit, registerWillQuit, removeDirectory } from '../../helpers/cleanup-tasks.mjs';
import tabs from '../../../dist/main/tabs/tabs.js';

const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yalqen-pinned-home-')));
app.setPath('userData', profile);
const deadline = setTimeout(() => app.exit(1), 30000);
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const server = http.createServer((req, res) => {
  const port = server.address().port;
  if (req.url === '/bounce') {
    res.writeHead(302, { Location: `http://localhost:${port}/redirected` });
    res.end();
    return;
  }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<title>Pinned home test</title>
    <a id="same" href="/inbox/1">same site</a>
    <a id="bounce" href="/bounce">redirect</a>
    <a id="away" href="http://localhost:${port}/elsewhere">other site</a>
    <a id="blank" target="_blank" href="http://localhost:${port}/blank">other site in a new tab</a>`);
});

let stayHome = true;
let linksPeek = true;
let favorite = null;
const peeked = [];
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
    const port = server.address().port;
    const home = `http://127.0.0.1:${port}/home`;
    const window = new BaseWindow({ show: false });
    tabManager = new tabs.TabManager({
      window,
      session: session.fromPartition('pinned-home'),
      privateSession: session.fromPartition('private-pinned-home'),
      closed: [],
      isBookmarked: () => false,
      hasCertificateException: () => false,
      agentScope: () => false,
      upgradeHttp: () => null,
      onChange() {},
      onHtmlFullScreenChange() {},
      onPrivateEnded() {},
      freezeBackground: () => false,
      pinnedTabsStayHome: () => stayHome,
      linkPeek: () => linksPeek,
      isFavorite: (url) => url === favorite,
      popupsAllowed: () => true,
      onPeek: (url) => peeked.push(url),
      onVisit: () => null,
      onVisitTitle() {},
      onVisitFavicon() {},
      zoomFor: () => 1,
      translation: () => ({ enabled: false, language: 'en' }),
      confirmUnload: () => true,
    });
    const urlOf = (id) => tabManager.snapshotFor(id)?.url ?? '';
    const loaded = (id, url) => eventually(() => urlOf(id) === url && !tabManager.snapshotFor(id).loading, url);
    const clicks = {
      same: "setTimeout(() => document.getElementById('same').click())",
      away: "setTimeout(() => document.getElementById('away').click())",
      blank: "setTimeout(() => document.getElementById('blank').click())",
      bounce: "setTimeout(() => document.getElementById('bounce').click())",
    };
    const click = (id, link) => tabManager.find(id).view.webContents.executeJavaScript(clicks[link]);

    const other = tabManager.open(`http://127.0.0.1:${port}/other`);
    await loaded(other, `http://127.0.0.1:${port}/other`);
    const pinned = tabManager.open(home);
    await loaded(pinned, home);
    tabManager.togglePin(pinned);
    assert.equal(tabManager.snapshotFor(pinned).pinned, true);

    await click(pinned, 'same');
    await loaded(pinned, `http://127.0.0.1:${port}/inbox/1`);
    const count = tabManager.tabs.length;

    await click(pinned, 'away');
    await eventually(() => peeked.at(-1) === `http://localhost:${port}/elsewhere`, 'a peek for the other site');
    await click(pinned, 'blank');
    await eventually(() => peeked.at(-1) === `http://localhost:${port}/blank`, 'a peek for a new-tab link');
    await click(pinned, 'bounce');
    await eventually(() => peeked.at(-1) === `http://localhost:${port}/redirected`, 'a peek for the redirect');
    assert.equal(peeked.length, 3);
    assert.equal(tabManager.tabs.length, count);
    assert.equal(tabManager.activeId, pinned);
    assert.equal(urlOf(pinned), `http://127.0.0.1:${port}/inbox/1`);

    tabManager.activate(other);
    await click(pinned, 'away');
    await eventually(() => tabManager.tabs.length === count + 1, 'a new tab for a link in a background pinned tab');
    const away = tabManager.activeId;
    await loaded(away, `http://localhost:${port}/elsewhere`);
    assert.equal(tabManager.snapshotFor(away).pinned, false);
    assert.equal(peeked.length, 3);
    tabManager.close(away);
    tabManager.activate(pinned);

    linksPeek = false;
    for (const [link, target] of [
      ['away', 'elsewhere'],
      ['blank', 'blank'],
      ['bounce', 'redirected'],
    ]) {
      await click(pinned, link);
      await eventually(() => tabManager.activeId !== pinned, `a new tab for ${link} with the peek off`);
      const opened = tabManager.activeId;
      await loaded(opened, `http://localhost:${port}/${target}`);
      assert.equal(tabManager.snapshotFor(opened).pinned, false);
      assert.equal(urlOf(pinned), `http://127.0.0.1:${port}/inbox/1`);
      tabManager.close(opened);
      tabManager.activate(pinned);
    }
    assert.equal(peeked.length, 3);

    tabManager.navigate(`http://localhost:${port}/typed`);
    await eventually(() => tabManager.activeId !== pinned, 'a new tab for the typed address');
    await loaded(tabManager.activeId, `http://localhost:${port}/typed`);
    assert.equal(urlOf(pinned), `http://127.0.0.1:${port}/inbox/1`);
    tabManager.activate(pinned);
    tabManager.navigate(`http://127.0.0.1:${port}/inbox/2`);
    await loaded(pinned, `http://127.0.0.1:${port}/inbox/2`);
    assert.equal(tabManager.activeId, pinned);

    tabManager.activate(other);
    assert.equal(tabManager.discard(pinned), true);
    tabManager.activate(pinned);
    await loaded(pinned, home);

    stayHome = false;
    const before = tabManager.tabs.length;
    await click(pinned, 'away');
    await loaded(pinned, `http://localhost:${port}/elsewhere`);
    assert.equal(tabManager.tabs.length, before);
    tabManager.activate(other);
    assert.equal(tabManager.discard(pinned), true);
    tabManager.activate(pinned);
    await loaded(pinned, `http://localhost:${port}/elsewhere`);

    linksPeek = true;
    peeked.length = 0;
    favorite = `http://127.0.0.1:${port}/favorite`;
    tabManager.openOrActivate(favorite);
    const fav = tabManager.activeId;
    await loaded(fav, favorite);
    const press = () => (tabManager.find(fav).activatedAt = Date.now());
    press();
    await click(fav, 'same');
    await loaded(fav, `http://127.0.0.1:${port}/inbox/1`);
    press();
    await click(fav, 'away');
    await eventually(() => peeked.at(-1) === `http://localhost:${port}/elsewhere`, 'a peek from a favorite');
    press();
    await click(fav, 'blank');
    await eventually(() => peeked.at(-1) === `http://localhost:${port}/blank`, 'a peek for a favorite new-tab link');
    assert.equal(urlOf(fav), `http://127.0.0.1:${port}/inbox/1`);
    tabManager.openChatLink('https://chat.example/');
    assert.equal(peeked.at(-1), 'https://chat.example/');
    assert.equal(peeked.length, 3);

    tabManager.find(fav).activatedAt = 0;
    await click(fav, 'away');
    await loaded(fav, `http://localhost:${port}/elsewhere`);
    tabManager.navigate(favorite);
    await loaded(fav, favorite);
    linksPeek = false;
    press();
    await click(fav, 'away');
    await loaded(fav, `http://localhost:${port}/elsewhere`);
    const beforeChat = tabManager.tabs.length;
    tabManager.openChatLink(`http://127.0.0.1:${port}/chat`);
    assert.equal(tabManager.tabs.length, beforeChat + 1);
    assert.equal(peeked.length, 3);

    console.log(
      'PASS: pinned tabs keep their site: links and redirects to other sites open in a peek, typed addresses and background links open new tabs, links open new tabs when the peek is off, reloads start at the pinned address, and the setting turns it off; favorites and chat links peek unless the peek is off',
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
