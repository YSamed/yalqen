import { t, type Locale } from '../../shared/i18n.js';
import type { AddressSuggestion } from '../../shared/types.js';
import type { BrowserFetch } from '../app/browser-fetch.js';

export const RATES_ENDPOINT = 'https://api.frankfurter.dev/v1/latest';
const RATES_MAX_AGE_MS = 12 * 60 * 60 * 1000;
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

function parseNumber(text: string): number | null {
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) return null;
  return Number(text.replace(',', '.'));
}

class Parser {
  private index = 0;
  operators = 0;

  constructor(private readonly tokens: string[]) {}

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
      value = right === null ? null : operator === '+' ? value + right : value - right;
    }
    return value;
  }

  private term(): number | null {
    let value = this.unary();
    while (value !== null && (this.peek() === '*' || this.peek() === '/')) {
      const operator = this.tokens[this.index++];
      this.operators++;
      const right = this.unary();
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
    return exponent === null ? null : base ** exponent;
  }

  private percent(): number | null {
    let value = this.primary();
    while (value !== null && this.peek() === '%') {
      this.index++;
      this.operators++;
      value /= 100;
    }
    return value;
  }

  private primary(): number | null {
    const token = this.tokens[this.index++];
    if (token === '(') {
      const value = this.expression();
      return this.tokens[this.index++] === ')' ? value : null;
    }
    return token === undefined ? null : parseNumber(token);
  }
}

export function calculate(input: string): number | null {
  const text = input
    .trim()
    .replace(/=$/, '')
    .replace(/[×xX]/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\s+/g, '');
  if (text.length > MAX_INPUT || !/^[\d.,+\-*/^%()]+$/.test(text)) return null;
  // Dates, phone numbers and versions look like arithmetic but are not meant as it.
  if (/^\d+(?:[-/.]\d+){2,}$/.test(text)) return null;
  const tokens = text.match(/\d+(?:[.,]\d+)?|[^\d]/g) ?? [];
  const parser = new Parser(tokens);
  const value = parser.parse();
  if (value === null || parser.operators === 0 || !Number.isFinite(value)) return null;
  return Number(value.toPrecision(12));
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
    .toLocaleLowerCase(locale)
    .replace(/([$€£₺?])/g, ' $1 ')
    .replace(/türk lirası|turkish lira/g, 'tl')
    .split(/\s+/)
    .filter((token) => token !== '' && !FILLER_WORDS.has(token));
  let amount: number | null = null;
  const currencies: string[] = [];
  for (const token of tokens) {
    const number = parseNumber(token);
    if (number !== null && amount === null) amount = number;
    else {
      const currency = currencyOf(token);
      if (!currency) return null;
      currencies.push(currency);
    }
  }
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
  const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 10 });
  const result = calculate(input);
  if (result !== null) {
    const text = plain.format(result);
    return { kind: 'answer', title: `= ${text}`, url: text, hint: t('commandBar.copyAnswer') };
  }
  const conversion = conversionOf(input, locale);
  const value = conversion && table ? convert(conversion, table) : null;
  if (!conversion || value === null) return null;
  const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
  now?: () => number;
  send: BrowserFetch;
}

export class ExchangeRates {
  private current: RateTable | null = null;
  private fetchedAt = 0;
  private failedAt = -Infinity;
  private request: Promise<void> | null = null;

  constructor(private readonly options: ExchangeRatesOptions) {}

  table(): RateTable | null {
    return this.current;
  }

  refresh(onLoaded: () => void): void {
    const now = (this.options.now ?? Date.now)();
    if (!this.options.endpoint || this.request) return;
    if (this.current && now - this.fetchedAt < RATES_MAX_AGE_MS) return;
    if (now - this.failedAt < RATES_RETRY_MS) return;
    this.request = this.load(this.options.endpoint, now)
      .then((loaded) => {
        if (loaded) onLoaded();
      })
      .finally(() => (this.request = null));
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
      return true;
    } catch {
      this.failedAt = now;
      return false;
    }
  }
}
