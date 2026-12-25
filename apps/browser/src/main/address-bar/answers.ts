import fs from 'node:fs';
import { t, type Locale } from '../../shared/i18n.js';
import type { AddressSuggestion } from '../../shared/types.js';
import type { BrowserFetch } from '../app/browser-fetch.js';
import { writeFileAtomic } from '../storage/json-file.js';

export const RATES_ENDPOINT = 'https://api.frankfurter.dev/v1/latest';
const RATES_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const SAVED_RATES_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const RATES_RETRY_MS = 5 * 60 * 1000;
const MAX_INPUT = 120;

const ECB_CURRENCIES = new Set(
  'EUR USD JPY BGN CZK DKK GBP HUF PLN RON SEK CHF ISK NOK TRY AUD BRL CAD CNY HKD IDR ILS INR KRW MXN MYR NZD PHP SGD THB ZAR'.split(
    ' ',
  ),
);

const CURRENCY_ALIASES: Record<string, string> = {
  $: 'USD',
  dolar: 'USD',
  dollar: 'USD',
  dollars: 'USD',
  '€': 'EUR',
  euro: 'EUR',
  euros: 'EUR',
  avro: 'EUR',
  '£': 'GBP',
  sterlin: 'GBP',
  pound: 'GBP',
  pounds: 'GBP',
  '₺': 'TRY',
  tl: 'TRY',
  lira: 'TRY',
  yen: 'JPY',
  frank: 'CHF',
  franc: 'CHF',
};

const SCALES = new Map([
  ['bin', 1e3],
  ['k', 1e3],
  ['thousand', 1e3],
  ['milyon', 1e6],
  ['million', 1e6],
  ['milyar', 1e9],
  ['billion', 1e9],
]);

// Unspaced dates and phone numbers look like arithmetic but are not meant as it.
const DATE_OR_PHONE =
  /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/](?:\d{2}|\d{4})|\d{3}-\d{3}-\d{4}|0\d+(?:-\d+){2,})$/;

const FILLER_WORDS = new Set(['to', 'in', 'into', '=', '->', '=>', 'kaç', 'kac', 'ne', 'kadar', 'eder', 'yapar', '?']);

export interface RateTable {
  date: string;
  rates: Record<string, number>;
}

export interface Conversion {
  amount: number;
  from: string;
  to: string;
}

// "1.500" is 1500 in Turkish but 1.5 in English; every other form reads the same in all languages.
function parseNumber(text: string, locale: Locale): number | null {
  if (!/^\d/.test(text)) return null;
  const separator = /^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d+)?$/.exec(text)?.[1];
  const ambiguous = text.match(/[.,]/g)?.length === 1;
  const decimal = new Intl.NumberFormat(locale).format(1.5).charAt(1);
  const ungrouped = separator && !(ambiguous && separator === decimal) ? text.replaceAll(separator, '') : text;
  return /^\d+(?:[.,]\d+)?$/.test(ungrouped) ? Number(ungrouped.replace(',', '.')) : null;
}

class Parser {
  private index = 0;
  private isPercent = false;
  operators = 0;

  constructor(
    private readonly tokens: string[],
    private readonly locale: Locale,
  ) {}

  parse(): number | null {
    const value = this.expression();
    return this.index === this.tokens.length ? value : null;
  }

  private peek(): string | undefined {
    return this.tokens[this.index];
  }

  private expression(): number | null {
    let value = this.term();
    while (value !== null && (this.peek() === '+' || this.peek() === '-')) {
      const operator = this.tokens[this.index++];
      this.operators++;
      const right = this.term();
      if (right === null) return null;
      const change = this.isPercent ? value * right : right;
      value = operator === '+' ? value + change : value - change;
    }
    return value;
  }

  private term(): number | null {
    let value = this.unary();
    while (value !== null && (this.peek() === '*' || this.peek() === '/')) {
      const operator = this.tokens[this.index++];
      this.operators++;
      const right = this.unary();
      this.isPercent = false;
      value = right === null ? null : operator === '*' ? value * right : value / right;
    }
    return value;
  }

  private unary(): number | null {
    if (this.peek() === '-' || this.peek() === '+') {
      const sign = this.tokens[this.index++] === '-' ? -1 : 1;
      const value = this.unary();
      return value === null ? null : sign * value;
    }
    return this.power();
  }

  private power(): number | null {
    const base = this.percent();
    if (base === null || this.peek() !== '^') return base;
    this.index++;
    this.operators++;
    const exponent = this.unary();
    this.isPercent = false;
    return exponent === null ? null : base ** exponent;
  }

  private percent(): number | null {
    // Turkish writes the sign first: %15.
    const signFirst = this.takePercent();
    let value = this.primary();
    if (value !== null && signFirst) value /= 100;
    this.isPercent = signFirst;
    while (value !== null && this.takePercent()) {
      value /= 100;
      this.isPercent = true;
    }
    return value;
  }

  private takePercent(): boolean {
    if (this.peek() !== '%') return false;
    this.index++;
    this.operators++;
    return true;
  }

  private primary(): number | null {
    const token = this.tokens[this.index++];
    if (token === '(') {
      const value = this.expression();
      return this.tokens[this.index++] === ')' ? value : null;
    }
    return token === undefined ? null : parseNumber(token, this.locale);
  }
}

export function calculate(input: string, locale: Locale): number | null {
  if (DATE_OR_PHONE.test(input.trim())) return null;
  const text = input
    .trim()
    .replace(/=$/, '')
    .replace(/[×xX]/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\s+/g, '');
  if (text.length > MAX_INPUT || !/^[\d.,+\-*/^%()]+$/.test(text)) return null;
  const tokens = text.match(/\d[\d.,]*|\D/g) ?? [];
  const parser = new Parser(tokens, locale);
  const value = parser.parse();
  if (value === null || parser.operators === 0 || !Number.isFinite(value)) return null;
  return Number(value.toPrecision(15));
}

