import assert from 'node:assert/strict';
import { test } from 'node:test';
import stagesModule from '../../../dist/main/privacy/header-stages.js';

const { CANCEL_REQUEST, HEADER_STAGE, setEndStage, setReceiveStage, setSendStage } = stagesModule;

function fakeSession() {
  const listeners = { send: undefined, receive: undefined };
  return {
    listeners,
    webRequest: {
      onBeforeSendHeaders: (listener) => (listeners.send = listener),
      onHeadersReceived: (listener) => (listeners.receive = listener),
      onCompleted: (listener) => (listeners.completed = listener),
      onErrorOccurred: (listener) => (listeners.failed = listener),
    },
  };
}

test('an event keeps a listener only while it has a stage', () => {
  const session = fakeSession();
  setReceiveStage(session, HEADER_STAGE.drm, () => null);
  assert.equal(session.listeners.send, undefined);
  assert.equal(typeof session.listeners.receive, 'function');
  setSendStage(session, HEADER_STAGE.cookies, () => null);
  assert.equal(typeof session.listeners.send, 'function');
  setSendStage(session, HEADER_STAGE.cookies, null);
  assert.equal(session.listeners.send, null);
  assert.equal(typeof session.listeners.receive, 'function');
  setReceiveStage(session, HEADER_STAGE.drm, null);
  assert.equal(session.listeners.receive, null);
});

test('later stages see the headers earlier stages changed', async () => {
  const session = fakeSession();
  const seen = [];
  setReceiveStage(session, HEADER_STAGE.localFiles, (details, headers) => {
    seen.push([details.responseHeaders, headers]);
    return null;
  });
  setReceiveStage(session, HEADER_STAGE.adBlock, (details) => ({
    responseHeaders: { ...details.responseHeaders, B: '2' },
  }));
  const answer = await new Promise((resolve) =>
    session.listeners.receive({ id: 1, url: 'https://a.test/', responseHeaders: { A: ['1'] } }, resolve),
  );
  assert.deepEqual(answer, { responseHeaders: { A: ['1'], B: ['2'] } });
  assert.deepEqual(seen, [
    [
      { A: ['1'], B: ['2'] },
      { A: ['1'], B: ['2'] },
    ],
  ]);
});

test('request stages answer at once unless one of them is a promise, and can cancel', async () => {
  const session = fakeSession();
  const send = (callback) => session.listeners.send({ id: 1, requestHeaders: { A: '1' } }, callback);
  setSendStage(session, HEADER_STAGE.cookies, (_details, headers) => ({ ...headers, B: '2' }));
  let answer;
  send((response) => (answer = response));
  assert.deepEqual(answer, { requestHeaders: { A: '1', B: '2' } });
  setSendStage(session, HEADER_STAGE.webRequest, async (_details, headers) => ({ ...headers, C: '3' }));
  setSendStage(session, HEADER_STAGE.drm, () => null);
  assert.deepEqual(await new Promise(send), { requestHeaders: { A: '1', B: '2', C: '3' } });
  setSendStage(session, HEADER_STAGE.webRequest, async () => CANCEL_REQUEST);
  assert.deepEqual(await new Promise(send), { cancel: true });
});

test('every end stage hears about completed and failed requests', () => {
  const session = fakeSession();
  const heard = [];
  setEndStage(session, HEADER_STAGE.cookies, (event, { id }) => heard.push(['cookies', event, id]));
  setEndStage(session, HEADER_STAGE.webRequest, (event, { id }) => heard.push(['extensions', event, id]));
  session.listeners.completed({ id: 1 });
  setEndStage(session, HEADER_STAGE.webRequest, null);
  session.listeners.failed({ id: 2 });
  assert.deepEqual(heard, [
    ['cookies', 'onCompleted', 1],
    ['extensions', 'onCompleted', 1],
    ['cookies', 'onErrorOccurred', 2],
  ]);
  setEndStage(session, HEADER_STAGE.cookies, null);
  assert.equal(session.listeners.completed, null);
});

test('promised stages are awaited, a cancel ends the run and a failing stage lets the response through', async () => {
  const session = fakeSession();
  const ran = [];
  const receive = (details) => new Promise((resolve) => session.listeners.receive(details, resolve));
  setReceiveStage(session, HEADER_STAGE.adBlock, async ({ url }) => {
    ran.push('adBlock');
    return url.endsWith('/stop') ? { cancel: true } : { responseHeaders: { C: ['3'] } };
  });
  setReceiveStage(session, HEADER_STAGE.drm, (_details, headers) => {
    ran.push('drm');
    return { responseHeaders: { ...headers, D: ['4'] } };
  });
  assert.deepEqual(await receive({ id: 1, url: 'https://a.test/go', responseHeaders: {} }), {
    responseHeaders: { C: ['3'], D: ['4'] },
  });
  assert.deepEqual(ran, ['adBlock', 'drm']);
  ran.length = 0;
  assert.deepEqual(await receive({ id: 2, url: 'https://a.test/stop', responseHeaders: {} }), { cancel: true });
  assert.deepEqual(ran, ['adBlock']);

  const warn = console.warn;
  console.warn = () => {};
  try {
    setReceiveStage(session, HEADER_STAGE.localFiles, () => {
      throw new Error('broken');
    });
    assert.deepEqual(await receive({ id: 3, url: 'https://a.test/go', responseHeaders: {} }), {});
    setReceiveStage(session, HEADER_STAGE.localFiles, () => Promise.reject(new Error('broken')));
    assert.deepEqual(await receive({ id: 4, url: 'https://a.test/go', responseHeaders: {} }), {});
  } finally {
    console.warn = warn;
  }
});
