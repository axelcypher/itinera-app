import { Fragment } from 'react';
import { ChevronRight } from 'lucide-react';
import type { TransitPlan, TransitRide } from '@itinera/shared';
import { formatDistance } from '../../lib/format';

/** Black or white text, whichever reads on the line's colour. */
function textOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (r! * 299 + g! * 587 + b! * 114) / 1000 > 150 ? '#1f2328' : '#ffffff';
}

const rideName = (ride: TransitRide) => ride.lineNameEn ?? ride.lineName;

/** "Ginza Line: Shibuya → Asakusa, 15 Halte, 32 Min. (Tokyo Metro)" */
export const rideTitle = (ride: TransitRide) =>
  `${rideName(ride)}: ${ride.fromStation} → ${ride.toStation}, ${ride.stops} ${ride.stops === 1 ? 'Halt' : 'Halte'}, ${Math.round(ride.minutes)} Min.${ride.operator ? ` (${ride.operator})` : ''}`;

/**
 * The lines of a leg by public transport on a network of ours (Tokyo): one badge per ride in the
 * line's colour, from the first station on, with the walk to and from it; credited to OpenStreetMap.
 */
export function TransitRides({ plan }: { plan: TransitPlan }) {
  const first = plan.rides[0];
  if (!first) return null;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-1" role="group" aria-label="Verbindung">
      <span>ab {first.fromStation}:</span>
      {plan.rides.map((ride, i) => (
        <Fragment key={`${ride.lineId}-${i}`}>
          {i > 0 && (
            <>
              <ChevronRight className="h-3 w-3 text-ink-soft" aria-hidden />
              <span className="sr-only">umsteigen</span>
            </>
          )}
          <span
            title={rideTitle(ride)}
            className="rounded px-1.5 py-px text-[11px] font-semibold"
            style={ride.color ? { backgroundColor: ride.color, color: textOn(ride.color) } : undefined}
          >
            {rideName(ride)}
            <span className="sr-only">, {rideTitle(ride)}</span>
          </span>
        </Fragment>
      ))}
      <span>
        bis {plan.rides.at(-1)!.toStation}
        {plan.walkMeters > 0 && ` · ${formatDistance(plan.walkMeters)} zu Fuß`}
      </span>
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
        className="text-ink-soft hover:underline"
        title="Netz und Linien aus OpenStreetMap; Zeiten geschätzt"
      >
        © OSM
      </a>
    </div>
  );
}
