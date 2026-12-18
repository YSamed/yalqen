export const EASELS_URL = 'yalqen://easels/';
export const MAX_CLIP_CHARS = 400_000;
export const EaselChannel = {
  list: 'yalqen-easels:list',
  open: 'yalqen-easels:open',
  create: 'yalqen-easels:create',
  rename: 'yalqen-easels:rename',
  remove: 'yalqen-easels:remove',
  add: 'yalqen-easels:add',
  patch: 'yalqen-easels:patch',
  moveItems: 'yalqen-easels:move-items',
  removeItems: 'yalqen-easels:remove-items',
  undo: 'yalqen-easels:undo',
  redo: 'yalqen-easels:redo',
  changed: 'yalqen-easels:changed',
} as const;
export interface EaselClip {
  id: string;
  kind: 'clip';
  x: number;
  y: number;
  w: number;
  h: number;
  src: string;
  url: string;
  title: string;
}
interface EaselImage {
  id: string;
  kind: 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  src: string;
  title: string;
}
interface EaselNote {
  id: string;
  kind: 'note';
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}
interface EaselText extends Omit<EaselNote, 'kind'> {
  kind: 'text';
  color: string;
}
export const EASEL_SHAPES = ['rect', 'ellipse', 'arrow'] as const;
// Width and height are signed: an arrow runs from (x, y) to (x + w, y + h).
interface EaselShape {
  id: string;
  kind: 'shape';
  shape: (typeof EASEL_SHAPES)[number];
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  width: number;
}
interface EaselStroke {
  id: string;
  kind: 'stroke';
  color: string;
  width: number;
  points: number[];
}
export type EaselItem = EaselClip | EaselImage | EaselNote | EaselText | EaselShape | EaselStroke;
export interface Easel {
  id: string;
  name: string;
  updatedAt: number;
  items: EaselItem[];
}
export interface EaselSummary {
  id: string;
  name: string;
  count: number;
}
interface EaselList {
  easels: EaselSummary[];
  writable: boolean;
}
export interface EaselApi {
  list(): Promise<EaselList | null>;
  open(id: string): Promise<Easel | null>;
  create(name: string): Promise<string | null>;
  rename(id: string, name: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  add(id: string, item: unknown): Promise<EaselItem | null>;
  patch(id: string, itemId: string, patch: unknown): Promise<boolean>;
  moveItems(id: string, itemIds: string[], dx: number, dy: number): Promise<boolean>;
  removeItems(id: string, itemIds: string[]): Promise<boolean>;
  undo(id: string): Promise<boolean>;
  redo(id: string): Promise<boolean>;
  onChange(listener: () => void): () => void;
}
