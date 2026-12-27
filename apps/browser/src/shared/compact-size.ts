export const COMPACT_ICON_SIZES = ['small', 'medium', 'large', 'xlarge'] as const;
export type CompactIconSize = (typeof COMPACT_ICON_SIZES)[number];
export const DEFAULT_COMPACT_ICON_SIZE: CompactIconSize = 'medium';

export interface CompactMetrics {
  /** Width of the icon column. */
  rail: number;
  /** Height of a tab or pinned tile in the column. */
  tile: number;
  /** Favicon size of a tab row. */
  icon: number;
  /** Favicon size of a pinned tile. */
  pinnedIcon: number;
}

const METRICS: Record<CompactIconSize, CompactMetrics> = {
  small: { rail: 42, tile: 30, icon: 14, pinnedIcon: 16 },
  medium: { rail: 50, tile: 36, icon: 16, pinnedIcon: 18 },
  large: { rail: 56, tile: 40, icon: 18, pinnedIcon: 20 },
  xlarge: { rail: 60, tile: 44, icon: 20, pinnedIcon: 22 },
};

export function isCompactIconSize(value: unknown): value is CompactIconSize {
  return (COMPACT_ICON_SIZES as readonly unknown[]).includes(value);
}

export function compactMetrics(size: CompactIconSize | undefined): CompactMetrics {
  return METRICS[size && isCompactIconSize(size) ? size : DEFAULT_COMPACT_ICON_SIZE];
}
