import fs from 'node:fs';
import os from 'node:os';
import { app } from 'electron';
import { t } from '../../shared/i18n.js';
import { IS_MAC } from '../platform.js';
import type { AppContext } from '../window/window-context.js';
import type { WindowPageTools } from '../window/window-page-tools.js';
import type { YalqenWindow } from '../window/window.js';
import { REPO_URL } from './repo-prompt.js';

const PASTE_HINT = '<!-- Paste the screenshot below this line. -->\n';

/** `name` is the Windows product name, or the text of /etc/os-release on Linux. */
export function systemName(platform: string, version: string, arch: string, name: string): string {
  if (platform === 'darwin') return `macOS ${version} on ${arch === 'arm64' ? 'Apple Silicon' : 'Intel'}`;
  if (platform === 'win32') {
    // The registry still calls Windows 11 "Windows 10"; its builds start at 22000.
    const product = Number(version.split('.')[2]) >= 22000 ? name.replace('Windows 10', 'Windows 11') : name;
    return `${product} ${version} ${arch}`;
  }
  const distribution = /^PRETTY_NAME=(["']?)([^"'\n]{1,80})\1$/m.exec(name)?.[2];
  return `${distribution ?? `Linux ${version}`} ${arch}`;
}

/** The form is public, so the link carries nothing about pages, tabs, settings or the person. */
export function reportUrl(version: string, system: string, screenshot: boolean): string {
  const url = new URL(`${REPO_URL}/issues/new`);
  url.search = new URLSearchParams({
    template: 'bug_report.yml',
    version,
    system,
    ...(screenshot ? { extra: PASTE_HINT } : {}),
  }).toString();
  return url.href;
}

function currentSystem(): string {
  let name = os.version();
  if (process.platform === 'linux') {
    try {
      name = fs.readFileSync('/etc/os-release', 'utf8');
    } catch {}
  }
  const arch = app.runningUnderARM64Translation ? 'arm64' : process.arch;
  return systemName(process.platform, process.getSystemVersion(), arch, name);
}

export async function reportProblem(
  owner: YalqenWindow,
  context: Pick<AppContext, 'confirmDialog' | 'openMainTab'>,
  tools: Pick<WindowPageTools, 'captureWindowArea'>,
): Promise<void> {
  const answer = await context.confirmDialog.ask(
    owner.window,
    {
      icon: 'warning',
      title: t('report.title'),
      message: t('report.message'),
      items: [],
      confirmLabel: t('report.withScreenshot'),
      cancelLabel: t('window.cancel'),
      alwaysLabel: t('report.withoutScreenshot'),
    },
    owner.tabs.activeContents() ?? undefined,
  );
  if (answer === false) return;
  const screenshot = answer === true;
  if (screenshot && !(await tools.captureWindowArea())) return;
  const target = context.openMainTab(reportUrl(app.getVersion(), currentSystem(), screenshot));
  if (!screenshot) return;
  target.tabs.activeContents()?.once('dom-ready', () => {
    target.showNotice([t('report.copied'), t('report.paste', { key: IS_MAC ? '⌘V' : 'Ctrl+V' })]);
  });
}
