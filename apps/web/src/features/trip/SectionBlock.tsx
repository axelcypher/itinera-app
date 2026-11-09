import { Fragment, useState, type ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowDownWideNarrow,
  ChevronDown,
  Flag,
  Footprints,
  Map as MapIcon,
  MoreHorizontal,
  Route,
  Sparkles,
  Trash2,
} from 'lucide-react';
import clsx from 'clsx';
import {
  effectiveLegMinutes,
  effectiveLegMode,
  effectiveLodgingLegMinutes,
  effectiveLodgingLegMode,
  isLodgingStop,
  isStation,
  shownPlace,
  TRAVEL_MODES,
  type DayWeather,
  type Item,
  type Reservation,
  type Section,
  type TripDetail,
} from '@itinera/shared';
import { IconButton } from '../../components/ui/Button';
import { InlineText } from '../../components/ui/InlineText';
import { Menu } from '../../components/ui/Menu';
import { useToast } from '../../components/ui/Toast';
import { api } from '../../lib/api';
import { formatDayHeader, formatDistance, formatDuration } from '../../lib/format';
import { useSectionRoute, useTripActivity } from '../../lib/queries';
import { dayIndex, sectionColor } from '../../lib/sections';
import { AddItemBar } from './AddItemBar';
import { dayLegs, stopPlace, timelineLegs } from './dayLegs';
import { dayReservations, dayTimeline, type DayReservation, type TimelineRow } from './dayReservations';
import { LodgingStopCard, NoteCard, PlaceCard, TodoRow, type HandleProps } from './ItemCards';
import { sectionDropId } from './order';
import { RESERVATION_INFO } from './reservationTypes';
import { DayColorButton } from './DayColor';
import { dayMovement } from './stats/insights';
import { routeTotals, TRAVEL_MODE_INFO, TravelLeg } from './travel';
import { anchorId, FOLDED_STAGE_ATTRIBUTE, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';
import { DayWeatherChip } from './weather';

interface SectionBlockProps {
  trip: TripDetail;
  section: Section;
  /** Current order while dragging; differs from section.items during a drag. */
  items: Item[];
  dragging: boolean;
  actions: TripActions;
  onAddExpense: (item: Item) => void;
  onOpenReservation: (reservation: Reservation) => void;
  /** Days that start no stage: a new stage starts here (the menu offers it). */
  onStartStage?: (sectionId: string) => void;
  /** A day of a stage: headed below the stage's heading. */
  inStage?: boolean;
  /** The id of the folded stage the day is hidden in. */
  foldedStage?: string;
  /** A past day's weather, where kept. */
  weather?: DayWeather;
}

/** `disabled`: in a folded stage, hidden: it can be neither picked up nor dropped onto. */
function SortableItem({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled: boolean;
  children: (handle: HandleProps) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={clsx(isDragging && 'opacity-30')}
    >
      {children({ ref: setActivatorNodeRef, ...attributes, ...listeners })}
    </div>
  );
}

/** A reservation in the day's timeline: departure, check-in, the night's lodging, … Opens the reservation. */
function ReservationRow({ entry, onOpen }: { entry: DayReservation; onOpen: (r: Reservation) => void }) {
  const Icon = RESERVATION_INFO[entry.reservation.type].icon;
  return (
    <button
      onClick={() => onOpen(entry.reservation)}
      className={clsx(
        'ml-10 flex w-[calc(100%-2.5rem)] items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm hover:shadow-card',
        entry.moment === 'stay' ? 'border-dashed border-gray-300 bg-white text-ink-muted' : 'border-gray-200 bg-white',
      )}
    >
      <Icon className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
      <span className="font-semibold">
        {entry.label}
        {entry.time && ` ${entry.time}`}
      </span>
      <span className="truncate text-ink-muted">{entry.detail}</span>
    </button>
  );
}

export function SectionBlock({
  trip,
  section,
  items,
  dragging,
  actions,
  onAddExpense,
  onOpenReservation,
  onStartStage,
  inStage = false,
  foldedStage,
  weather,
}: SectionBlockProps) {
  const DayHeading = inStage ? 'h4' : 'h3';
  const ui = useTripUi();
  const toast = useToast();
  const [collapsed, setCollapsed] = useState(false);
  // A day hidden in a folded stage takes no drops (the keyboard could otherwise move a place into it).
  const { setNodeRef, isOver } = useDroppable({ id: sectionDropId(section.id), disabled: foldedStage !== undefined });
  const color = sectionColor(trip, section);
  const isDay = section.type === 'day';
  const route = useSectionRoute(trip, section);
  // Legs stay visible while dragging: only legs whose ends are still neighbours (or still the day's
  // first or last place) are shown.
  const legs = dayLegs(trip, section, items, route.data);
  const segments = legs.all;
  const placeCount = items.filter(isStation).length;
  const totals = routeTotals(segments);
  // Steps and the distance on foot, as the statistics count them (step counter, Timeline, else the plan).
  const activity = useTripActivity(trip.id).data;
  const onFoot =
    isDay && section.date
      ? dayMovement(trip, { ...section, date: section.date }, dayIndex(trip, section) + 1, activity, route.data)
      : null;
  const showSteps = onFoot !== null && !onFoot.loading && (onFoot.steps !== null || onFoot.walkedMeters > 0);
  const hasTimes = items.some((i) => i.startTime);
  // Reservations of the day sit in the timeline by time (also while dragging, so nothing jumps).
  const entries = isDay && section.date ? dayReservations(trip, section.date) : [];
  const timeline: TimelineRow[] = dayTimeline(items, entries, timelineLegs(legs));
  // From a lodging every place may move; without one the first place stays first.
  const movable = placeCount - (legs.lodgings.start?.place ? 0 : 1);

  const optimize = async (fixEnd: boolean) => {
    const result = await actions.mutate(() => api.optimizeSection(trip.id, section.id, { fixEnd }));
    if (result) toast.success('Route optimiert');
  };

  /** A leg's ends and own way, for setting one by hand (typed, drawn, GPX). */
  const legWays = new Map(trip.tracks.map((t) => [`${t.fromId}|${t.toId}`, t]));
  const wayOf = (fromId: string, toId: string) => ({
    fromId,
    toId,
    track: legWays.get(`${fromId}|${toId}`) ?? null,
    timeZone: trip.timeZone,
    actions,
  });

  /** The leg from the lodging the day starts at, or to the one it ends at, with its mode and time. */
  const lodgingLeg = (side: 'start' | 'end') => {
    const leg = side === 'start' ? legs.start : legs.end;
    if (!leg?.segment) return null;
    const choice = side === 'start' ? section.startLeg : section.endLeg;
    const legMode = effectiveLodgingLegMode(choice, leg.ends);
    const mode = legMode ?? section.travelMode;
    const ends = { from: leg.ends.from.id, to: leg.ends.to.id };
    return (
      <TravelLeg
        key={`lodging-${side}`}
        segment={leg.segment}
        from={stopPlace(leg.ends.from)}
        to={stopPlace(leg.ends.to)}
        lodging={leg.label}
        dayMode={section.travelMode}
        legMode={legMode}
        legMinutes={effectiveLodgingLegMinutes(choice, leg.ends, mode)}
        onChangeMode={(legMode) =>
          void actions.setLodgingLeg(section.id, side, legMode ? { ...ends, legMode } : { legMode: null })
        }
        onChangeMinutes={(minutes) =>
          actions.setLodgingLeg(
            section.id,
            side,
            minutes ? { ...ends, legMinutes: minutes, legMinutesMode: mode } : { legMinutes: null },
          )
        }
        way={wayOf(ends.from, ends.to)}
      />
    );
  };

  let placeNumber = 0;
  const title = isDay && section.date ? formatDayHeader(section.date) : section.title;
  const checked = items.filter((i) => i.checked).length;
  const bodyId = `${anchorId('section', section.id)}-body`;

  return (
    <section
      ref={setNodeRef}
      id={anchorId('section', section.id)}
      hidden={foldedStage !== undefined}
      {...{ [FOLDED_STAGE_ATTRIBUTE]: foldedStage }}
      aria-label={isDay ? `Tag ${dayIndex(trip, section) + 1}, ${title}` : section.title}
      className={clsx(
        'scroll-mt-4 rounded-2xl border-b border-gray-100 py-5 transition-colors',
        isOver && dragging && 'bg-brand-50/50',
      )}
    >
      <header className="group/header flex items-start gap-2">
        <IconButton
          label={collapsed ? 'Aufklappen' : 'Zuklappen'}
          aria-expanded={!collapsed}
          aria-controls={collapsed ? undefined : bodyId}
          onClick={() => setCollapsed((v) => !v)}
          className="-ml-2 mt-0.5"
        >
          <ChevronDown className={clsx('h-5 w-5 transition-transform', collapsed && '-rotate-90')} />
        </IconButton>
        <div className="min-w-0 flex-1">
          {isDay ? (
            <>
              <div className="flex flex-wrap items-center gap-x-3">
                <DayHeading className="flex items-center gap-2 text-xl font-extrabold">
                  <DayColorButton
                    section={section}
                    color={color}
                    label={`Tag ${dayIndex(trip, section) + 1}`}
                    actions={actions}
                  />
                  {title}
                </DayHeading>
                <DayWeatherChip weather={weather} />
              </div>
              <InlineText
                value={section.subtitle}
                placeholder="Titel hinzufügen (z. B. Altstadt & Hafen)"
                ariaLabel={`Titel für Tag ${dayIndex(trip, section) + 1}`}
                maxLength={200}
                onSave={(subtitle) => actions.updateSection(section.id, { subtitle })}
                className="mt-0.5 text-sm font-medium text-ink-muted"
              />
            </>
          ) : (
            <InlineText
              required
              value={section.title}
              ariaLabel="Name der Liste"
              maxLength={120}
              onSave={(value) => actions.updateSection(section.id, { title: value })}
              className="text-xl font-extrabold"
            />
          )}
          {isDay && (placeCount > 0 || segments.length > 0) && (
            <p className="mt-1 text-xs text-ink-muted">
              {placeCount > 0 && (placeCount === 1 ? '1 Ort' : `${placeCount} Orte`)}
              {segments.length > 0 && (
                <>
                  {placeCount > 0 && ' · '}
                  {segments.some((s) => s.estimated && !s.manual) && 'ca. '}
                  {formatDuration(totals.seconds)}
                  {/* The mode word only fits when every leg uses the same one (a car route standing in for transit
                      does not, unless its time was entered by hand). */}
                  {segments.every((s) => s.mode === section.travelMode && (!s.fallbackMode || s.manual)) &&
                    ` ${TRAVEL_MODE_INFO[section.travelMode].label.toLowerCase()}`}
                  {' · '}
                  {formatDistance(totals.meters)}
                </>
              )}
            </p>
          )}
          {showSteps && (
            <p
              className="mt-0.5 flex items-center gap-1 text-xs text-ink-muted"
              title={
                onFoot.walkedMeasured
                  ? 'Gemessen (Schrittzähler)'
                  : onFoot.source === 'recorded'
                    ? 'Aus der Google-Maps-Zeitachse'
                    : 'Geschätzt aus den Fußwegen des Plans'
              }
            >
              <Footprints className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {onFoot.steps !== null && `${onFoot.stepsEstimated ? 'ca. ' : ''}${onFoot.steps.toLocaleString('de-DE')} Schritte`}
              {onFoot.steps !== null && onFoot.walkedMeters > 0 && ' · '}
              {onFoot.walkedMeters > 0 && `${formatDistance(onFoot.walkedMeters)} zu Fuß`}
            </p>
          )}
          {isDay && route.isError && !route.data && (
            <p className="mt-1 text-xs text-ink-muted" role="status">
              Fahrzeiten gerade nicht verfügbar
            </p>
          )}
          {section.type === 'checklist' && items.length > 0 && (
            <p className="mt-1 text-xs text-ink-muted">
              {checked} von {items.length} erledigt
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          {isDay && (
            <Menu
              header="Unterwegs mit"
              items={TRAVEL_MODES.map((mode) => {
                const Icon = TRAVEL_MODE_INFO[mode].icon;
                return {
                  label: TRAVEL_MODE_INFO[mode].label,
                  checked: mode === section.travelMode,
                  icon: <Icon className="h-4 w-4" />,
                  onSelect: () => void actions.updateSection(section.id, { travelMode: mode }),
                };
              })}
              trigger={({ toggle, triggerProps }) => {
                const Icon = TRAVEL_MODE_INFO[section.travelMode].icon;
                return (
                  <IconButton
                    label={`Verkehrsmittel: ${TRAVEL_MODE_INFO[section.travelMode].label}`}
                    onClick={toggle}
                    {...triggerProps}
                  >
                    <Icon className="h-4 w-4" />
                  </IconButton>
                );
              }}
            />
          )}
          <Menu
            items={
              isDay
                ? [
                    {
                      label: 'Route optimieren',
                      icon: <Sparkles className="h-4 w-4" />,
                      disabled: movable < 2,
                      onSelect: () => void optimize(false),
                    },
                    {
                      label: 'Optimieren, letzten Ort behalten',
                      icon: <Route className="h-4 w-4" />,
                      disabled: movable < 3,
                      onSelect: () => void optimize(true),
                    },
                    {
                      label: 'Nach Uhrzeit sortieren',
                      icon: <ArrowDownWideNarrow className="h-4 w-4" />,
                      disabled: !hasTimes,
                      onSelect: () => void actions.sortDayByTime(trip, section.id),
                    },
                    'divider',
                    {
                      label: ui.mapSectionId === section.id ? 'Alle Tage auf der Karte' : 'Nur diesen Tag auf der Karte',
                      icon: <MapIcon className="h-4 w-4" />,
                      onSelect: () => ui.setMapSectionId(ui.mapSectionId === section.id ? null : section.id),
                    },
                    ...(onStartStage
                      ? [
                          {
                            label: 'Neue Etappe ab hier',
                            icon: <Flag className="h-4 w-4" />,
                            onSelect: () => onStartStage(section.id),
                          },
                        ]
                      : []),
                  ]
                : [
                    {
                      label: section.type === 'checklist' ? 'Checkliste löschen' : 'Liste löschen',
                      icon: <Trash2 className="h-4 w-4" />,
                      danger: true,
                      onSelect: () => {
                        if (items.length === 0 || window.confirm(`„${section.title}" mit ${items.length} Einträgen löschen?`)) {
                          // Focus moves to the neighbouring section, not to <body>.
                          const own = document.getElementById(anchorId('section', section.id));
                          // With no other list left, the "Neue Liste" button is the natural next step.
                          const next =
                            (own?.nextElementSibling ?? own?.previousElementSibling)?.querySelector<HTMLElement>('button') ??
                            document.getElementById('add-list');
                          void actions.deleteSection(section.id).then(() => requestAnimationFrame(() => next?.focus()));
                        }
                      },
                    },
                  ]
            }
            trigger={({ toggle, triggerProps }) => (
              <IconButton label="Abschnitt-Optionen" onClick={toggle} {...triggerProps}>
                <MoreHorizontal className="h-4 w-4" />
              </IconButton>
            )}
          />
        </div>
      </header>

      {!collapsed && (
        <div id={bodyId} className="mt-3">
          <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            <div className={clsx('min-h-2', section.type === 'checklist' ? 'space-y-0.5' : 'space-y-2')}>
              {timeline.map((row) => {
                if (row.kind === 'reservation') {
                  return <ReservationRow key={row.entry.key} entry={row.entry} onOpen={onOpenReservation} />;
                }
                if (row.kind === 'lodgingLeg') return lodgingLeg(row.side);
                const item = row.item;
                const segment = legs.byItem.get(item.id);
                const next = segment && items.find((i) => i.id === segment.toItemId);
                const legMode = next ? effectiveLegMode(item, next.id) : null;
                const number = isDay && isStation(item) ? ++placeNumber : null;
                return (
                  <Fragment key={item.id}>
                    <SortableItem id={item.id} disabled={foldedStage !== undefined}>
                      {(handle) =>
                        item.place && isLodgingStop(item) ? (
                          <LodgingStopCard
                            trip={trip}
                            item={item}
                            actions={actions}
                            handle={handle}
                            color={color}
                            onOpenReservation={onOpenReservation}
                          />
                        ) : item.type === 'place' && item.place ? (
                          <PlaceCard
                            trip={trip}
                            item={item}
                            date={section.date}
                            actions={actions}
                            handle={handle}
                            color={color}
                            number={number}
                            onAddExpense={onAddExpense}
                          />
                        ) : item.type === 'todo' ? (
                          <TodoRow item={item} actions={actions} handle={handle} />
                        ) : (
                          <NoteCard trip={trip} item={item} actions={actions} handle={handle} />
                        )
                      }
                    </SortableItem>
                    {segment && item.place && next?.place && (
                      <TravelLeg
                        segment={segment}
                        from={shownPlace({ ...item, place: item.place }, trip.reservations)}
                        to={shownPlace({ ...next, place: next.place }, trip.reservations)}
                        dayMode={section.travelMode}
                        legMode={legMode}
                        legMinutes={effectiveLegMinutes(item, next.id, legMode ?? section.travelMode)}
                        onChangeMode={(mode) => void actions.updateItem(item.id, { legMode: mode, legTo: mode ? next.id : null })}
                        onChangeMinutes={(minutes) =>
                          actions.setLegMinutes(item.id, minutes, next.id, legMode ?? section.travelMode)
                        }
                        way={wayOf(item.id, next.id)}
                      />
                    )}
                  </Fragment>
                );
              })}
              {items.length === 0 && section.type !== 'checklist' && (
                <p className="rounded-xl border border-dashed border-gray-200 px-4 py-3 text-center text-sm text-ink-muted">
                  {isDay
                    ? 'Noch nichts geplant – Orte hierher ziehen oder unten suchen.'
                    : 'Füge Orte hinzu, die du sehen möchtest.'}
                </p>
              )}
            </div>
          </SortableContext>
          <AddItemBar trip={trip} section={section} actions={actions} />
        </div>
      )}
    </section>
  );
}
