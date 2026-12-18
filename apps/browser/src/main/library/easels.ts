import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  EASEL_SHAPES,
  MAX_CLIP_CHARS,
  type Easel,
  type EaselClip,
  type EaselItem,
  type EaselSummary,
} from '../../shared/easels.js';
import { readingUrl } from '../../shared/reading-list.js';
import { writeFileAtomic } from '../storage/json-file.js';

const MAX_EASELS = 20;
const MAX_ITEMS = 100;
const MAX_UNDO = 100;
const MAX_POINTS = 4000;
const MAX_NOTE = 2000;
const MAX_COORDINATE = 20_000;
const MAX_FILE = 8 * 1024 * 1024;
const COLOR = /^#[0-9a-f]{6}$/i;
const JPEG_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const easelName = (value: unknown): string | null =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 80) || null : null;

export function easelItem(value: unknown, allowClip: boolean, id: string = randomUUID()): EaselItem | null {
  const item = record(value);
  if (!item) return null;
  if (item.kind === 'note' || item.kind === 'text') {
    const { x, y, w, h, text, color } = item;
    const valid =
      within(x, -MAX_COORDINATE, MAX_COORDINATE) &&
      within(y, -MAX_COORDINATE, MAX_COORDINATE) &&
      within(w, 60, 1000) &&
      within(h, 40, 1000) &&
      typeof text === 'string' &&
      text.length <= MAX_NOTE;
    if (!valid) return null;
    if (item.kind === 'note') return { id, kind: 'note', x, y, w, h, text };
    return typeof color === 'string' && COLOR.test(color)
      ? { id, kind: 'text', x, y, w, h, text, color: color.toLowerCase() }
      : null;
  }
  if (item.kind === 'shape') {
    const { x, y, w, h, color, width } = item,
      shape = EASEL_SHAPES.find((name) => name === item.shape);
    return shape &&
      within(x, -MAX_COORDINATE, MAX_COORDINATE) &&
      within(y, -MAX_COORDINATE, MAX_COORDINATE) &&
      within(w, -MAX_COORDINATE, MAX_COORDINATE) &&
      within(h, -MAX_COORDINATE, MAX_COORDINATE) &&
      typeof color === 'string' &&
      COLOR.test(color) &&
      within(width, 1, 32)
      ? { id, kind: 'shape', shape, x, y, w, h, color: color.toLowerCase(), width }
      : null;
  }
  if (item.kind === 'stroke') {
    const { color, width, points } = item;
    return typeof color === 'string' &&
      COLOR.test(color) &&
      within(width, 1, 32) &&
      Array.isArray(points) &&
      points.length >= 4 &&
      points.length <= MAX_POINTS &&
      points.length % 2 === 0 &&
      points.every((point) => within(point, -MAX_COORDINATE, MAX_COORDINATE))
      ? {
          id,
          kind: 'stroke',
          color: color.toLowerCase(),
          width,
          points: (points as number[]).map((point) => Math.round(point * 10) / 10),
        }
      : null;
  }
  const { x, y, w, h, src, url, title } = item;
  if (
    !within(x, -MAX_COORDINATE, MAX_COORDINATE) ||
    !within(y, -MAX_COORDINATE, MAX_COORDINATE) ||
    !within(w, 20, 4000) ||
    !within(h, 20, 4000) ||
    typeof src !== 'string' ||
    src.length > MAX_CLIP_CHARS ||
    !JPEG_URL.test(src) ||
    typeof title !== 'string'
  )
    return null;
  const picture = { id, x, y, w, h, src, title: title.slice(0, 512) };
  if (item.kind === 'image') return { ...picture, kind: 'image' };
  const page = readingUrl(url);
  return allowClip && item.kind === 'clip' && page ? { ...picture, kind: 'clip', url: page } : null;
}

