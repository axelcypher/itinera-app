import { useCallback, useMemo, useState } from 'react';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Over,
  type Active,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CalendarDays, ListChecks, ListPlus, StickyNote } from 'lucide-react';
import { dayGroups, nextStageTitle, type Item, type Reservation, type TripDetail } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { formatDateRange } from '../../lib/format';
import { sectionColor, sectionLabel, shownLists } from '../../lib/sections';
import { Marker } from './placeKinds';
import { containerOf, DROP_PREFIX, moveAcross, moveWithin, type Containers } from './order';
import { SectionBlock } from './SectionBlock';
import { StageHeader } from './StageHeader';
import { anchorId, useTripUi } from './TripUi';
import { useDragOrder } from './useDragOrder';
import type { TripActions } from './useTripActions';
import { useTripWeather } from './weather';

interface PlanBoardProps {
  trip: TripDetail;
  actions: TripActions;
  onEditDates: () => void;
  onAddExpense: (item: Item) => void;
  onOpenReservation: (reservation: Reservation) => void;
}

/** True when the dragged card is above the first item of the section it hovers (e.g. over the header). */
function aboveFirstItem(active: Active, over: Over, containers: Containers): boolean {
  const sectionId = String(over.id).slice(DROP_PREFIX.length);
  const firstId = containers[sectionId]?.find((id) => id !== active.id);
  const dragged = active.rect.current.translated;
  if (!firstId || !dragged) return false;
  const first = document.getElementById(anchorId('item', firstId))?.getBoundingClientRect();
  return !!first && dragged.top + dragged.height / 2 < first.top + first.height / 2;
}

