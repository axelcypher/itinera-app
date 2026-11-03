import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { MAX_LEG_LINES, type LatLng, type TransitLine, type TransitPlan, type TransitRide } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { Popover } from '../../components/ui/Popover';
import { formatDistance, formatDuration } from '../../lib/format';
import { useTransitLines, useTransitOptions } from '../../lib/queries';
import { LineBadge, type BadgeLine } from './LineBadge';
import type { TripActions } from './useTripActions';

const rideName = (ride: TransitRide) => ride.lineNameEn ?? ride.lineName;
const rideBadge = (ride: TransitRide): BadgeLine => ({
  ref: ride.lineRef,
  color: ride.color,
  kind: ride.kind,
  name: rideName(ride),
});
const lineBadge = (line: TransitLine): BadgeLine => ({
  ref: line.ref,
  color: line.color,
  kind: line.kind,
  name: line.nameEn ?? line.name,
});

/** "Ginza Line: Shibuya → Asakusa, 15 Halte, 32 Min. (Tokyo Metro)" */
export const rideTitle = (ride: TransitRide) =>
  `${rideName(ride)}: ${ride.fromStation} → ${ride.toStation}, ${ride.stops} ${ride.stops === 1 ? 'Halt' : 'Halte'}, ${Math.round(ride.minutes)} Min.${ride.operator ? ` (${ride.operator})` : ''}`;

/** The lines a plan rides, each once, in order. */
const linesOf = (plan: TransitPlan) => [...new Set(plan.rides.map((ride) => ride.lineId))];
const sameLines = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** "direkt", "1× umsteigen" */
const transfers = (plan: TransitPlan) => (plan.rides.length === 1 ? 'direkt' : `${plan.rides.length - 1}× umsteigen`);

/** What choosing a leg's lines needs: its ends (for the connections between them) and the action. */
export interface LineChoiceTarget {
  from: LatLng;
  to: LatLng;
  fromId: string;
  toId: string;
  actions: TripActions;
}

/** The plan's rides as badges, with an arrow at each change. */
function RideBadges({ plan }: { plan: TransitPlan }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {plan.rides.map((ride, i) => (
        <Fragment key={`${ride.lineId}-${i}`}>
          {i > 0 && (
            <>
              <span className="text-gray-400" aria-hidden>
                ›
              </span>
              <span className="sr-only">umsteigen</span>
            </>
          )}
          <LineBadge line={rideBadge(ride)} title={rideTitle(ride)} />
        </Fragment>
      ))}
    </span>
  );
}

/**
 * The lines of a leg by public transport on a network of ours (Tokyo, Kansai, Shinkansen), kept small beside the leg:
 * each line's code as on the station signs, the stations, the walk; credited to OpenStreetMap. The
 * badges open the choice of the leg's lines.
 */
export function TransitRides({
  plan,
  lineChoice,
  choose,
}: {
  plan: TransitPlan;
  /** The lines chosen for the leg; null: planned automatically. */
  lineChoice: string[] | null;
  choose?: LineChoiceTarget;
}) {
  const first = plan.rides[0];
  if (!first) return null;
  const summary = plan.rides.map(rideTitle).join('; ');
  return (
    <div className="mt-0.5 text-[11px] text-ink-soft">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5" role="group" aria-label="Verbindung">
        {choose ? (
          <Popover
            label="Linien der Strecke"
            trigger={({ toggle, triggerProps }) => (
              <button
                type="button"
                onClick={toggle}
                {...triggerProps}
                aria-label={`Linien ändern (${summary})`}
                title="Linien ändern"
                className="-m-0.5 rounded p-0.5 hover:bg-gray-100"
              >
                <RideBadges plan={plan} />
              </button>
            )}
          >
            {(close) => <LineChoice plan={plan} lineChoice={lineChoice} target={choose} close={close} />}
          </Popover>
        ) : (
          <RideBadges plan={plan} />
        )}
        <span>
          {first.fromStation} → {plan.rides.at(-1)!.toStation}
          {plan.walkMeters > 0 && ` · ${formatDistance(plan.walkMeters)} zu Fuß`}
          {plan.localMeters > 0 && ` · ${formatDistance(plan.localMeters)} mit Bus oder Taxi (geschätzt)`}
          {plan.chosen && ' · gewählt'}
        </span>
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:underline"
          title="Netz und Linien aus OpenStreetMap; Zeiten geschätzt"
        >
          © OSM
        </a>
      </div>
      {lineChoice && !plan.chosen && (
        <p className="text-amber-700">Mit den gewählten Linien keine Verbindung: automatisch geplant.</p>
      )}
    </div>
  );
}

/**
 * The choice of a leg's lines: a connection from those found between its ends, the automatic one,
 * or lines picked by hand (the leg then rides only those, walking between them as needed).
 */
