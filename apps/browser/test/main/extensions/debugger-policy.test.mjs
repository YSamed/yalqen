import assert from 'node:assert/strict';
import { test } from 'node:test';
import policy from '../../../dist/main/extensions/debugger-policy.js';

const { DebuggerContexts, debuggableUrl } = policy;

test('only web pages can be debugged', () => {
  assert.equal(debuggableUrl('https://example.com/'), true);
  assert.equal(debuggableUrl('about:blank'), true);
  assert.equal(debuggableUrl('yalqen://settings/'), false);
  assert.equal(debuggableUrl('chrome-extension://abc/page.html'), false);
});

test('commands that leave the page or reach other worlds are refused', () => {
  const contexts = new DebuggerContexts();
  for (const method of ['Target.getTargets', 'Debugger.enable', 'Browser.close', 'Runtime.queryObjects'])
    assert.match(contexts.refusal(method, {}), /not available/);
  assert.equal(contexts.refusal('Runtime.evaluate', { expression: '1' }), null);
  assert.match(contexts.refusal('Page.navigate', { url: 'yalqen://settings/' }), /Cannot navigate/);
  assert.equal(contexts.refusal('Page.navigate', { url: 'https://example.com/' }), null);

  contexts.observe('Runtime.executionContextCreated', {
    context: { id: 1, uniqueId: 'u1', auxData: { isDefault: true } },
  });
  contexts.observe('Runtime.executionContextCreated', {
    context: { id: 2, uniqueId: 'u2', auxData: { isDefault: false } },
  });
  assert.equal(contexts.refusal('Runtime.evaluate', { contextId: 1 }), null);
  assert.equal(contexts.refusal('Runtime.evaluate', { uniqueContextId: 'u1' }), null);
  assert.match(contexts.refusal('Runtime.evaluate', { contextId: 2 }), /Only the page/);
  assert.match(contexts.refusal('Runtime.addBinding', { name: 'x', executionContextName: 'w' }), /Only the page/);

  contexts.created('Page.createIsolatedWorld', { executionContextId: 7 });
  assert.equal(contexts.refusal('Runtime.evaluate', { contextId: 7 }), null);
  contexts.observe('Runtime.executionContextsCleared', {});
  assert.match(contexts.refusal('Runtime.evaluate', { contextId: 1 }), /Only the page/);
});
