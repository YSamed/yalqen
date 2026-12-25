import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import answers from '../../../dist/main/address-bar/answers.js';
import i18n from '../../../dist/shared/i18n.js';
import { tempFolder } from '../../helpers/temp-folder.mjs';

const { ExchangeRates, answerFor, calculate, conversionOf, convert } = answers;

const TABLE = { date: '2026-11-27', rates: { USD: 1.05, TRY: 42, GBP: 0.84 } };

test('arithmetic follows precedence, parentheses, powers and percent', () => {
  assert.equal(calculate('12*(3+4)', 'en'), 84);
  assert.equal(calculate('2+3*4', 'en'), 14);
  assert.equal(calculate('2^3^2', 'en'), 512);
  assert.equal(calculate('-2^2', 'en'), -4);
  assert.equal(calculate('200*15%', 'en'), 30);
  assert.equal(calculate('0.1+0.2', 'en'), 0.3);
  assert.equal(calculate('3,5 x 2', 'en'), 7);
  assert.equal(calculate('10 ÷ 4 =', 'en'), 2.5);
});

test('decimals and short chains are arithmetic, not dates', () => {
  assert.equal(calculate('3.5/2', 'en'), 1.75);
  assert.equal(calculate('10.5-2.5', 'en'), 8);
  assert.equal(calculate('100-20-30', 'en'), 50);
  assert.equal(calculate('50 - 20 - 10', 'en'), 20);
});

test('grouped numbers follow the language', () => {
  assert.equal(calculate('1.000*2', 'tr'), 2000);
  assert.equal(calculate('1.500,50+1', 'tr'), 1501.5);
  assert.equal(calculate('1.000.000/4', 'tr'), 250000);
  assert.equal(calculate('1.5*2', 'tr'), 3);
  assert.equal(calculate('0.125*8', 'tr'), 1);
  assert.equal(calculate('1,000*2', 'en'), 2000);
  assert.equal(calculate('1.125*8', 'en'), 9);
  assert.equal(calculate('1,234.50*2', 'en'), 2469);
  assert.equal(calculate('1.000*2', 'pt'), 2000);
  assert.equal(calculate('1.00.000*2', 'tr'), null);
});

test('adding or subtracting a percentage changes the number by that share', () => {
  assert.equal(calculate('100+10%', 'en'), 110);
  assert.equal(calculate('100-20%', 'en'), 80);
  assert.equal(calculate('100+%10', 'tr'), 110);
  assert.equal(calculate('200*%15', 'tr'), 30);
  assert.equal(calculate('100+50*10%', 'en'), 105);
  assert.equal(calculate('10%+5', 'en'), 5.1);
});

test('large whole results stay exact', () => {
  assert.equal(calculate('1234567*1234567', 'en'), 1524155677489);
});

test('plain numbers, dates, text and broken input give no answer', () => {
  for (const input of [
    '42',
    '-5',
    '2026-11-30',
    '30/11/2026',
    '30.11.2026',
    '30-11-26',
    '0555-123-45-67',
    '555-123-4567',
    '1.000.000',
    '1.2.3',
    '1/0',
    '2+',
    '(2+3',
    'max 2+2',
    'hava durumu',
    '',
  ])
    assert.equal(calculate(input, 'tr'), null, input);
});

