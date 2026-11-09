import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { LatLng, MoveKind } from '@itinera/shared';
import type { PlaceFilter } from './filter/placeFilters';

/** What the left pane shows: the itinerary, its timeline, the places by filter, the budget or the statistics. */
export type TripView = 'plan' | 'timeline' | 'filter' | 'budget' | 'stats';

interface TripUiState {
  view: TripView;
  setView: (view: TripView) => void;
  /** Item picked in the list or on the map; the map pans to it and the list scrolls to it. */
  selectedItemId: string | null;
  selectItem: (id: string | null, options?: { scroll?: boolean }) => void;
  /**
   * The selected place's details slide in from the right; folded away they leave a tab at the edge.
   * Folding stays as it is from one selection to the next, until the details are asked for again.
   */
  detailsFolded: boolean;
  setDetailsFolded: (folded: boolean) => void;
  /** Selects a place and unfolds its details (its name clicked in the plan). */
  showDetails: (id: string) => void;
  /** The kinds of places the filter view shows (and the map with it); empty shows all. */
  placeFilters: ReadonlySet<PlaceFilter>;
  setPlaceFilters: (filters: ReadonlySet<PlaceFilter>) => void;
  /** What the map shows: one day, one stage (its days), or (null) everything. */
  mapFilter: MapFilter | null;
  setMapFilter: (filter: MapFilter | null) => void;
  /** The day the map shows (its filter, when that is a day); null shows a stage or everything. */
  mapSectionId: string | null;
  /** Shows only this day on the map; null shows everything. */
  setMapSectionId: (id: string | null) => void;
  /** Small screens show either the plan or the map. */
  mobileMap: boolean;
  setMobileMap: (value: boolean) => void;
  /** Scrolls to a part of the plan, unfolding the stage it lies in first. */
  scrollToAnchor: (anchorId: string) => void;
  /**
   * Stages whose days are folded away (by the id of the day each starts at). Folded days stay in the
   * page, hidden and marked with FOLDED_STAGE_ATTRIBUTE, so going to one of them can unfold its stage.
   */
  collapsedStages: ReadonlySet<string>;
  setStageCollapsed: (stageId: string, collapsed: boolean) => void;
  /** Which part of the plan is scrolled into view, for the left rail. */
  planBlock: PlanBlock;
  setPlanBlock: (block: PlanBlock) => void;
  /** A way being drawn on the map (for a leg or a day); null when the map is not drawing. */
  drawing: DrawTarget | null;
  /** Starts drawing on the map (on a phone the map comes up); null stops without saving. */
  setDrawing: (target: DrawTarget | null) => void;
}

/** What a way drawn on the map is for: a leg (its two ends, shown as the line's start and end) or a day. */
export interface DrawTarget {
  /** Shown while drawing, e.g. "Castelo → Alfama" or "Wanderung am 2. Mai". */
  label: string;
  kind: MoveKind;
  leg?: { fromId: string; toId: string; from: LatLng; to: LatLng };
  date?: string;
}

export type PlanBlock = 'overview' | 'itinerary';

/** A day (its section id) or a stage (the id of the day it starts at) to show on the map alone. */
export interface MapFilter {
  kind: 'day' | 'stage';
  id: string;
}

const TripUiContext = createContext<TripUiState | null>(null);
// Hover changes on every pointer move. Kept apart so only the map re-renders, while list cards
// only need the (stable) setter.
const HoverValueContext = createContext<string | null>(null);
const HoverSetContext = createContext<(id: string | null) => void>(() => undefined);

export const anchorId = (kind: 'section' | 'item' | 'block' | 'stage', id: string) => `${kind}-${id}`;

/** Set on a day hidden in a folded stage: the stage's id. */
export const FOLDED_STAGE_ATTRIBUTE = 'data-folded-stage';

