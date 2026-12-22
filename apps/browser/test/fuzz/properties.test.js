import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import pages from '../../dist/main/pages/html.js';
import hosts from '../../dist/shared/hosts.js';

const { escapeHtml } = pages;
const { hostOf, isDevelopmentHost } = hosts;

const unescapeEntities = (html) => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

test('escapeHtml leaves no markup characters and round-trips any text', async () => {
  await fc.assert(
    fc.property(fc.string({ unit: 'binary' }), (text) => {
      const html = escapeHtml(text);
      assert.doesNotMatch(html.replace(/&#\d+;/g, ''), /[&<>"']/);
      assert.equal(unescapeEntities(html), text);
    }),
  );
});

test('hostOf never throws on arbitrary input', async () => {
  await fc.assert(
    fc.property(fc.oneof(fc.string({ unit: 'binary' }), fc.webUrl()), (input) => {
      const host = hostOf(input);
      assert.ok(host === null || (typeof host === 'string' && host.length > 0));
    }),
  );
});

test('isDevelopmentHost ignores case and brackets, and accepts reserved local suffixes', async () => {
  await fc.assert(
    fc.property(fc.domain(), fc.constantFrom('.localhost', '.test', '.local'), (domain, suffix) => {
      assert.equal(isDevelopmentHost(domain), isDevelopmentHost(domain.toUpperCase()));
      assert.equal(isDevelopmentHost(`[${domain}]`), isDevelopmentHost(domain));
      assert.equal(isDevelopmentHost(`${domain}${suffix}`), true);
    }),
  );
});