test('currency phrases in Turkish and English parse to a conversion', () => {
  assert.deepEqual(conversionOf('100 dolar kaç tl', 'tr'), { amount: 100, from: 'USD', to: 'TRY' });
  assert.deepEqual(conversionOf('$100', 'en'), { amount: 100, from: 'USD', to: 'EUR' });
  assert.deepEqual(conversionOf('50 eur to gbp', 'en'), { amount: 50, from: 'EUR', to: 'GBP' });
  assert.deepEqual(conversionOf('2,5 euro', 'tr'), { amount: 2.5, from: 'EUR', to: 'TRY' });
  assert.deepEqual(conversionOf('1000 TRY', 'tr'), { amount: 1000, from: 'TRY', to: 'USD' });
  assert.deepEqual(conversionOf('1.000 dolar', 'tr'), { amount: 1000, from: 'USD', to: 'TRY' });
  assert.deepEqual(conversionOf('1.500,50 euro', 'tr'), { amount: 1500.5, from: 'EUR', to: 'TRY' });
  assert.deepEqual(conversionOf('1,000 usd to eur', 'en'), { amount: 1000, from: 'USD', to: 'EUR' });
  assert.deepEqual(conversionOf('100tl kaç dolar', 'tr'), { amount: 100, from: 'TRY', to: 'USD' });
  assert.deepEqual(conversionOf('dolar kaç tl', 'tr'), { amount: 1, from: 'USD', to: 'TRY' });
  assert.deepEqual(conversionOf('5 bin dolar', 'tr'), { amount: 5000, from: 'USD', to: 'TRY' });
  assert.deepEqual(conversionOf('10k usd', 'en'), { amount: 10000, from: 'USD', to: 'EUR' });
  for (const text of ['100 LIRA', '100 LİRA', '100 TÜRK LİRASI'])
    for (const locale of ['tr', 'en']) assert.deepEqual(conversionOf(text, locale)?.from, 'TRY', `${text} ${locale}`);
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
  assert.equal(answerFor('1 tl kaç euro', TABLE, 'tr').url, '0,0238');
  assert.equal(answerFor('110-100*1,1', null, 'tr').url, '0');
  i18n.setLocale('en');
});

function rateSource(responses, file) {
  const calls = [];
  let now = 0;
  const rates = new ExchangeRates({
    endpoint: 'https://rates.test/latest',
    file,
    now: () => now,
    send: async (url, init) => {
      calls.push({ url, init });
      const next = responses.shift();
      return new Response(JSON.stringify(next ?? {}), { status: next ? 200 : 503 });
    },
  });
  return { rates, calls, advance: (ms) => (now += ms) };
}

test('rates load once, are validated and reused until they are stale', async () => {
  const source = rateSource([{ base: 'EUR', date: '2026-11-27', rates: { USD: 1.05, TRY: 42, bad: 1, GBP: -1 } }]);
  assert.deepEqual(await Promise.all([source.rates.refresh(), source.rates.refresh()]), [true, true]);
  assert.equal(source.calls.length, 1);
  assert.equal(source.calls[0].init.credentials, 'omit');
  assert.equal(source.calls[0].init.redirect, 'error');
  assert.deepEqual(source.rates.table(), { date: '2026-11-27', rates: { USD: 1.05, TRY: 42 } });
  assert.equal(await source.rates.refresh(), false);
  assert.equal(source.calls.length, 1);
});

test('a failed load backs off and no endpoint means no requests', async () => {
  const source = rateSource([]);
  assert.equal(await source.rates.refresh(), false);
  assert.equal(await source.rates.refresh(), false);
  assert.equal(source.calls.length, 1);
  assert.equal(source.rates.table(), null);
  source.advance(6 * 60 * 1000);
  await source.rates.refresh();
  assert.equal(source.calls.length, 2);
  let sent = false;
  await new ExchangeRates({ endpoint: null, send: async () => (sent = true) }).refresh();
  assert.equal(sent, false);
});

test('saved rates answer at once after a restart until they are too old', async () => {
  const file = path.join(tempFolder('rates'), 'exchange-rates.json');
  const response = { base: 'EUR', date: '2026-11-27', rates: { USD: 1.05 } };
  assert.equal(await rateSource([response], file).rates.refresh(), true);

  const day = 24 * 60 * 60 * 1000;
  const restarted = rateSource([], file);
  assert.deepEqual(restarted.rates.table(), { date: '2026-11-27', rates: { USD: 1.05 } });
  assert.equal(await restarted.rates.refresh(), false);
  assert.equal(restarted.calls.length, 0);
  restarted.advance(day);
  await restarted.rates.refresh();
  assert.equal(restarted.calls.length, 1);

  const muchLater = rateSource([], file);
  muchLater.advance(4 * day);
  assert.equal(muchLater.rates.table(), null);

  fs.writeFileSync(file, '{"fetchedAt":0,"base":"EUR"');
  assert.equal(rateSource([], file).rates.table(), null);
});
