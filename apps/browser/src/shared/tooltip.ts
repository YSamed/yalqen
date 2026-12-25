import type { AnchorRect } from './types.js';

export interface TooltipTheme {
  dark: boolean;
  surface: string;
  text: string;
  accent: string;
  border: string;
}

export interface TooltipRequest {
  text: string;
  keys: string[];
  anchor: AnchorRect;
  theme: TooltipTheme;
}

export interface TooltipSize {
  width: number;
  height: number;
}

export const TOOLTIP_GAP = 6;

export interface OverlayShadow {
  y: number;
  blur: number;
}

export const TOOLTIP_PAD = 10;
export const TOOLTIP_SHADOW: OverlayShadow = { y: 3, blur: 7 };
export const TOOLTIP_EDGE = 8;
const TOOLTIP_MAX_TEXT = 200;

const SHORTCUT = /^(.*\S)\s*\(([⌃⌥⇧⌘]+)([^\s()]{1,6})\)$/u;

const PC_MODIFIERS: [string, string][] = [
  ['⌃', 'Ctrl'],
  ['⌘', 'Ctrl'],
  ['⌥', 'Alt'],
  ['⇧', 'Shift'],
];

function pcModifiers(symbols: string): string[] {
  return [...new Set(PC_MODIFIERS.filter(([symbol]) => symbols.includes(symbol)).map(([, name]) => name))];
}

export function splitShortcut(title: string, mac = true): { text: string; keys: string[] } {
  const match = SHORTCUT.exec(title.trim());
  if (!match) return { text: title.trim(), keys: [] };
  const key = match[3].toUpperCase();
  if (mac) return { text: match[1], keys: [...match[2], key] };
  return { text: match[1], keys: [...pcModifiers(match[2]), key] };
}

export function platformKeys(text: string, mac: boolean): string {
  if (mac) return text;
  return text.replace(/([⌃⌥⇧⌘]+)(\S)/gu, (_match, symbols: string, key: string) =>
    [...pcModifiers(symbols), key.toUpperCase()].join('+'),
  );
}

export function acceleratorLabel(accelerator: string, mac: boolean): string {
  return accelerator.replace('CmdOrCtrl', mac ? 'Cmd' : 'Ctrl');
}

const MAC_SYMBOLS: Record<string, string> = { CmdOrCtrl: '⌘', Cmd: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Plus: '+' };

export function acceleratorSymbols(accelerator: string, mac: boolean): string {
  if (!mac) return acceleratorLabel(accelerator, mac).replace(/Plus$/, '+');
  const parts = accelerator.split('+').map((part) => MAC_SYMBOLS[part] ?? part);
  const key = parts.pop()!;
  return [...'⌃⌥⇧⌘'].filter((symbol) => parts.includes(symbol)).join('') + key;
}

export function placeTooltip(anchor: AnchorRect, size: TooltipSize, area: TooltipSize): { x: number; y: number } {
  const centered = anchor.x + anchor.width / 2 - size.width / 2;
  const x = Math.max(TOOLTIP_EDGE, Math.min(centered, area.width - size.width - TOOLTIP_EDGE));
  const below = anchor.y + anchor.height + TOOLTIP_GAP;
  const y = below + size.height <= area.height - TOOLTIP_EDGE ? below : anchor.y - TOOLTIP_GAP - size.height;
  return { x: Math.round(x), y: Math.round(Math.max(TOOLTIP_EDGE, y)) };
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function shortString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

export function validAnchor(value: unknown): AnchorRect | null {
  const rect = value as Record<string, unknown> | null;
  if (typeof rect !== 'object' || !rect || ![rect.x, rect.y, rect.width, rect.height].every(finite)) return null;
  return { x: rect.x as number, y: rect.y as number, width: rect.width as number, height: rect.height as number };
}

export function validTheme(value: unknown): TooltipTheme | null {
  const colors = value as Record<string, unknown> | null;
  if (typeof colors !== 'object' || !colors || typeof colors.dark !== 'boolean') return null;
  if (![colors.surface, colors.text, colors.accent, colors.border].every((color) => shortString(color, 120)))
    return null;
  return {
    dark: colors.dark,
    surface: colors.surface as string,
    text: colors.text as string,
    accent: colors.accent as string,
    border: colors.border as string,
  };
}

export function validTooltip(value: unknown): TooltipRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { text, keys, anchor, theme } = value as Record<string, unknown>;
  if (!shortString(text, TOOLTIP_MAX_TEXT)) return null;
  if (!Array.isArray(keys) || keys.length > 6 || !keys.every((key) => shortString(key, 6))) return null;
  const rect = validAnchor(anchor);
  const colors = validTheme(theme);
  if (!rect || !colors) return null;
  return { text, keys: keys as string[], anchor: rect, theme: colors };
}
