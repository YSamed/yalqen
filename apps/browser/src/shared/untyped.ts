// Readers for values that nothing guarantees: files, pages, extensions and agents send them.

export const objectOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const stringsOf = (value: unknown): string[] => listOf(value).filter((item) => typeof item === 'string');
