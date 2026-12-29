export interface OneTimeCode {
  code: string;
  source: string;
  context: string;
}

export interface OneTimeCodeAvailability {
  available: boolean;
  label: string;
}

const WEBMAIL: { host: RegExp; path?: RegExp }[] = [
  { host: /^mail\.google\.com$/ },
  { host: /^outlook\.(live|office|office365)\.com$/, path: /^\/(mail|owa)\b/ },
  { host: /^mail\.yahoo\.com$/ },
  { host: /^mail\.yandex\.(com|ru|com\.tr)$/ },
  { host: /^mail\.proton\.me$/ },
  { host: /^(www\.)?icloud\.com$/, path: /^\/mail\b/ },
  { host: /^mail\.zoho\.(com|eu)$/ },
];

export function isWebmail(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      WEBMAIL.some(({ host, path }) => host.test(url.hostname) && (!path || path.test(url.pathname)))
    );
  } catch {
    return false;
  }
}

const MAX_MAIL_TEXT = 30_000;

// An open message comes before the list around it: Proton and iCloud show it in a frame, and Outlook lists the other
// messages outside the main part. Codes that are read twice count once.
export const MAIL_TEXT_SCRIPT = `(() => {
  const texts = [];
  const read = (page, depth) => {
    if (depth < 3)
      for (const frame of page.querySelectorAll('iframe'))
        if (frame.contentDocument && frame.checkVisibility()) read(frame.contentDocument, depth + 1);
    for (const main of page.querySelectorAll('[role="main"], main')) if (main.checkVisibility()) texts.push(main.innerText);
    if (page.body) texts.push(page.body.innerText);
  };
  read(document, 0);
  return texts.map((text) => text.slice(0, ${MAX_MAIL_TEXT})).join('\\n');
})()`;

const KEYWORD =
  /\b(code|codes|otp|passcode|pin|one[- ]time|verification|verify|security|2fa|two[- ]factor|2-step|sign[- ]?in|log[- ]?in)\b|kod|doğrula|onay|güvenlik|tek kullanımlık|giriş/i;
const CANDIDATE =
  /(?<![\p{L}\d+#$€₺]|\d[.,:/-])(\d{3}[- ]\d{3}|\d{4,8})(?![\p{L}\d%]|[.,:/-]\d|\s?(TL|USD|EUR|₺|\$|€))/gu;
// "G-482913": Google puts a letter in front of its codes.
const GOOGLE_PREFIX = /\bG-(?=\d{6}\b)/g;
const PHONE = /\+?\d[\d ().-]{7,}\d/g;
const SPACED_DIGITS = /(?<![\d ])\d(?: \d){3,7}(?![ ]?\d)/g;
const YEAR = /^(19|20)\d{2}$/;
const NEAR_LINES = 2;
const FAR_LINES = 6;

function mailLines(text: string): string[] {
  const lines: string[] = [];
  let digits: string[] = [];
  const flush = () => {
    // Some mails give each digit its own cell, and so its own line.
    if (digits.length >= 4 && digits.length <= 8) lines.push(digits.join(''));
    else lines.push(...digits);
    digits = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw
      .replace(/\s+/g, ' ')
      .trim()
      .replace(GOOGLE_PREFIX, '')
      .replace(SPACED_DIGITS, (match) => match.replaceAll(' ', ''))
      .replace(PHONE, (match) => (match.replace(/\D/g, '').length >= 9 ? '…' : match));
    if (!line) continue;
    if (/^\d$/.test(line)) digits.push(line);
    else {
      flush();
      lines.push(line);
    }
  }
  flush();
  return lines;
}

/** The line that says what the number is. A number alone on its line may stand farther from it, or above it. */
function explainingLine(lines: readonly string[], index: number, alone: boolean): string | undefined {
  const explains = (line: string) => KEYWORD.test(line);
  const near = lines.slice(Math.max(0, index - NEAR_LINES), index + 1).find(explains);
  if (near !== undefined || !alone) return near;
  const above = lines.slice(Math.max(0, index - FAR_LINES), index).findLast(explains);
  return above ?? lines.slice(index + 1, index + 1 + NEAR_LINES).find(explains);
}

export function findOneTimeCodes(text: string, source: string, limit = 5): OneTimeCode[] {
  const lines = mailLines(text);
  const found: OneTimeCode[] = [];
  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(CANDIDATE)) {
      const code = match[1].replace(/[- ]/g, '');
      if (YEAR.test(code) || found.some((item) => item.code === code)) continue;
      const context = explainingLine(lines, index, !/[\p{L}\d]/u.test(line.replace(match[1], '')));
      if (context === undefined) continue;
      found.push({ code, source, context: context.slice(0, 80) });
      if (found.length >= limit) return found;
    }
  }
  return found;
}

const NAMED =
  /\b(otp\d*|one ?time|verification ?code|verify ?code|confirmation ?code|code ?input|2fa|totp|mfa|passcode|sms ?code|idv ?(any ?)?pin)\b/i;
const DESCRIBED =
  /verification code|confirmation code|authentication code|login code|one[- ]time (code|password|passcode)|\botp\b|\b\d[- ]digit code|(doğrulama|onay|giriş) kodu|tek kullanımlık|\d haneli kod|código de (verificação|confirmação)|验证码/i;
const OTHER_CODE =
  /promo|coupon|discount|voucher|gift|refer|invit|zip|postal|post ?code|country|area|barcode|kupon|indirim|hediye|davet|posta|ülke/i;

export interface CodeFieldTraits {
  autocomplete: string;
  name: string;
  id: string;
  type: string;
  maxLength?: number;
  inputMode?: string;
  /** What the page tells people about the field: its label, placeholder and accessible name. */
  description?: string;
}

export function isOneTimeCodeField(input: CodeFieldTraits): boolean {
  if (input.autocomplete.trim().toLowerCase().split(/\s+/).at(-1) === 'one-time-code') return true;
  if (!['text', 'tel', 'number', ''].includes(input.type)) return false;
  const description = input.description ?? '';
  const names = `${input.name} ${input.id}`.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ');
  if (OTHER_CODE.test(`${names} ${description}`)) return false;
  if (NAMED.test(names) || DESCRIBED.test(description)) return true;
  const short = (input.maxLength ?? -1) >= 4 && input.maxLength! <= 8;
  return [input.name, input.id].some((name) => /^(code|kod)$/i.test(name)) && (short || input.inputMode === 'numeric');
}