function LineChoice({
  plan,
  lineChoice,
  target,
  close,
}: {
  plan: TransitPlan;
  lineChoice: string[] | null;
  target: LineChoiceTarget;
  close: () => void;
}) {
  const options = useTransitOptions(target.from, target.to, true);
  const [picking, setPicking] = useState(false);
  // Back from the picker, focus returns to the button that opened it.
  const pickButton = useRef<HTMLButtonElement>(null);
  const [backFromPicker, setBackFromPicker] = useState(false);
  useEffect(() => {
    if (backFromPicker) pickButton.current?.focus();
  }, [backFromPicker]);
  // The first connection is the automatic one: shown with it, not again among the others.
  const [automatic, ...others] = options.data ?? [];
  const apply = (lineIds: string[] | null) => {
    void target.actions.setLegLines(target.fromId, target.toId, lineIds);
    close();
  };
  const optionClass = (active: boolean) =>
    clsx(
      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100',
      active && 'bg-brand-50 font-semibold text-brand-700',
    );

  if (picking) {
    const back = () => {
      setPicking(false);
      setBackFromPicker(true);
    };
    return <LinePicker target={target} initial={lineChoice ?? linesOf(plan)} onApply={apply} onBack={back} />;
  }
  return (
    <div className="w-72 space-y-1 text-sm">
      <button
        type="button"
        className={optionClass(lineChoice === null)}
        aria-pressed={lineChoice === null}
        onClick={() => apply(null)}
      >
        <span>Automatisch (schnellste)</span>
        {automatic && (
          <span className="ml-auto inline-flex items-center gap-2">
            <RideBadges plan={automatic} />
            <span className="shrink-0 text-xs font-normal text-ink-muted">{formatDuration(automatic.minutes * 60)}</span>
          </span>
        )}
      </button>
      {options.isPending && <p className="px-2 py-1 text-xs text-ink-muted">Verbindungen werden gesucht …</p>}
      {options.isError && <p className="px-2 py-1 text-xs text-red-700">Verbindungen konnten nicht geladen werden.</p>}
      {others.length > 0 && (
        <ul aria-label="Andere Verbindungen">
          {others.map((option) => {
            const lines = linesOf(option);
            const active = lineChoice !== null && sameLines(lineChoice, lines);
            return (
              <li key={lines.join()}>
                <button
                  type="button"
                  className={optionClass(active)}
                  aria-pressed={active}
                  onClick={() => apply(lines.slice(0, MAX_LEG_LINES))}
                >
                  <RideBadges plan={option} />
                  <span className="ml-auto shrink-0 text-xs text-ink-muted">
                    {formatDuration(option.minutes * 60)} · {transfers(option)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button ref={pickButton} type="button" className={optionClass(false)} onClick={() => setPicking(true)}>
        Linien selbst wählen …
      </button>
    </div>
  );
}

/** Lines shown at once in the picker; typing narrows them down. */
const PICKER_LIMIT = 40;

function LinePicker({
  target,
  initial,
  onApply,
  onBack,
}: {
  target: LineChoiceTarget;
  initial: string[];
  onApply: (lineIds: string[]) => void;
  onBack: () => void;
}) {
  // The server lists the lines stopping near the leg's ends first.
  const lines = useTransitLines(target.from, target.to, true);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>(initial.slice(0, MAX_LEG_LINES));
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus(), []);
  // A line no longer in the network (after a data update) cannot be listed to untick: drop it.
  useEffect(() => {
    if (lines.data) setChosen((now) => now.filter((id) => lines.data.some((line) => line.id === id)));
  }, [lines.data]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = lines.data ?? [];
    const matching = q
      ? all.filter((line) => [line.ref, line.name, line.nameEn, line.operator].some((text) => text?.toLowerCase().includes(q)))
      : all;
    // The chosen ones first, so they can be unticked without searching for them.
    const first = matching.filter((line) => chosen.includes(line.id));
    return [...first, ...matching.filter((line) => !chosen.includes(line.id))].slice(0, PICKER_LIMIT);
  }, [lines.data, query, chosen]);
  const full = chosen.length >= MAX_LEG_LINES;
  const toggle = (id: string) => setChosen((now) => (now.includes(id) ? now.filter((c) => c !== id) : [...now, id]));

  return (
    <div className="w-72 space-y-2 text-sm">
      <input
        ref={search}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Kürzel oder Name, z. B. JY, Ginza"
        aria-label="Linie suchen"
        className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm"
      />
      {lines.isPending && <p className="text-xs text-ink-muted">Linien werden geladen …</p>}
      <ul aria-label="Linien" className="max-h-60 space-y-0.5 overflow-y-auto">
        {shown.map((line) => {
          const checked = chosen.includes(line.id);
          return (
            <li key={line.id}>
              <label
                className={clsx(
                  'flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-gray-50',
                  !checked && full && 'cursor-not-allowed opacity-50',
                )}
              >
                <input type="checkbox" checked={checked} disabled={!checked && full} onChange={() => toggle(line.id)} />
                {line.ref && (
                  <span aria-hidden>
                    <LineBadge line={lineBadge(line)} />
                  </span>
                )}
                <span className="min-w-0 truncate">{line.nameEn ?? line.name}</span>
                {line.near && !checked && <span className="ml-auto shrink-0 text-[10px] text-ink-muted">in der Nähe</span>}
                {checked && <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden />}
              </label>
            </li>
          );
        })}
      </ul>
      {full && <p className="text-xs text-ink-muted">Höchstens {MAX_LEG_LINES} Linien je Strecke.</p>}
      <div className="flex justify-between gap-2">
        <Button size="sm" variant="secondary" onClick={onBack}>
          Zurück
        </Button>
        <Button size="sm" disabled={chosen.length === 0} onClick={() => onApply(chosen)}>
          Übernehmen
        </Button>
      </div>
    </div>
  );
}
