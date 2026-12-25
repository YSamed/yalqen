export const READER_LABELS = [
  'title',
  'smaller',
  'larger',
  'easy',
  'color',
  'colorSystem',
  'colorLight',
  'colorSepia',
  'colorDark',
  'listen',
  'pause',
  'resume',
  'stop',
  'noVoice',
  'always',
  'close',
] as const;
export type ReaderLabels = Record<(typeof READER_LABELS)[number], string>;

export const READER_COLORS = ['system', 'light', 'sepia', 'dark'] as const;
export type ReaderColor = (typeof READER_COLORS)[number];

export const READER_WORLD = 1020;
/** Main sends the page's preload the code that opens an article while the page still loads. */
export const READER_OPEN_CHANNEL = 'yalqen-reader:open';

/** What a site remembers. */
export interface ReaderStyle {
  size: number;
  easy: boolean;
  color: ReaderColor;
  always: boolean;
}

export const MIN_READER_SIZE = 16;
export const MAX_READER_SIZE = 32;
export const READER_SIZE_STEP = 2;
export const DEFAULT_READER_STYLE: Readonly<ReaderStyle> = { size: 20, easy: false, color: 'system', always: false };

export interface ReaderSetup {
  labels: ReaderLabels;
  style: ReaderStyle;
  /** The interface language, for pages that do not say which language they are in. */
  language: string;
}

export interface ReaderReport {
  style: ReaderStyle;
  speaking: boolean;
}

/** `mark` lies behind the paragraph that is read aloud. */
export const READER_PALETTE = {
  light: { page: '#faf8f3', text: '#252525', muted: '#5c5c5c', link: '#1460ad', mark: '#dfe9f7' },
  sepia: { page: '#f0e2c6', text: '#3a2e20', muted: '#5f4e37', link: '#0f4f8c', mark: '#e2cfa6' },
  dark: { page: '#202124', text: '#e1e1e1', muted: '#b0b0b0', link: '#8dbbf2', mark: '#323d50' },
} as const;

export function sanitizeReaderStyle(value: unknown): ReaderStyle | null {
  if (!value || typeof value !== 'object') return null;
  const { size, easy, color, always } = value as Record<string, unknown>;
  if (
    typeof size !== 'number' ||
    size < MIN_READER_SIZE ||
    size > MAX_READER_SIZE ||
    size % READER_SIZE_STEP !== 0 ||
    typeof easy !== 'boolean' ||
    !READER_COLORS.includes(color as ReaderColor) ||
    typeof always !== 'boolean'
  )
    return null;
  return { size, easy, color: color as ReaderColor, always };
}
