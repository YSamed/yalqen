import type {
  BeforeSendResponse,
  HeadersReceivedResponse,
  OnBeforeSendHeadersListenerDetails,
  OnHeadersReceivedListenerDetails,
  Session,
} from 'electron';

export type SendStage = (
  details: OnBeforeSendHeadersListenerDetails,
  headers: Record<string, string>,
) => Record<string, string> | null;

export type ReceiveStage = (
  details: OnHeadersReceivedListenerDetails,
  headers: Record<string, string[]>,
) => HeadersReceivedResponse | null | Promise<HeadersReceivedResponse | null>;

interface Stages {
  send: Map<number, SendStage>;
  receive: Map<number, ReceiveStage>;
}

const sessions = new WeakMap<Session, Stages>();

const sorted = <T>(stages: Map<number, T>) => [...stages].sort(([a], [b]) => a - b).map(([, stage]) => stage);

// Electron keeps one listener per webRequest event, so cookie rules, sign-in headers, the ad blocker
// and extension rules each add a stage here instead of replacing each other's listener.
function runSendStages(stages: readonly SendStage[], details: OnBeforeSendHeadersListenerDetails): BeforeSendResponse {
  let headers = details.requestHeaders;
  let changed = false;
  for (const stage of stages) {
    const next = stage(details, headers);
    if (next) {
      headers = next;
      changed = true;
    }
  }
  return changed ? { requestHeaders: headers } : {};
}

async function runReceiveStages(
  stages: readonly ReceiveStage[],
  details: OnHeadersReceivedListenerDetails,
): Promise<HeadersReceivedResponse> {
  let headers = details.responseHeaders ?? {};
  let changed = false;
  for (const stage of stages) {
    const result = await stage({ ...details, responseHeaders: headers }, headers);
    if (result?.cancel) return { cancel: true };
    if (result?.responseHeaders) {
      headers = Object.fromEntries(
        Object.entries(result.responseHeaders).map(([name, value]) => [name, Array.isArray(value) ? value : [value]]),
      );
      changed = true;
    }
  }
  return changed ? { responseHeaders: headers } : {};
}

function stagesOf(session: Session): Stages {
  let stages = sessions.get(session);
  if (!stages) {
    stages = { send: new Map(), receive: new Map() };
    sessions.set(session, stages);
  }
  return stages;
}

// Every stage change attaches again, so the order is sorted once here instead of on every request. Any listener
// sends every request of the session through the main process, so an event with no stage keeps no listener.
function attachSendStages(session: Session): void {
  const order = sorted(stagesOf(session).send);
  session.webRequest.onBeforeSendHeaders(
    order.length > 0 ? (details, callback) => callback(runSendStages(order, details)) : null,
  );
}

function attachReceiveStages(session: Session): void {
  const order = sorted(stagesOf(session).receive);
  session.webRequest.onHeadersReceived(
    order.length > 0
      ? (details, callback) => {
          runReceiveStages(order, details).then(callback, (error: unknown) => {
            console.warn('[headers] a response stage failed:', error);
            callback({});
          });
        }
      : null,
  );
}

export function setSendStage(session: Session, order: number, stage: SendStage | null): void {
  const { send } = stagesOf(session);
  if (stage) send.set(order, stage);
  else send.delete(order);
  attachSendStages(session);
}

export function setReceiveStage(session: Session, order: number, stage: ReceiveStage | null): void {
  const { receive } = stagesOf(session);
  if (stage) receive.set(order, stage);
  else receive.delete(order);
  attachReceiveStages(session);
}

export const HEADER_STAGE = { cookies: 20, adBlock: 30, extensions: 40, localFiles: 50, drm: 60 } as const;
