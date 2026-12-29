import type { TabId, TabSnapshot } from '../../shared/types';
import type { TabGroup } from '../../shared/tab-groups';

export function mergeSplitRows(
  listOrder: readonly TabId[],
  splitGroups: readonly (readonly TabId[])[],
  tabsById: ReadonlyMap<TabId, TabSnapshot>,
) {
  const shownIndex = new Map(listOrder.map((id, index) => [id, index]));
  const merged = splitGroups.flatMap((group) => {
    const members = group.flatMap((id) => tabsById.get(id) ?? []);
    // A pinned tab stays in its tile, so a split with one shows on the other tab's row.
    const shown = members.filter((tab) => shownIndex.has(tab.id) && !(tab.pinned && !tab.group));
    if (members.length < 2 || shown.length === 0) return [];
    const head = shown.reduce((first, tab) => (shownIndex.get(tab.id)! < shownIndex.get(first.id)! ? tab : first));
    return [{ head, members }];
  });
  return {
    heads: new Map(merged.map(({ head, members }) => [head.id, members])),
    hidden: new Set(merged.flatMap(({ head, members }) => members.filter((tab) => tab !== head).map((tab) => tab.id))),
  };
}

export function panelFolders(groups: readonly TabGroup[]) {
  const groupsByName = new Map(groups.map((group) => [group.name, group]));

  function groupAncestors(group: TabGroup): TabGroup[] {
    const chain: TabGroup[] = [];
    for (let next = groupsByName.get(group.parent ?? ''); next; next = groupsByName.get(next.parent ?? ''))
      chain.push(next);
    return chain;
  }

  function canDropFolder(name: string, target: string): boolean {
    const folder = groupsByName.get(name),
      destination = groupsByName.get(target);
    return (
      !!folder &&
      !!destination &&
      folder.parent !== target &&
      !groupAncestors(destination).some((ancestor) => ancestor.name === name) &&
      name !== target
    );
  }

  function canPlaceFolder(name: string, target: string): boolean {
    const destination = groupsByName.get(target);
    return !!destination && name !== target && !groupAncestors(destination).some((ancestor) => ancestor.name === name);
  }

  function sections(visibleEntries: TabSnapshot[]) {
    const entriesByGroup = Map.groupBy(visibleEntries, (tab) => tab.group || '');
    return [
      { key: 'ungrouped', group: null, depth: 0, entries: entriesByGroup.get('') ?? [] },
      ...groups.flatMap((group) => {
        const ancestors = groupAncestors(group);
        return ancestors.some((ancestor) => ancestor.collapsed)
          ? []
          : [
              {
                key: 'group:' + group.name,
                group,
                depth: ancestors.length,
                entries: entriesByGroup.get(group.name) ?? [],
              },
            ];
      }),
    ].filter((section) => section.entries.length > 0 || (section.group && section.group.count === 0));
  }

  return { sections, canDropFolder, canPlaceFolder };
}
