import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import downloads from '../../../dist/main/library/downloads.js';
import formatBytesModule from '../../../dist/shared/format-bytes.js';
import downloadsPage from '../../../dist/main/pages/downloads-page.js';
import i18n from '../../../dist/shared/i18n.js';
import { tempFolder } from '../../helpers/temp-folder.mjs';

i18n.setLocale('tr');

const { DownloadStore, downloadCommands, downloadStatus, downloadsSummary, uniquePath } = downloads;
const { formatBytes } = formatBytesModule;
const { renderDownloads } = downloadsPage;

const entry = (overrides = {}) => ({
  id: 'a',
  url: 'https://files.example.com/report.pdf',
  filename: 'report.pdf',
  savePath: '/tmp/report.pdf',
  state: 'completed',
  receivedBytes: 2048,
  totalBytes: 2048,
  startedAt: 1,
  ...overrides,
});

const withDir = (run) => run(tempFolder('downloads'));

test('taken names are numbered and paths cannot leave the folder', () => {
  const taken = new Set([path.join('/d', 'a.zip'), path.join('/d', 'a (1).zip')]);
  assert.equal(
    uniquePath('/d', 'a.zip', (file) => taken.has(file)),
    path.join('/d', 'a (2).zip'),
  );
  assert.equal(
    uniquePath('/d', 'b.zip', (file) => taken.has(file)),
    path.join('/d', 'b.zip'),
  );
  assert.equal(
    uniquePath('/d', '../../etc/passwd', () => false),
    path.join('/d', 'passwd'),
  );
  assert.equal(
    uniquePath('/d', '.hidden', () => false),
    path.join('/d', 'hidden'),
  );
  assert.equal(
    uniquePath('/d', '', () => false),
    path.join('/d', 'indirme'),
  );
});

test('sizes and states read naturally', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1,5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5 MB');
  assert.equal(
    downloadStatus(entry({ state: 'progressing', receivedBytes: 512, totalBytes: 2048 })),
    '%25 · 512 B / 2 KB',
  );
  assert.equal(downloadStatus(entry({ state: 'progressing', receivedBytes: 512, totalBytes: 0 })), '512 B');
  assert.equal(downloadStatus(entry({ state: 'paused', receivedBytes: 512 })), 'Duraklatıldı · 512 B / 2 KB');
  assert.equal(downloadStatus(entry()), 'Tamamlandı · 2 KB');
  assert.equal(downloadStatus(entry({ state: 'interrupted' })), 'Başarısız');
});

test('the toolbar summary counts running downloads', () => {
  assert.deepEqual(downloadsSummary([entry()]), { active: 0, progress: null });
  assert.deepEqual(
    downloadsSummary([
      entry({ state: 'progressing', receivedBytes: 100, totalBytes: 400 }),
      entry({ state: 'paused', receivedBytes: 100, totalBytes: 400 }),
    ]),
    { active: 2, progress: 0.25 },
  );
  assert.deepEqual(downloadsSummary([entry({ state: 'progressing', totalBytes: 0 })]), { active: 1, progress: null });
});

test('the store counts every download that starts', () => {
  withDir((dir) => {
    const store = new DownloadStore(dir);
    assert.equal(store.summary().started, 0);
    store.add(entry({ id: 'a' }));
    store.add(entry({ id: 'b' }));
    store.add(entry({ id: 'shot', screenshot: true }));
    store.remove('a');
    assert.equal(store.summary().started, 2);
    assert.equal(new DownloadStore(dir).summary().started, 0);
  });
});

test('the store counts downloads that finish, but not screenshots or failures', () => {
  withDir((dir) => {
    const store = new DownloadStore(dir);
    store.add(entry({ id: 'a', state: 'progressing' }));
    store.add(entry({ id: 'b', state: 'progressing' }));
    store.add(entry({ id: 'shot', state: 'progressing', screenshot: true }));
    store.update('a', { state: 'completed' });
    store.update('a', { state: 'completed' });
    store.update('b', { state: 'interrupted' });
    store.update('shot', { state: 'completed' });
    assert.equal(store.summary().completed, 1);
  });
});

test('the list persists and running downloads come back as failed', () => {
  withDir((dir) => {
    const store = new DownloadStore(dir);
    store.add(entry({ id: 'done' }));
    store.add(entry({ id: 'running', state: 'progressing', receivedBytes: 10 }));
    store.update('running', { receivedBytes: 20 });
    assert.equal(store.get('running').receivedBytes, 20);
    assert.deepEqual(
      store.list().map((item) => item.id),
      ['running', 'done'],
    );
    store.saveNow();

    const reloaded = new DownloadStore(dir);
    assert.deepEqual(
      reloaded.list().map((item) => [item.id, item.state]),
      [
        ['running', 'interrupted'],
        ['done', 'completed'],
      ],
    );
    reloaded.remove('done');
    reloaded.clearFinished();
    reloaded.saveNow();
    assert.deepEqual(new DownloadStore(dir).list(), []);
  });
});

test('each download offers the commands that fit its state', () => {
  const labels = (value) => downloadCommands(value).map(([, label]) => label);
  assert.deepEqual(labels(entry({ state: 'progressing', receivedBytes: 1, totalBytes: 2 })), ['Duraklat', 'İptal et']);
  assert.deepEqual(labels(entry()), ['Aç', 'Klasörde göster', 'Listeden kaldır']);
});

test('the downloads page escapes names and links to its commands', () => {
  const html = renderDownloads([entry({ id: 'x y', filename: '<b>.pdf' })]);
  assert.ok(!html.includes('<b>.pdf'));
  assert.ok(html.includes('yalqen://downloads/open?id=x%20y'));
  assert.ok(html.includes('yalqen://downloads/clear'));
  assert.match(renderDownloads([]), /Henüz indirilen bir dosya yok/);
});

test('downloads of private tabs are listed but never saved', () => {
  withDir((dir) => {
    const store = new DownloadStore(dir);
    store.add(entry({ id: 'normal' }));
    store.add(entry({ id: 'secret', private: true }));
    assert.deepEqual(
      store.list().map((item) => item.id),
      ['secret', 'normal'],
    );
    store.saveNow();
    assert.deepEqual(
      new DownloadStore(dir).list().map((item) => item.id),
      ['normal'],
    );
    store.removePrivate();
    assert.deepEqual(
      store.list().map((item) => item.id),
      ['normal'],
    );
  });
});

test('each space profile lists, counts and clears only its own downloads', () => {
  const root = tempFolder('downloads-profile');
  const store = new DownloadStore(root);
  store.add(entry({ id: 'shared' }));
  store.add(entry({ id: 'space', profile: 'p1' }));
  store.add(entry({ id: 'running', profile: 'p1', state: 'progressing' }));
  assert.deepEqual(
    store.list(null).map(({ id }) => id),
    ['shared'],
  );
  assert.deepEqual(
    store.list('p1').map(({ id }) => id),
    ['running', 'space'],
  );
  assert.equal(store.list().length, 3);
  assert.equal(store.summary(null).active, 0);
  assert.equal(store.summary('p1').active, 1);
  store.clearFinished('p1');
  assert.deepEqual(
    store.list().map(({ id }) => id),
    ['running', 'shared'],
  );
  store.saveNow();
  assert.deepEqual(
    new DownloadStore(root).list('p1').map(({ id }) => id),
    ['running'],
  );
  store.removeProfile('p1');
  assert.deepEqual(
    store.list().map(({ id }) => id),
    ['running', 'shared'],
  );
});
