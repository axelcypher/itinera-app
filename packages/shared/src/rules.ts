import type { Item, ItemType, SectionType, TravelMode } from './types';

/** Which item types each kind of section holds. The server enforces it; the client uses it to offer only valid drops. */
const ACCEPTS: Record<SectionType, readonly ItemType[]> = {
  list: ['place', 'note'],
  day: ['place', 'note'],
  checklist: ['todo'],
};

export function sectionAccepts(sectionType: SectionType, itemType: ItemType): boolean {
  return ACCEPTS[sectionType].includes(itemType);
}

/**
 * The travel mode a place's own choice gives the leg to `nextPlaceId`: the choice belongs to the
 * pair it was made for, so after a reorder, a new place in between or a deletion the leg follows the
 * day's mode again, and an undo that restores the pair restores the choice. Null means "day's mode".
 */
export function effectiveLegMode(
  item: Pick<Item, 'legMode' | 'legTo'>,
  nextPlaceId: string | null | undefined,
): TravelMode | null {
  return item.legMode && item.legTo && item.legTo === nextPlaceId ? item.legMode : null;
}
