import { readingUrl } from './reading-list.js';
import { decodeEntities, elementOf } from './xml.js';

export const LIVE_FOLDER_KINDS = ['feed', 'releases', 'commits', 'tags'] as const;
export type LiveFolderKind = (typeof LIVE_FOLDER_KINDS)[number];

export const MAX_FEED_ITEMS = 30;
const MAX_TITLE = 200;
const MAX_ID = 512;
const MAX_BLOCK = 20_000;

interface FeedItem {
  id: string;
  title: string;
  url: string;
}

export interface ParsedFeed {
  title: string;
  items: FeedItem[];
}

export interface LiveFolderView {
  id: string;
  title: string;
  collapsed: boolean;
  failed: boolean;
  unread: number;
  items: { id: string; title: string; unread: boolean }[];
}

export function isLiveFolderKind(value: unknown): value is LiveFolderKind {
  return (LIVE_FOLDER_KINDS as readonly unknown[]).includes(value);
}

export function liveFolderName(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '';
}

export function feedSourceUrl(value: unknown): string | null {
  const url = readingUrl(value);
  return url?.startsWith('https://') ? url : null;
}

export function liveFolderSource(kind: LiveFolderKind, input: unknown): { url: string; name: string } | null {
  if (typeof input !== 'string') return null;
  if (kind === 'feed') {
    const url = feedSourceUrl(input.trim());
    return url ? { url, name: '' } : null;
  }
  const match = /^(?:https:\/\/github\.com\/)?([\w.-]{1,100})\/([\w.-]{1,100})\/?$/.exec(input.trim());
  if (!match || match.slice(1).some((part) => /^\.+$/.test(part))) return null;
  return { url: `https://github.com/${match[1]}/${match[2]}/${kind}.atom`, name: `${match[1]}/${match[2]}` };
}

function plain(raw: string): string {
  const text = raw
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part, index) => (index % 2 ? part.slice(9, -3) : decodeEntities(part)))
    .join('');
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE);
}

function attribute(attributes: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attributes);
  return match ? (match[1] ?? match[2]) : null;
}

function blocks(xml: string, tag: string): string[] {
  const open = new RegExp(`<${tag}[\\s>]`, 'gi');
  const close = new RegExp(`</${tag}`, 'gi');
  const found: string[] = [];
  for (let start = open.exec(xml); start && found.length < MAX_FEED_ITEMS * 2; start = open.exec(xml)) {
    close.lastIndex = start.index;
    const end = close.exec(xml);
    if (!end) break;
    found.push(xml.slice(start.index, Math.min(end.index, start.index + MAX_BLOCK)));
    open.lastIndex = end.index;
  }
  return found;
}

function itemUrl(block: string, base: string): string | null {
  for (const match of block.matchAll(/<link\b([^>]*?)(?:\/>|>([\s\S]*?)<\/link\s*>)/gi)) {
    const rel = attribute(match[1], 'rel');
    if (rel !== null && rel.toLowerCase() !== 'alternate') continue;
    const href = attribute(match[1], 'href');
    try {
      const url = readingUrl(new URL(href !== null ? decodeEntities(href) : plain(match[2] ?? ''), base).href);
      if (url) return url;
    } catch {}
  }
  return null;
}

export function parseFeed(text: string, base: string): ParsedFeed | null {
  if (!/<(?:rss|feed|rdf:rdf)[\s>]/i.test(text.slice(0, 8192))) return null;
  const list = blocks(text, 'item');
  const entries = list.length > 0 ? list : blocks(text, 'entry');
  const first = text.search(/<(?:item|entry)[\s>]/i);
  const items: FeedItem[] = [];
  const seen = new Set<string>();
  for (const block of entries) {
    const url = itemUrl(block, base);
    if (!url) continue;
    const id = (plain(elementOf(block, 'guid') || elementOf(block, 'id')) || url).slice(0, MAX_ID);
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({ id, title: plain(elementOf(block, 'title')) || url, url });
    if (items.length >= MAX_FEED_ITEMS) break;
  }
  return { title: plain(elementOf(text.slice(0, first < 0 ? MAX_BLOCK : Math.min(first, MAX_BLOCK)), 'title')), items };
}