export class EaselStore {
  readonly file: string;
  private easels: Easel[] = [];
  private readonly history = new Map<string, { undo: EaselItem[][]; redo: EaselItem[][] }>();
  constructor(directory: string) {
    this.file = path.join(directory, 'easels.json');
    try {
      if (fs.statSync(this.file).size > MAX_FILE) return;
      const data: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(data)) return;
      const ids = new Set<string>();
      for (const value of data.slice(0, MAX_EASELS)) {
        const entry = record(value),
          name = easelName(entry?.name);
        if (!entry || !name || typeof entry.id !== 'string' || entry.id.length > 128 || ids.has(entry.id)) continue;
        if (!Array.isArray(entry.items) || !within(entry.updatedAt, 0, Number.MAX_SAFE_INTEGER)) continue;
        ids.add(entry.id);
        const items = entry.items.slice(0, MAX_ITEMS).flatMap((raw: unknown) => {
          const itemId = record(raw)?.id,
            item = typeof itemId === 'string' && itemId.length <= 128 ? easelItem(raw, true, itemId) : null;
          return item ? [item] : [];
        });
        this.easels.push({ id: entry.id, name, updatedAt: entry.updatedAt, items });
      }
    } catch {}
  }
  list(): EaselSummary[] {
    return this.easels.map(({ id, name, items }) => ({ id, name, count: items.length }));
  }
  get(id: string): Easel | null {
    return this.easels.find((easel) => easel.id === id) ?? null;
  }
  latest(): Easel | null {
    return this.easels.reduce<Easel | null>((a, b) => (a && a.updatedAt > b.updatedAt ? a : b), null);
  }
  create(name: unknown): Easel | null {
    const clean = easelName(name);
    if (!clean || this.easels.length >= MAX_EASELS) return null;
    const easel = { id: randomUUID(), name: clean, updatedAt: Date.now(), items: [] };
    return this.replace([...this.easels, easel]) ? easel : null;
  }
  rename(id: string, name: unknown): boolean {
    const clean = easelName(name);
    return !!clean && this.change(id, (easel) => ({ ...easel, name: clean }));
  }
  remove(id: string): boolean {
    const removed = this.get(id) !== null && this.replace(this.easels.filter((easel) => easel.id !== id));
    if (removed) this.history.delete(id);
    return removed;
  }
  add(id: string, value: unknown, allowClip = false): EaselItem | null {
    const item = easelItem(value, allowClip);
    const added =
      !!item &&
      this.change(id, (easel) => (easel.items.length < MAX_ITEMS ? { ...easel, items: [...easel.items, item] } : null));
    return added ? item : null;
  }
  clip(
    clip: Omit<EaselClip, 'id' | 'kind' | 'x' | 'y'>,
    fallbackName: string,
  ): { easel: Easel; item: EaselItem } | null {
    const easel = this.latest() ?? this.create(fallbackName);
    const offset = 40 + ((easel?.items.length ?? 0) % 10) * 30;
    const item = easel && this.add(easel.id, { ...clip, kind: 'clip', x: offset, y: offset }, true);
    return easel && item ? { easel: this.get(easel.id)!, item } : null;
  }
  patch(id: string, itemId: string, value: unknown): boolean {
    const patch = record(value);
    if (!patch) return false;
    const allowed = Object.fromEntries(
      ['x', 'y', 'w', 'h', 'text'].filter((key) => key in patch).map((key) => [key, patch[key]]),
    );
    return this.change(id, (easel) => {
      const target = easel.items.find((item) => item.id === itemId);
      const merged = target && target.kind !== 'stroke' ? easelItem({ ...target, ...allowed }, true, itemId) : null;
      return merged ? { ...easel, items: easel.items.map((item) => (item.id === itemId ? merged : item)) } : null;
    });
  }
  moveItems(id: string, itemIds: string[], dx: unknown, dy: unknown): boolean {
    if (!within(dx, -MAX_COORDINATE, MAX_COORDINATE) || !within(dy, -MAX_COORDINATE, MAX_COORDINATE)) return false;
    return this.change(id, (easel) => {
      const ids = new Set(itemIds);
      if (!easel.items.some((item) => ids.has(item.id))) return null;
      const items = easel.items.map((item) => {
        if (!ids.has(item.id)) return item;
        const moved =
          item.kind === 'stroke'
            ? { ...item, points: item.points.map((point, index) => point + (index % 2 ? dy : dx)) }
            : { ...item, x: item.x + dx, y: item.y + dy };
        return easelItem(moved, true, item.id);
      });
      return items.every((item) => item !== null) ? { ...easel, items } : null;
    });
  }
  removeItems(id: string, itemIds: string[]): boolean {
    return this.change(id, (easel) => {
      const items = easel.items.filter((item) => !itemIds.includes(item.id));
      return items.length < easel.items.length ? { ...easel, items } : null;
    });
  }
  undo(id: string): boolean {
    return this.step(id, 'undo', 'redo');
  }
  redo(id: string): boolean {
    return this.step(id, 'redo', 'undo');
  }
  // Having nothing to undo or redo is not a failure; false means the board is gone or could not be saved.
  private step(id: string, from: 'undo' | 'redo', to: 'undo' | 'redo'): boolean {
    const easel = this.get(id),
      history = this.history.get(id),
      items = history?.[from].at(-1);
    if (!easel || !history || !items) return !!easel;
    if (!this.store(easel, { ...easel, items })) return false;
    history[from].pop();
    history[to].push(easel.items);
    return true;
  }
  private change(id: string, update: (easel: Easel) => Easel | null): boolean {
    const easel = this.get(id),
      next = easel && update(easel);
    if (!next || !this.store(easel, next)) return false;
    if (next.items !== easel.items) {
      const undo = this.history.get(id)?.undo ?? [];
      this.history.set(id, { undo: [...undo, easel.items].slice(-MAX_UNDO), redo: [] });
    }
    return true;
  }
  private store(easel: Easel, next: Easel): boolean {
    return this.replace(this.easels.map((item) => (item === easel ? { ...next, updatedAt: Date.now() } : item)));
  }
  private replace(easels: Easel[]): boolean {
    const json = JSON.stringify(easels);
    const saved = json.length <= MAX_FILE && writeFileAtomic(this.file, json);
    if (saved) this.easels = easels;
    return saved;
  }
}
