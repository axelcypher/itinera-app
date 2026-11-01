import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type TripView = 'plan' | 'budget';

interface TripUiState {
  view: TripView;
  setView: (view: TripView) => void;
  /** Item picked in the list or on the map; the map pans to it and the list scrolls to it. */
  selectedItemId: string | null;
  selectItem: (id: string | null, options?: { scroll?: boolean }) => void;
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
  scrollToAnchor: (anchorId: string) => void;
  /** Which part of the plan is scrolled into view, for the left rail. */
  planBlock: PlanBlock;
  setPlanBlock: (block: PlanBlock) => void;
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

export function TripUiProvider({ children }: { children: ReactNode }) {
  const [view, setViewState] = useState<TripView>('plan');
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [planBlock, setPlanBlock] = useState<PlanBlock>('overview');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [mapFilter, setMapFilter] = useState<MapFilter | null>(null);
  const [mobileMap, setMobileMap] = useState(false);
  const mapSectionId = mapFilter?.kind === 'day' ? mapFilter.id : null;
  const setMapSectionId = useCallback((id: string | null) => setMapFilter(id ? { kind: 'day', id } : null), []);

  const scrollToAnchor = useCallback((id: string) => {
    // Wait a frame so a view switch has rendered the target first.
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, []);

  const setView = useCallback((next: TripView) => {
    setViewState(next);
    setMobileMap(false);
  }, []);

  const selectItem = useCallback((id: string | null, options?: { scroll?: boolean }) => {
    setSelectedItemId(id);
    if (id && options?.scroll) {
      setViewState('plan');
      setMobileMap(false);
      requestAnimationFrame(() =>
        document.getElementById(anchorId('item', id))?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      );
    }
  }, []);

  const value = useMemo(
    () => ({
      view,
      setView,
      selectedItemId,
      selectItem,
      mapFilter,
      setMapFilter,
      mapSectionId,
      setMapSectionId,
      mobileMap,
      setMobileMap,
      scrollToAnchor,
      planBlock,
      setPlanBlock,
    }),
    [view, setView, selectedItemId, selectItem, mapFilter, mapSectionId, setMapSectionId, mobileMap, scrollToAnchor, planBlock],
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
