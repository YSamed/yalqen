import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import launchers from '../../../dist/main/app/web-app-launchers.js';
import { tempFolder } from '../../helpers/temp-folder.mjs';

const { WebAppLaunchers, desktopEntry, ico, icns, launcherFolder, launcherName } = launchers;
const FIRST = '11111111-1111-4111-8111-111111111111';
const SECOND = '22222222-2222-4222-8222-222222222222';
const WORK = '33333333-3333-4333-8333-333333333333';
const site = { manifestId: 'https://a.example/', startUrl: 'https://a.example/', scope: 'https://a.example/' };
const png = (size) => Buffer.from(`png ${size}`);
const onMac = { skip: process.platform !== 'darwin' && 'the launcher is signed with the tools of macOS' };

function fixture(platform, { executable = '/opt/yalqen/yalqen', profileId = 'default', root } = {}) {
  root ??= tempFolder('launchers');
  const folder = path.join(root, 'launchers');
  const iconFolder = path.join(root, 'icons');
  const shortcuts = {
    writeShortcutLink(file, operation, options) {
      assert.equal(operation, 'create');
      fs.writeFileSync(file, JSON.stringify(options));
      return true;
    },
    readShortcutLink: (file) => JSON.parse(fs.readFileSync(file, 'utf8')),
  };
  const system = { platform, folder, iconFolder, executable, profileId, shortcuts };
  return { root, folder, iconFolder, system, launchers: new WebAppLaunchers(system) };
}

test('the name of a site becomes a safe file name', () => {
  assert.equal(launcherName('Mail: a/b\\c'), 'Mail a b c');
  assert.equal(launcherName('../../.ssh'), 'ssh');
  assert.equal(launcherName('CON'), 'App CON');
  assert.equal(launcherName('com1.app'), 'App com1.app');
  assert.equal(launcherName('...'), 'App');
  assert.equal(launcherName('evil\u202Egpj.exe\n'), 'evil gpj.exe');
  assert.equal([...launcherName('🙂'.repeat(80))].length, 50);
  assert.equal(launcherName('x'.repeat(49) + ' .y'), 'x'.repeat(49));
});

test('launchers go to the folder of the person on each system', () => {
  const folders = { home: '/home/a', appData: '/data' };
  assert.equal(launcherFolder('darwin', folders, {}), path.join('/home/a', 'Applications', 'Yalqen Apps'));
  assert.match(launcherFolder('win32', folders, {}), /Start Menu.Programs.Yalqen Apps$/);
  assert.equal(launcherFolder('linux', folders, {}), path.join('/home/a', '.local', 'share', 'applications'));
  assert.equal(launcherFolder('linux', folders, { XDG_DATA_HOME: '/xdg' }), path.join('/xdg', 'applications'));
  assert.equal(
    launcherFolder('linux', folders, { XDG_DATA_HOME: 'relative' }),
    path.join('/home/a', '.local', 'share', 'applications'),
  );
});

test('a desktop entry keeps the name and the path of the program from adding anything', () => {
  const entry = desktopEntry('A\\nB', '/opt/my "$apps"/100%`x`\\y', `--yalqen-web-app=${FIRST}`, '/icons/a.png');
  assert.ok(entry.includes('\nName=A\\\\nB\n'));
  assert.ok(
    entry.includes(`\nExec="/opt/my \\\\"\\\\$apps\\\\"/100%%\\\\\`x\\\\\`\\\\\\\\y" --yalqen-web-app=${FIRST}\n`),
  );
});

test('Linux launchers follow a renamed AppImage and leave other files alone', async () => {
  const { root, folder, iconFolder, launchers } = fixture('linux', { executable: '/apps/Yalqen-1.AppImage' });
  const app = { ...site, id: FIRST, name: 'Mail\nExec=evil' };
  fs.mkdirSync(folder);
  const other = path.join(folder, 'mine.desktop');
  fs.writeFileSync(other, `Exec=yalqen --yalqen-web-app=${FIRST}`);
  assert.equal(await launchers.create(app, png), true);
  const file = path.join(folder, `yalqen-app-${FIRST}.desktop`);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.match(/^Exec=/gm).length, 1);
  assert.ok(text.includes(`Exec="/apps/Yalqen-1.AppImage" --yalqen-profile=default --yalqen-web-app=${FIRST}\n`));
  assert.equal(fs.readFileSync(path.join(iconFolder, `${FIRST}.png`), 'utf8'), 'png 512');

  const updated = fixture('linux', { executable: '/apps/Yalqen-2.AppImage', root }).launchers;
  updated.refresh([app, { ...app, id: SECOND }]);
  assert.match(fs.readFileSync(file, 'utf8'), /Exec="\/apps\/Yalqen-2\.AppImage"/);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['mine.desktop', path.basename(file)]);

  assert.equal(updated.remove(SECOND), true);
  assert.ok(fs.existsSync(file));
  assert.equal(updated.remove(FIRST), true);
  assert.deepEqual(fs.readdirSync(folder), ['mine.desktop']);
  assert.deepEqual(fs.readdirSync(iconFolder), []);
});

