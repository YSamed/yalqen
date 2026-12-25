const LETTERS = 'sadfklewcmpghio';

export const MAX_LINK_HINTS = 2000;

// Expands the shortest label first and drops it, so no label starts with another one.
export function hintLabels(count: number): string[] {
  const labels = [''];
  let expanded = 0;
  while (labels.length - expanded < count || expanded === 0) {
    const prefix = labels[expanded++];
    for (const letter of LETTERS) labels.push(prefix + letter);
  }
  return labels.slice(expanded, expanded + count);
}
