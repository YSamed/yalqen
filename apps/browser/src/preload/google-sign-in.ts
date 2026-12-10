import { contextBridge } from 'electron';

// Google rejects sign-in ("This browser or app may not be secure") when window.chrome lacks app, csi and loadTimes,
// which Chrome has and Electron does not; all three are needed (issue #608).
function installChromeApis(): void {
  const host = window as unknown as { chrome?: Record<string, unknown> };
  const chrome = host.chrome ?? {};
  host.chrome = chrome;
  if (chrome.app) return;
  const timeOrigin = performance.timeOrigin;
  chrome.app = {
    isInstalled: false,
    InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
    RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
    getDetails: function getDetails() {
      return null;
    },
    getIsInstalled: function getIsInstalled() {
      return false;
    },
    installState: function installState(callback?: (state: string) => void) {
      callback?.('not_installed');
    },
    runningState: function runningState() {
      return 'cannot_run';
    },
  };
  chrome.csi = function csi() {
    return { startE: timeOrigin, onloadT: timeOrigin, pageT: performance.now(), tran: 15 };
  };
  chrome.loadTimes = function loadTimes() {
    const start = timeOrigin / 1000;
    return {
      requestTime: start,
      startLoadTime: start,
      commitLoadTime: start,
      finishDocumentLoadTime: start,
      finishLoadTime: start,
      firstPaintTime: start,
      firstPaintAfterLoadTime: 0,
      navigationType: 'Other',
      wasFetchedViaSpdy: true,
      wasNpnNegotiated: true,
      npnNegotiatedProtocol: 'h2',
      wasAlternateProtocolAvailable: false,
      connectionInfo: 'h2',
    };
  };
}

contextBridge.executeInMainWorld({ func: installChromeApis });