test('Windows shortcuts with the same name stay apart and only the own one is removed', async () => {
  const { root, folder, launchers } = fixture('win32', { executable: 'C:\\Yalqen\\Yalqen.exe' });
  const work = fixture('win32', { profileId: WORK, root }).launchers;
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'Mail.lnk'), 'not a shortcut of Yalqen');
  assert.equal(await launchers.create({ ...site, id: FIRST, name: 'Mail' }, png), true);
  assert.equal(await launchers.create({ ...site, id: FIRST, name: 'Mail' }, png), true);
  assert.equal(await work.create({ ...site, id: SECOND, name: 'Mail' }, png), true);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['Mail 2.lnk', 'Mail 3.lnk', 'Mail.lnk']);
  const shortcut = JSON.parse(fs.readFileSync(path.join(folder, 'Mail 2.lnk'), 'utf8'));
  assert.equal(shortcut.target, 'C:\\Yalqen\\Yalqen.exe');
  assert.equal(shortcut.args, `--yalqen-profile=default --yalqen-web-app=${FIRST}`);
  assert.deepEqual(fs.readFileSync(shortcut.icon), ico(png));
  assert.equal(launchers.removeProfile('default'), false);
  assert.equal(launchers.removeProfile(WORK), true);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['Mail 2.lnk', 'Mail.lnk']);
  assert.equal(launchers.remove(FIRST), true);
  assert.deepEqual(fs.readdirSync(folder), ['Mail.lnk']);
});

test('macOS launchers are valid signed bundles that pass only ids', onMac, async () => {
  const executable = "/Applications/It's $(here).app/Contents/MacOS/Yalqen";
  const { root, folder, launchers } = fixture('darwin', { executable });
  const mine = path.join(folder, 'A & B.app');
  fs.mkdirSync(mine, { recursive: true });
  fs.symlinkSync(root, path.join(folder, 'link.app'));
  assert.equal(await launchers.create({ ...site, id: FIRST, name: 'A & B' }, png), true);
  assert.equal(await launchers.create({ ...site, id: SECOND, name: 'A & <B>' }, png), true);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['A & B 2.app', 'A & B 3.app', 'A & B.app', 'link.app']);
  const bundle = path.join(folder, 'A & B 2.app');
  const run = (file, ...args) => execFileSync(file, args, { encoding: 'utf8', stdio: 'pipe' });
  run('/usr/bin/codesign', '--verify', '--strict', '--deep', bundle);
  const plist = JSON.parse(run('/usr/bin/plutil', '-convert', 'json', '-o', '-', `${bundle}/Contents/Info.plist`));
  assert.equal(plist.CFBundleName, 'A & B');
  assert.equal(plist.CFBundleIdentifier, `com.yalqen.browser.app.${FIRST}`);
  assert.equal(plist.LSUIElement, true);
  const script = path.join(bundle, 'Contents/MacOS/launcher');
  run('/bin/sh', '-n', script);
  // Runs the script with the opener replaced, so nothing starts.
  const dry = fs.readFileSync(script, 'utf8').replaceAll('exec /usr/bin/open', "exec printf '%s|'");
  const args = `--args|--yalqen-profile=default|--yalqen-web-app=${FIRST}|`;
  assert.equal(run('/bin/sh', '-c', dry), `-n|-b|com.yalqen.browser|${args}`);
  assert.equal(
    run('/bin/sh', '-c', dry.replace('[ -d "$yalqen" ]', 'true')),
    `-n|-a|/Applications/It's $(here).app|${args}`,
  );
  assert.equal(launchers.remove(FIRST), true);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['A & B 3.app', 'A & B.app', 'link.app']);
});

test('a launcher that cannot be written or removed is reported and leaves nothing half made', async () => {
  const blocked = fixture('linux');
  fs.writeFileSync(blocked.folder, 'a file where the folder should be');
  assert.equal(await blocked.launchers.create({ ...site, id: FIRST, name: 'Mail' }, png), false);
  assert.equal(blocked.launchers.remove(FIRST), false);

  const refused = fixture('win32');
  refused.system.shortcuts.writeShortcutLink = () => false;
  assert.equal(await refused.launchers.create({ ...site, id: FIRST, name: 'Mail' }, png), false);
  assert.deepEqual(fs.readdirSync(refused.iconFolder), []);
  assert.equal(await refused.launchers.create({ ...site, id: 'a; rm -rf', name: 'Mail' }, png), false);
  assert.equal(refused.launchers.remove('../..'), false);
});

test('an icon file holds each picture with its size', () => {
  const data = icns(png);
  assert.equal(data.toString('latin1', 0, 4), 'icns');
  assert.equal(data.readUInt32BE(4), data.length);
  const single = ico(png);
  assert.equal(single.readUInt32LE(14), png(256).length);
  assert.equal(single.subarray(single.readUInt32LE(18)).toString(), 'png 256');
});