function currencyOf(token: string): string | null {
  const alias = CURRENCY_ALIASES[token];
  if (alias) return alias;
  const code = token.toUpperCase();
  return /^[A-Z]{3}$/.test(code) && ECB_CURRENCIES.has(code) ? code : null;
}

export function conversionOf(input: string, locale: Locale): Conversion | null {
  if (input.length > MAX_INPUT) return null;
  const tokens = input
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/([$€£₺?])/g, ' $1 ')
    .replace(/(?<=\d)(?=\p{L})|(?<=\p{L})(?=\d)/gu, ' ')
    .replace(/türk lirasi|turkish lira/g, 'tl')
    .split(/\s+/)
    .filter((token) => token !== '' && !FILLER_WORDS.has(token));
  let amount: number | null = null;
  const currencies: string[] = [];
  for (const token of tokens) {
    const number = parseNumber(token, locale);
    const scale = SCALES.get(token);
    if (number !== null && amount === null) amount = number;
    else if (scale && amount !== null) amount *= scale;
    else {
      const currency = currencyOf(token);
      if (!currency) return null;
      currencies.push(currency);
    }
  }
  if (currencies.length === 2) amount ??= 1;
  if (amount === null || currencies.length === 0 || currencies.length > 2) return null;
  const [from, target] = currencies;
  const home = locale === 'tr' ? 'TRY' : 'USD';
  const to = target ?? (from === home ? (locale === 'tr' ? 'USD' : 'EUR') : home);
  return from === to ? null : { amount, from, to };
}

export function convert(conversion: Conversion, table: RateTable): number | null {
  const rate = (code: string) => (code === 'EUR' ? 1 : table.rates[code]);
  const from = rate(conversion.from);
  const to = rate(conversion.to);
  return from && to ? (conversion.amount / from) * to : null;
}

export function answerFor(input: string, table: RateTable | null, locale: Locale): AddressSuggestion | null {
  const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 10, signDisplay: 'negative' });
  const result = calculate(input, locale);
  if (result !== null) {
    const text = plain.format(result);
    return { kind: 'answer', title: `= ${text}`, url: text, hint: t('commandBar.copyAnswer') };
  }
  const conversion = conversionOf(input, locale);
  const value = conversion && table ? convert(conversion, table) : null;
  if (!conversion || value === null) return null;
  // Three significant digits keep small results such as 0.0181 from showing as 0.02.
  const money = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    maximumSignificantDigits: 3,
    roundingPriority: 'morePrecision',
  });
  const text = money.format(value);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${table!.date}T00:00:00Z`),
  );
  return {
    kind: 'answer',
    title: `${plain.format(conversion.amount)} ${conversion.from} = ${text} ${conversion.to}`,
    url: text,
    hint: t('commandBar.exchangeRateDate', { date }),
  };
}

function rateTableOf(data: unknown): RateTable | null {
  if (!data || typeof data !== 'object') return null;
  const { base, date, rates } = data as { base?: unknown; date?: unknown; rates?: unknown };
  if (base !== 'EUR' || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (!rates || typeof rates !== 'object') return null;
  const clean: Record<string, number> = {};
  for (const [code, rate] of Object.entries(rates)) {
    if (/^[A-Z]{3}$/.test(code) && typeof rate === 'number' && Number.isFinite(rate) && rate > 0) clean[code] = rate;
  }
  return Object.keys(clean).length ? { date, rates: clean } : null;
}

interface ExchangeRatesOptions {
  endpoint: string | null;
  file?: string;
  now?: () => number;
  send: BrowserFetch;
}

export class ExchangeRates {
  private current: RateTable | null = null;
  private fetchedAt = 0;
  private failedAt = -Infinity;
  private savedRead = false;
  private request: Promise<boolean> | null = null;

  constructor(private readonly options: ExchangeRatesOptions) {}

  table(): RateTable | null {
    if (!this.savedRead) this.readSaved();
    return this.current;
  }

  /** Resolves to true when new rates were loaded. Calls during a load share it. */
  async refresh(): Promise<boolean> {
    if (this.request) return this.request;
    const now = this.now();
    if (!this.options.endpoint) return false;
    if (this.table() && now - this.fetchedAt < RATES_MAX_AGE_MS) return false;
    if (now - this.failedAt < RATES_RETRY_MS) return false;
    this.request = this.load(this.options.endpoint, now).finally(() => (this.request = null));
    return this.request;
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private readSaved(): void {
    this.savedRead = true;
    if (!this.options.file) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.options.file, 'utf8')) as { fetchedAt?: unknown } | null;
      const table = rateTableOf(saved);
      const age = this.now() - Number(saved?.fetchedAt);
      if (!table || !(age >= 0 && age < SAVED_RATES_MAX_AGE_MS)) return;
      this.current = table;
      this.fetchedAt = Number(saved?.fetchedAt);
    } catch {
      // Without usable saved rates the next conversion loads them.
    }
  }

  private async load(endpoint: string, now: number): Promise<boolean> {
    try {
      const response = await this.options.send(endpoint, {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      const table = response.ok ? rateTableOf(await response.json()) : null;
      if (!table) throw new Error('invalid rates');
      this.current = table;
      this.fetchedAt = now;
      if (this.options.file)
        writeFileAtomic(this.options.file, JSON.stringify({ fetchedAt: now, base: 'EUR', ...table }));
      return true;
    } catch {
      this.failedAt = now;
      return false;
    }
  }
}
