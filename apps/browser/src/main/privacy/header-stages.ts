import type {
  BeforeSendResponse,
  HeadersReceivedResponse,
  OnBeforeSendHeadersListenerDetails,
  OnCompletedListenerDetails,
  OnErrorOccurredListenerDetails,
  OnHeadersReceivedListenerDetails,
  Session,
} from 'electron';

export const CANCEL_REQUEST = Symbol('cancel request');

type SendResult = Record<string, string> | typeof CANCEL_REQUEST | null;

export type SendStage = (
  details: OnBeforeSendHeadersListenerDetails,
  headers: Record<string, string>,
) => SendResult | Promise<SendResult>;

export type ReceiveStage = (
  details: OnHeadersReceivedListenerDetails,
  headers: Record<string, string[]>,
) => HeadersReceivedResponse | null | Promise<HeadersReceivedResponse | null>;

export type EndStage = (
  ...ended:
    | [event: 'onCompleted', details: OnCompletedListenerDetails]
    | [event: 'onErrorOccurred', details: OnErrorOccurredListenerDetails]
) => void;

interface Stages {
  send: Map<number, SendStage>;
  receive: Map<number, ReceiveStage>;
  end: Map<number, EndStage>;
}

const sessions = new WeakMap<Session, Stages>();

const sorted = <T>(stages: Map<number, T>) => [...stages].sort(([a], [b]) => a - b).map(([, stage]) => stage);

// Electron keeps one listener per webRequest event, so cookie rules, sign-in headers, the ad blocker
// and extension rules each add a stage here instead of replacing each other's listener.
function runSendStages(
  [stage, ...rest]: readonly SendStage[],
  details: OnBeforeSendHeadersListenerDetails,
  headers = details.requestHeaders,
  changed = false,
): BeforeSendResponse | Promise<BeforeSendResponse> {
  if (!stage) return changed ? { requestHeaders: headers } : {};
  const next = (result: SendResult) =>
    result === CANCEL_REQUEST
      ? { cancel: true }
      : runSendStages(rest, details, result ?? headers, changed || result !== null);
  const result = stage(details, headers);
  return result instanceof Promise ? result.then(next) : next(result);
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
    stages = { send: new Map(), receive: new Map(), end: new Map() };
    sessions.set(session, stages);
  }
  return stages;
}

// Every stage change attaches again, so the order is sorted once here instead of on every request. Any listener
// sends every request of the session through the main process, so an event with no stage keeps no listener.
function attachSendStages(session: Session): void {
  const order = sorted(stagesOf(session).send);
  session.webRequest.onBeforeSendHeaders(
    order.length > 0
      ? (details, callback) => {
          const response = runSendStages(order, details);
          if (!(response instanceof Promise)) return callback(response);
          response.then(callback, (error: unknown) => {
            console.warn('[headers] a request stage failed:', error);
            callback({});
          });
        }
      : null,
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

export function setEndStage(session: Session, order: number, stage: EndStage | null): void {
  const { end } = stagesOf(session);
  if (stage) end.set(order, stage);
  else end.delete(order);
  const stages = sorted(end);
  session.webRequest.onCompleted(
    stages.length > 0
      ? (details) => {
          for (const run of stages) run('onCompleted', details);
        }
      : null,
  );
  session.webRequest.onErrorOccurred(
    stages.length > 0
      ? (details) => {
          for (const run of stages) run('onErrorOccurred', details);
        }
      : null,
  );
}

export const HEADER_STAGE = {
  cookies: 20,
  adBlock: 30,
  extensions: 40,
  webRequest: 45,
  localFiles: 50,
  drm: 60,
} as const;
