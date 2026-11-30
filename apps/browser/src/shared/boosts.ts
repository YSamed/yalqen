export const BOOSTS_URL = 'yalqen://boosts/';
export const BoostChannel = {
  list: 'yalqen-boosts:list',
  save: 'yalqen-boosts:save',
  remove: 'yalqen-boosts:remove',
  changed: 'yalqen-boosts:changed',
  darkFetch: 'yalqen-boosts:dark-fetch',
  darkStart: 'yalqen-boosts:dark-start',
  darkTone: 'yalqen-boosts:dark-tone',
} as const;
export const DARK_WORLD = 1030;
export const DARK_FETCH_KEY = 'yalqenDarkFetch';
export const DARK_TONE_KEY = 'yalqenDarkTone';
export const DARK_BACKGROUND = '#1e1f21';
export const DARK_TEXT = '#e8e6e3';
export const DARK_BORDER = '#3f4246';
export const DARK_EARLY_STYLE_ID = 'yalqen-dark-early';
export interface DarkStart {
  code: string;
  tone: string;
}
export interface DarkFetchResult {
  status: number;
  type: string;
  body: Uint8Array;
}
export const BOOST_FONTS = ['system', 'serif', 'mono'] as const;
export type BoostFont = (typeof BOOST_FONTS)[number];
export interface Boost {
  enabled: boolean;
  accent: string | null;
  background: string | null;
  font: BoostFont | null;
  hidden: string[];
  css: string;
}
export interface BoostSite {
  origin: string;
  boost: Boost;
}
export interface BoostView {
  sites: BoostSite[];
  writable: boolean;
}
export interface BoostApi {
  list(): Promise<BoostView | null>;
  save(origin: string, boost: Boost): Promise<boolean>;
  remove(origin: string): Promise<boolean>;
  onChange(listener: () => void): () => void;
}
