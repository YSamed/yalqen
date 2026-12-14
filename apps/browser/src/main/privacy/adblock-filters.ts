import { FiltersEngine } from '@ghostery/adblocker';

export interface FilterListsText {
  lists: string;
  resources?: string;
}

// Kept free of Electron so it can run in a worker thread; the result is the serialized engine.
export function parseFilterLists({ lists, resources }: FilterListsText): Uint8Array {
  const engine = FiltersEngine.parse(lists);
  if (resources !== undefined) engine.updateResources(resources, `${resources.length}`);
  return engine.serialize();
}
