import { FiltersEngine } from '@ghostery/adblocker';

export interface FilterListsText {
  lists: string;
  resources?: string;
}

// Ghostery supports neither option. It normally skips such a rule, but a value that ends in `$/` hides the options from
// its parser (ghostery/adblocker#5878), and what is left can block any address that contains "de".
const MISREAD_RULES = /^.*[$,](?:ipaddress|header)=.*\$\/$/gm;

// Kept free of Electron so it can run in a worker thread; the result is the serialized engine.
export function parseFilterLists({ lists, resources }: FilterListsText): Uint8Array {
  const engine = FiltersEngine.parse(lists.replace(MISREAD_RULES, ''));
  if (resources !== undefined) engine.updateResources(resources, `${resources.length}`);
  return engine.serialize();
}
