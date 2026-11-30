import assert from 'node:assert/strict';
import { test } from 'node:test';
import answers from '../../../dist/main/address-bar/answers.js';
import i18n from '../../../dist/shared/i18n.js';

const { ExchangeRates, answerFor, calculate, conversionOf, convert } = answers;

const TABLE = { date: '2026-11-27', rates: { USD: 1.05, TRY: 42, GBP: 0.84 } };

test('arithmetic follows precedence, parentheses, powers and percent', () => {
  assert.equal(calculate('12*(3+4)'), 84);
  assert.equal(calculate('2+3*4'), 14);
  assert.equal(calculate('2^3^2'), 512);
  assert.equal(calculate('-2^2'), -4);
  assert.equal(calculate('200*15%'), 30);
  assert.equal(calculate('0.1+0.2'), 0.3);
  assert.equal(calculate('3,5 x 2'), 7);
  assert.equal(calculate('10 ÷ 4 ='), 2.5);
});

test('plain numbers, dates, text and broken input give no answer', () => {
  for (const input of [
    '42',
    '-5',
    '2026-11-30',
    '30/11/2026',
    '1.2.3',
    '1/0',
    '2+',
    '(2+3',
    'max 2+2',
    'hava durumu',
    '',
  ])
    assert.equal(calculate(input), null, input);
});

test('currency phrases in Turkish and English parse to a conversion', () => {
  assert.deepEqual(conversionOf('100 dolar kaç tl', 'tr'), { amount: 100, from: 'USD', to: 'TRY' });
  assert.deepEqual(conversionOf('$100', 'en'), { amount: 100, from: 'USD', to: 'EUR' });
  assert.deepEqual(conversionOf('50 eur to gbp', 'en'), { amount: 50, from: 'EUR', to: 'GBP' });
  assert.deepEqual(conversionOf('2,5 euro', 'tr'), { amount: 2.5, from: 'EUR', to: 'TRY' });
  assert.deepEqual(conversionOf('1000 TRY', 'tr'), { amount: 1000, from: 'TRY', to: 'USD' });
  assert.equal(conversionOf('100 usd usd', 'en'), null);
  assert.equal(conversionOf('100 abc', 'en'), null);
  assert.equal(conversionOf('usd', 'en'), null);
  assert.equal(conversionOf('100 dolar nedir bugün', 'tr'), null);
});

test('conversions go through the EUR based table', () => {
  assert.equal(convert({ amount: 105, from: 'USD', to: 'TRY' }, TABLE), 4200);
  assert.equal(convert({ amount: 10, from: 'EUR', to: 'GBP' }, TABLE), 8.4);
  assert.equal(convert({ amount: 1, from: 'USD', to: 'JPY' }, TABLE), null);
});

test('answer rows carry the text to copy and need rates for currency', () => {
  i18n.setLocale('tr');
  const sum = answerFor('1500*2', null, 'tr');
  assert.equal(sum.kind, 'answer');
  assert.equal(sum.url, '3.000');
  assert.equal(answerFor('105 usd try', null, 'tr'), null);
  const money = answerFor('105 usd try', TABLE, 'tr');
  assert.equal(money.title, '105 USD = 4.200,00 TRY');
  assert.equal(money.url, '4.200,00');
  assert.match(money.hint, /2026/);
  i18n.setLocale('en');
});

function rateSource(responses) {
  const calls = [];
  let now = 0;
  const rates = new ExchangeRates({
    endpoint: 'https://rates.test/latest',
    now: () => now,
    send: async (url, init) => {
      calls.push({ url, init });
      const next = responses.shift();
      return new Response(JSON.stringify(next ?? {}), { status: next ? 200 : 503 });
    },
  });
  return { rates, calls, wait: () => new Promise((resolve) => setTimeout(resolve, 20)), advance: (ms) => (now += ms) };
}

test('rates load once, are validated and reused until they are stale', async () => {
  const source = rateSource([{ base: 'EUR', date: '2026-11-27', rates: { USD: 1.05, TRY: 42, bad: 1, GBP: -1 } }]);
  let loaded = 0;
  source.rates.refresh(() => loaded++);
  source.rates.refresh(() => loaded++);
  await source.wait();
  await source.wait();
  assert.equal(loaded, 1);
  assert.equal(source.calls.length, 1);
  assert.equal(source.calls[0].init.credentials, 'omit');
  assert.equal(source.calls[0].init.redirect, 'error');
  assert.deepEqual(source.rates.table(), { date: '2026-11-27', rates: { USD: 1.05, TRY: 42 } });
  source.rates.refresh(() => loaded++);
  assert.equal(source.calls.length, 1);
});

test('a failed load backs off and no endpoint means no requests', async () => {
  const source = rateSource([]);
  source.rates.refresh(() => {});
  await source.wait();
  await source.wait();
  source.rates.refresh(() => {});
  assert.equal(source.calls.length, 1);
  assert.equal(source.rates.table(), null);
  source.advance(6 * 60 * 1000);
  source.rates.refresh(() => {});
  assert.equal(source.calls.length, 2);
  let sent = false;
  new ExchangeRates({ endpoint: null, send: async () => (sent = true) }).refresh(() => {});
  assert.equal(sent, false);
});
