import { getLocale } from './i18n.js';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

let numberFormat: { locale: string; format: Intl.NumberFormat } | undefined;
function formatNumber(value: number): string {
  const locale = getLocale();
  if (numberFormat?.locale !== locale) {
    numberFormat = { locale, format: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }) };
  }
  return numberFormat.format.format(value);
}

export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${formatNumber(unit === 0 ? value : Math.round(value * 10) / 10)} ${UNITS[unit]}`;
}