export function TripUiProvider({ children }: { children: ReactNode }) {
  const [view, setViewState] = useState<TripView>('plan');
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [planBlock, setPlanBlock] = useState<PlanBlock>('overview');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [detailsFolded, setDetailsFolded] = useState(false);
  const [placeFilters, setPlaceFilters] = useState<ReadonlySet<PlaceFilter>>(() => new Set());
  const [mapFilter, setMapFilter] = useState<MapFilter | null>(null);
  const [mobileMap, setMobileMap] = useState(false);
  const [drawing, setDrawingState] = useState<DrawTarget | null>(null);
  const setDrawing = useCallback((target: DrawTarget | null) => {
    setDrawingState(target);
    if (target) setMobileMap(true);
  }, []);
  const mapSectionId = mapFilter?.kind === 'day' ? mapFilter.id : null;
  const setMapSectionId = useCallback((id: string | null) => setMapFilter(id ? { kind: 'day', id } : null), []);

  const [collapsedStages, setCollapsedStages] = useState<ReadonlySet<string>>(() => new Set());
  const setStageCollapsed = useCallback(
    (stageId: string, collapsed: boolean) =>
      setCollapsedStages((current) => {
        if (current.has(stageId) === collapsed) return current;
        const next = new Set(current);
        if (collapsed) next.add(stageId);
        else next.delete(stageId);
        return next;
      }),
    [],
  );

  /** Unfolds the stage the element is hidden in (if it is), then runs `then` once it shows again. */
  const reveal = useCallback(
    (element: HTMLElement | null, then: () => void) => {
      const stage = element?.closest<HTMLElement>(`[${FOLDED_STAGE_ATTRIBUTE}]`)?.getAttribute(FOLDED_STAGE_ATTRIBUTE);
      if (!stage) return then();
      // Committed at once (the day loses `hidden`), so the scroll that follows finds it laid out; callers
      // run this from a frame callback, never during a render.
      flushSync(() => setStageCollapsed(stage, false));
      then();
    },
    [setStageCollapsed],
  );

  const scrollToAnchor = useCallback(
    (id: string) => {
      // Wait a frame so a view switch has rendered the target first.
      requestAnimationFrame(() => {
        const target = document.getElementById(id);
        reveal(target, () => target?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      });
    },
    [reveal],
  );

  const setView = useCallback((next: TripView) => {
    setViewState(next);
    setMobileMap(false);
  }, []);

  const selectItem = useCallback(
    (id: string | null, options?: { scroll?: boolean }) => {
      setSelectedItemId(id);
      if (id && options?.scroll) {
        setViewState('plan');
        setMobileMap(false);
        requestAnimationFrame(() => {
          const target = document.getElementById(anchorId('item', id));
          reveal(target, () => target?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        });
      }
    },
    [reveal],
  );

  const showDetails = useCallback(
    (id: string) => {
      selectItem(id);
      setDetailsFolded(false);
    },
    [selectItem],
  );

  const value = useMemo(
    () => ({
      view,
      setView,
      selectedItemId,
      selectItem,
      detailsFolded,
      setDetailsFolded,
      showDetails,
      placeFilters,
      setPlaceFilters,
      mapFilter,
      setMapFilter,
      mapSectionId,
      setMapSectionId,
      mobileMap,
      setMobileMap,
      scrollToAnchor,
      collapsedStages,
      setStageCollapsed,
      planBlock,
      setPlanBlock,
      drawing,
      setDrawing,
    }),
    [
      view,
      setView,
      selectedItemId,
      selectItem,
      detailsFolded,
      showDetails,
      placeFilters,
      mapFilter,
      mapSectionId,
      setMapSectionId,
      mobileMap,
      scrollToAnchor,
      collapsedStages,
      setStageCollapsed,
      planBlock,
      drawing,
      setDrawing,
    ],
  );
  return (
    <TripUiContext.Provider value={value}>
      <HoverSetContext.Provider value={setHoveredItemId}>
        <HoverValueContext.Provider value={hoveredItemId}>{children}</HoverValueContext.Provider>
      </HoverSetContext.Provider>
    </TripUiContext.Provider>
  );
}

export function useTripUi(): TripUiState {
  const context = useContext(TripUiContext);
  if (!context) throw new Error('useTripUi outside TripUiProvider');
  return context;
}

/** The item under the pointer in the list or on the map. */
export const useHoveredItem = () => useContext(HoverValueContext);
export const useSetHoveredItem = () => useContext(HoverSetContext);
