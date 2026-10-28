import type { Item, ItemType, ReorderItemsInput, SectionType, TripDetail } from '@itinera/shared';
import { sectionAccepts } from '@itinera/shared';

/** Item ids per section id: the shape drag and drop works on. */
export type Containers = Record<string, string[]>;

export function toContainers(trip: TripDetail): Containers {
  return Object.fromEntries(trip.sections.map((s) => [s.id, s.items.map((i) => i.id)]));
}

/**
 * The trip with its items rearranged as in `containers` (for optimistic updates). Leg modes need no
 * care: they are bound to their target place (effectiveLegMode).
 */
export function applyContainers(trip: TripDetail, containers: Containers): TripDetail {
  const items = new Map<string, Item>(trip.sections.flatMap((s) => s.items.map((i) => [i.id, i] as const)));
  return {
    ...trip,
    sections: trip.sections.map((section) => ({
      ...section,
      items: (containers[section.id] ?? []).flatMap((id, position) => {
        const item = items.get(id);
        return item ? [{ ...item, sectionId: section.id, position }] : [];
      }),
    })),
  };
}

/**
 * A local drag order brought up to date with the trip: items that disappeared meanwhile are dropped,
 * items that appeared (added from Explore or the map during a drag) are kept in their section.
 * Without this, a drop would hide them optimistically and the server would reject the order as stale.
 */
export function reconcile(trip: TripDetail, local: Containers): Containers {
  const current = toContainers(trip);
  const existing = new Set(Object.values(current).flat());
  const placed = new Set<string>();
  const result: Containers = {};
  for (const sectionId of Object.keys(current)) {
    result[sectionId] = (local[sectionId] ?? []).filter((id) => existing.has(id) && !placed.has(id) && placed.add(id));
  }
  for (const [sectionId, ids] of Object.entries(current)) {
    for (const id of ids) if (!placed.has(id)) result[sectionId]!.push(id);
  }
  return result;
}

/** The reorder request for every section whose order differs from the trip. */
export function changedSections(trip: TripDetail, next: Containers): ReorderItemsInput['sections'] {
  const current = toContainers(trip);
  return Object.keys(next)
    .filter((id) => (current[id] ?? []).join() !== (next[id] ?? []).join())
    .map((sectionId) => ({ sectionId, itemIds: next[sectionId] ?? [] }));
}

/** Containers after moving one item to the end of another section. */
export function moveToSection(trip: TripDetail, itemId: string, targetSectionId: string): Containers {
  const containers = toContainers(trip);
  for (const id of Object.keys(containers)) containers[id] = containers[id]!.filter((i) => i !== itemId);
  containers[targetSectionId] = [...(containers[targetSectionId] ?? []), itemId];
  return containers;
}

export const DROP_PREFIX = 'section:';
export const sectionDropId = (sectionId: string) => `${DROP_PREFIX}${sectionId}`;

/** The section an id belongs to: a section drop zone, or the section that currently holds the item. */
export function containerOf(containers: Containers, id: string): string | undefined {
  if (id.startsWith(DROP_PREFIX)) return id.slice(DROP_PREFIX.length);
  return Object.keys(containers).find((key) => containers[key]!.includes(id));
}

interface DragTarget {
  activeId: string;
  overId: string;
  itemType: ItemType;
  targetType: SectionType;
  /** Dropped over a section's own area (header or empty space) above its first item. */
  aboveFirstItem?: boolean;
}

/**
 * Moving across sections while dragging (dnd-kit's onDragOver): the item joins the target section at
 * the hovered item's slot, at the top when above the first item, otherwise at the end. Returns the
 * input unchanged when nothing moves or the target refuses this kind of item.
 */
export function moveAcross(containers: Containers, target: DragTarget): Containers {
  const from = containerOf(containers, target.activeId);
  const to = containerOf(containers, target.overId);
  if (!from || !to || from === to || !sectionAccepts(target.targetType, target.itemType)) return containers;
  const toList = [...(containers[to] ?? [])];
  const overIndex = toList.indexOf(target.overId);
  const index = overIndex >= 0 ? overIndex : target.aboveFirstItem ? 0 : toList.length;
  toList.splice(index, 0, target.activeId);
  return { ...containers, [from]: (containers[from] ?? []).filter((i) => i !== target.activeId), [to]: toList };
}

/** Reordering inside one section at drop time (dnd-kit's onDragEnd). */
export function moveWithin(containers: Containers, activeId: string, overId: string, aboveFirstItem = false): Containers {
  const container = containerOf(containers, activeId);
  if (!container || container !== containerOf(containers, overId)) return containers;
  const list = containers[container]!;
  const from = list.indexOf(activeId);
  const to = overId.startsWith(DROP_PREFIX) ? (aboveFirstItem ? 0 : list.length - 1) : list.indexOf(overId);
  if (from === to || to < 0) return containers;
  const next = [...list];
  next.splice(from, 1);
  next.splice(to, 0, activeId);
  return { ...containers, [container]: next };
}

/**
 * Items ordered by start time. Entries without a time stay right behind the entry they followed,
 * so a note about the museum keeps sitting under the museum.
 */
export function sortByTime(items: Item[]): Item[] {
  let carry = '';
  const keyed = items.map((item, index) => {
    if (item.startTime) carry = item.startTime;
    return { item, time: item.startTime ?? carry, index };
  });
  return keyed.sort((a, b) => a.time.localeCompare(b.time) || a.index - b.index).map((k) => k.item);
}
