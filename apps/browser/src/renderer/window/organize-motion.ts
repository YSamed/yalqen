import type { MessageKey } from '../../shared/locales/en';
import type { OrganizeMotion, OrganizeReason } from '../../shared/tab-organize';

const FLY_MS = 440;
const STAGGER_MS = 28;
// A busy machine can deliver the moved tabs late; past the folders' 4 s highlight a flight would come out of nowhere.
const SETTLE_LIMIT_MS = 4000;

export function organizeReasonKey(reason: OrganizeReason): MessageKey {
  return `tabOrganize.reason.${reason}`;
}

function rowOf(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.row[data-tab-id="${CSS.escape(id)}"]`);
}

function folderOf(row: HTMLElement): string | null {
  return row.closest<HTMLElement>('[data-folder-card]')?.dataset.folderCard ?? null;
}

// Rows move between separate lists, so Svelte's flip cannot follow them: measure before, then play from there.
export function flyIntoFolders(motion: OrganizeMotion, reduced: boolean): void {
  const targets = motion.groups.flatMap((group) =>
    group.tabIds.map((id) => ({ id, folder: motion.undo ? null : group.name })),
  );
  const before = new Map(targets.flatMap(({ id }) => (rowOf(id) ? [[id, rowOf(id)!.getBoundingClientRect()]] : [])));
  if (reduced || before.size === 0) return;
  const started = performance.now();
  const settle = () => {
    const moved = targets.every(({ id, folder }) => {
      const row = rowOf(id);
      return !row || folderOf(row) === folder;
    });
    if (!moved) {
      if (performance.now() - started < SETTLE_LIMIT_MS) requestAnimationFrame(settle);
      return;
    }
    targets.forEach(({ id }, index) => {
      const row = rowOf(id);
      const from = before.get(id);
      if (!row || !from) return;
      const to = row.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      // Dimmed mid-flight so titles crossing each other do not read as one jumble.
      row.animate(
        [
          { transform: `translate(${dx}px, ${dy}px)`, opacity: 1 },
          { opacity: 0.35, offset: 0.45 },
          { transform: 'none', opacity: 1 },
        ],
        {
          duration: FLY_MS,
          delay: index * STAGGER_MS,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          fill: 'backwards',
        },
      );
    });
  };
  requestAnimationFrame(settle);
}
