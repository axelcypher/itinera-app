import { BedDouble } from 'lucide-react';
import { lodgingName, sectionLodgings, stopLodgings, type Item, type Section, type TripDetail } from '@itinera/shared';
import { IconButton } from '../../components/ui/Button';
import { Menu, type MenuItem } from '../../components/ui/Menu';
import type { TripActions } from './useTripActions';

/** The lodgings a section's day can stop at between its places (see stopLodgings); none for a list. */
export function sectionStopLodgings(trip: TripDetail, section: Pick<Section, 'type' | 'date'>) {
  return stopLodgings(sectionLodgings(trip.reservations, section));
}

/**
 * Menu entries of a day's place: a stop at the day's lodging right after it (one per lodging on a day
 * of moving on). None in a list.
 */
export function stopAfterMenu(trip: TripDetail, item: Item, actions: TripActions): MenuItem[] {
  const section = trip.sections.find((s) => s.id === item.sectionId);
  const lodgings = section ? sectionStopLodgings(trip, section) : [];
  return lodgings.map((lodging) => ({
    label: lodgings.length === 1 ? 'Danach Halt in der Unterkunft' : `Danach Halt in ${lodgingName(lodging)}`,
    icon: <BedDouble className="h-4 w-4" />,
    onSelect: () => void actions.addLodgingStop(item.sectionId, lodging.id, item.id),
  }));
}

/**
 * The button beside a day's search field that adds a stop at its lodging at the end of the day (it can
 * be dragged between the places from there). On a day of moving on it asks which lodging; without a
 * lodging with a place it is not there.
 */
export function AddStopButton({ trip, section, actions }: { trip: TripDetail; section: Section; actions: TripActions }) {
  const lodgings = sectionStopLodgings(trip, section);
  const [only] = lodgings;
  if (!only) return null;
  const label = 'Zwischenstopp in der Unterkunft';
  const className = 'h-10 w-10 bg-gray-50';
  if (lodgings.length === 1) {
    return (
      <IconButton
        label={`${label} (${lodgingName(only)})`}
        onClick={() => void actions.addLodgingStop(section.id, only.id)}
        className={className}
      >
        <BedDouble className="h-4 w-4" />
      </IconButton>
    );
  }
  return (
    <Menu
      items={lodgings.map((lodging) => ({
        label: lodgingName(lodging),
        icon: <BedDouble className="h-4 w-4" />,
        onSelect: () => void actions.addLodgingStop(section.id, lodging.id),
      }))}
      trigger={({ toggle, triggerProps }) => (
        <IconButton label={label} onClick={toggle} {...triggerProps} className={className}>
          <BedDouble className="h-4 w-4" />
        </IconButton>
      )}
    />
  );
}
