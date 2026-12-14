import assert from 'node:assert/strict';
import { test } from 'node:test';
import stagesModule from '../../../dist/main/privacy/header-stages.js';

const { HEADER_STAGE, setReceiveStage, setSendStage } = stagesModule;

function fakeSession() {
  const listeners = { send: undefined, receive: undefined };
  return {
    listeners,
    webRequest: {
      onBeforeSendHeaders: (listener) => (listeners.send = listener),
      onHeadersReceived: (listener) => (listeners.receive = listener),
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