/** Lists, checklists and days with drag and drop between them (dnd-kit's multi-container pattern). */
export function PlanBoard({ trip, actions, onEditDates, onAddExpense, onOpenReservation }: PlanBoardProps) {
  const drag = useDragOrder(trip, actions.applyOrder);
  const { containers, activeId } = drag;
  const [creating, setCreating] = useState(false);
  const ui = useTripUi();
  const weather = useTripWeather(trip);
  const [focusStage, setFocusStage] = useState<string | null>(null);
  const clearFocusStage = useCallback(() => setFocusStage(null), []);

  const itemsById = useMemo(() => new Map(trip.sections.flatMap((s) => s.items.map((i) => [i.id, i] as const))), [trip]);
  const sectionsById = useMemo(() => new Map(trip.sections.map((s) => [s.id, s])), [trip]);

  const sensors = useSensors(
    // A small distance keeps clicks on the marker (select) apart from drags.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const describe = (id: string | number) => {
    const item = itemsById.get(String(id));
    return item?.place?.name ?? item?.text ?? 'Eintrag';
  };
  const describeTarget = (over: Over | null) => {
    if (!over) return 'außerhalb der Liste';
    const section = sectionsById.get(containerOf(containers, String(over.id)) ?? '');
    return section ? sectionLabel(trip, section) : 'der Liste';
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${describe(active.id)} aufgenommen.`,
    onDragOver: ({ active, over }) => `${describe(active.id)} über ${describeTarget(over)}.`,
    onDragEnd: ({ active, over }) => `${describe(active.id)} abgelegt in ${describeTarget(over)}.`,
    onDragCancel: ({ active }) => `Verschieben von ${describe(active.id)} abgebrochen.`,
  };

  const onDragStart = ({ active }: DragStartEvent) => drag.start(String(active.id));

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const item = itemsById.get(String(active.id));
    const target = sectionsById.get(containerOf(containers, String(over.id)) ?? '');
    if (!item || !target) return;
    const isSection = String(over.id).startsWith(DROP_PREFIX);
    const next = moveAcross(containers, {
      activeId: item.id,
      overId: String(over.id),
      itemType: item.type,
      targetType: target.type,
      aboveFirstItem: isSection && aboveFirstItem(active, over, containers),
    });
    if (next !== containers) drag.preview(next);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return drag.cancel();
    const isSection = String(over.id).startsWith(DROP_PREFIX);
    drag.drop(moveWithin(containers, String(active.id), String(over.id), isSection && aboveFirstItem(active, over, containers)));
  };

  const addSection = async (type: 'list' | 'checklist') => {
    setCreating(true);
    await actions.mutate(() => api.createSection(trip.id, { type, title: type === 'list' ? 'Neue Liste' : 'Checkliste' }));
    setCreating(false);
  };

  const groups = dayGroups(trip.sections);
  const stages = groups.flatMap((g) => (g.stage ? [g.stage] : []));
  /** A new stage from this day on, under a name to type over (its header takes the focus). */
  const startStage = (sectionId: string) => {
    setFocusStage(sectionId);
    void actions.setStageTitle(sectionId, nextStageTitle(stages));
  };
  /** `stage`: the day's stage, if any (its days are headed one level lower, and hidden while it is folded). */
  const render = (sectionId: string, stage?: string) => {
    const section = sectionsById.get(sectionId)!;
    const items = (containers[sectionId] ?? []).flatMap((id) => itemsById.get(id) ?? []);
    return (
      <SectionBlock
        key={sectionId}
        trip={trip}
        section={section}
        items={items}
        dragging={activeId !== null}
        actions={actions}
        onAddExpense={onAddExpense}
        onOpenReservation={onOpenReservation}
        onStartStage={section.type === 'day' && section.stageTitle == null ? startStage : undefined}
        inStage={stage !== undefined}
        foldedStage={stage !== undefined && ui.collapsedStages.has(stage) ? stage : undefined}
        weather={section.date ? weather.byDate.get(section.date) : undefined}
      />
    );
  };

  const activeItem = activeId ? itemsById.get(activeId) : undefined;
  const activeSection = activeItem ? sectionsById.get(activeItem.sectionId) : undefined;
  const lists = shownLists(trip);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'Zum Verschieben Leertaste oder Enter drücken. Mit den Pfeiltasten bewegen, mit Leertaste oder Enter ablegen, mit Escape abbrechen.',
        },
      }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={drag.cancel}
    >
      <div id="block-lists">{lists.map((s) => render(s.id))}</div>
      <div className="flex flex-wrap gap-2 py-4">
        <Button id="add-list" variant="secondary" size="sm" loading={creating} onClick={() => void addSection('list')}>
          <ListPlus className="h-4 w-4" /> Neue Liste
        </Button>
        <Button variant="secondary" size="sm" disabled={creating} onClick={() => void addSection('checklist')}>
          <ListChecks className="h-4 w-4" /> Checkliste
        </Button>
      </div>

      <div id="block-itinerary" className="mt-6 flex scroll-mt-4 items-end justify-between gap-4 border-b border-gray-200 pb-3">
        <h2 className="text-3xl font-extrabold">Reiseplan</h2>
        <button
          onClick={onEditDates}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-muted hover:text-ink"
        >
          <CalendarDays className="h-4 w-4" />
          {formatDateRange(trip.startDate, trip.endDate)}
        </button>
      </div>
      {/* One flat list (no wrapper per stage), so starting or ending a stage never remounts a day; the days
          of a folded stage stay in the page, hidden, so going to one of them can unfold it. */}
      {groups.flatMap(({ stage, days }, index) => {
        if (!stage) return days.map((s) => render(s.id));
        return [
          <StageHeader
            key={`stage-${stage.id}`}
            stage={stage}
            previousStageId={groups[index - 1]?.stage?.id ?? null}
            actions={actions}
            focusTitle={focusStage === stage.id}
            onFocused={clearFocusStage}
          />,
          ...days.map((s) => render(s.id, stage.id)),
        ];
      })}

      <DragOverlay>
        {activeItem && activeSection && (
          <div className="flex items-center gap-3 rounded-xl bg-white p-3 shadow-pop">
            {activeItem.place ? (
              <Marker color={sectionColor(trip, activeSection)} number={null} kind={activeItem.placeKind} />
            ) : (
              <StickyNote className="h-4 w-4 text-amber-600" />
            )}
            <span className="truncate text-sm font-bold">{activeItem.place?.name ?? activeItem.text}</span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
