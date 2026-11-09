import {
  dayColors,
  isStation,
  markedName,
  PLACE_KIND_LABELS,
  PLACE_KINDS,
  RESERVATION_TYPE_LABELS,
  stayLabel,
  type PlaceKind,
  type PlaceSnapshot,
  type Section,
  type TripDetail,
} from '@itinera/shared';

// KML 2.2 export for Google Earth and Google My Maps: one folder per day and list, the places as
// numbered points with their notes and times, each day's order as a line, and the booked places.
// Like on the planner's map, transit stations are smaller pins and highlights golden stars.
// Google Earth keeps the folders; My Maps imports the file as one layer and keeps names, colours
// and lines. Booking notes and the trip's notes stay out: a map is often shared, and they tend to
// hold codes and names.

const LIST_COLOR = '#475569';
/** #rrggbb as KML's aabbggrr. */
const kmlColor = (hex: string) => `ff${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`;
/** A white pin that both Google Earth and My Maps tint with the style colour. */
const PIN_ICON = 'https://www.gstatic.com/mapspro/images/stock/503-wht-blank_maps.png';
/** Google Earth's own star, left untinted: a highlight shows as a golden star, its name starred too. */
const STAR_ICON = 'https://maps.google.com/mapfiles/kml/shapes/star.png';
const UNTINTED = 'ffffffff';
const iconStyle = (color: string, icon = PIN_ICON, scale = 1) =>
  `<IconStyle><color>${color}</color>${scale === 1 ? '' : `<scale>${scale}</scale>`}<Icon><href>${icon}</href></Icon></IconStyle>`;
/** A place's icon by its kind: a small pin for transit, the section's pin, a big golden star. */
const KIND_ICONS: Record<PlaceKind, (color: string) => string> = {
  transit: (color) => iconStyle(color, PIN_ICON, 0.7),
  normal: (color) => iconStyle(color),
  highlight: () => iconStyle(UNTINTED, STAR_ICON, 1.4),
};
/** The style of a place of the given kind: the section's own one for an ordinary place. */
const kindStyle = (style: string, kind: PlaceKind) => (kind === 'normal' ? style : `${style}-${kind}`);
/** A section's styles, one per place kind; the line of a day takes the ordinary one. */
const placeStyles = (style: string, color: string, line = '') =>
  PLACE_KINDS.map((kind) => `<Style id="${kindStyle(style, kind)}">${KIND_ICONS[kind](color)}${line}</Style>`);

export function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// XML 1.0 forbids most control characters even when escaped.
// eslint-disable-next-line no-control-regex
const clean = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const text = (value: string) => escapeXml(clean(value));
/** Escaped text for an HTML description, its line breaks kept. */
const html = (value: string) => text(value.replace(/\r\n?/g, '\n')).replace(/\n/g, '<br/>');
const coords = (p: PlaceSnapshot) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)},0`;

const dateFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });
/** "2026-05-01T15:00" → "Fr., 1. Mai, 15:00" (the local time as planned). */
const localDateTime = (value: string) =>
  `${shortDate.format(new Date(`${value.slice(0, 10)}T00:00:00Z`))}, ${value.slice(11, 16)}`;
function sectionName(section: Section, dayNumber: number | null): string {
  if (section.type !== 'day' || !section.date) return section.title || 'Liste';
  const day = dateFormat.format(new Date(`${section.date}T00:00:00Z`));
  return [`Tag ${dayNumber} – ${day}`, section.subtitle].filter(Boolean).join(' · ');
}

function placemark(name: string, place: PlaceSnapshot, style: string, description: string[]): string {
  const desc = description.filter(Boolean).map(html).join('<br/>');
  return [
    '<Placemark>',
    `<name>${text(name)}</name>`,
    desc ? `<description><![CDATA[${desc.replace(/]]>/g, ']]&gt;')}]]></description>` : '',
    `<styleUrl>#${style}</styleUrl>`,
    `<Point><coordinates>${coords(place)}</coordinates></Point>`,
    '</Placemark>',
  ].join('');
}

export function tripToKml(trip: TripDetail): string {
  const days = trip.sections.filter((s) => s.type === 'day');
  // The planner's day colours (own colours and stage schemes included): one style per day.
  const colors = dayColors(trip.sections);
  const styles = [
    ...days.flatMap((day, i) => {
      const color = kmlColor(colors.get(day.id)!);
      return placeStyles(`day-${i}`, color, `<LineStyle><color>${color}</color><width>4</width></LineStyle>`);
    }),
    ...placeStyles('list', kmlColor(LIST_COLOR)),
    `<Style id="lodging">${iconStyle('ff282320')}</Style>`,
  ];

  const folders = trip.sections.map((section) => {
    const dayIndex = section.type === 'day' ? days.indexOf(section) : -1;
    const style = dayIndex >= 0 ? `day-${dayIndex}` : 'list';
    const places = section.items.filter((i) => i.place);
    if (places.length === 0) return '';
    // A stop at the lodging has the lodging's placemark; the day's path still runs through it.
    const marks = places.filter(isStation).map((item, n) => {
      const kind = item.placeKind;
      const title = markedName(item.place!.name, kind);
      const name = dayIndex >= 0 ? `${n + 1}. ${title}` : title;
      return placemark(name, item.place!, kindStyle(style, kind), [
        kind === 'normal' ? '' : PLACE_KIND_LABELS[kind],
        stayLabel(item) ?? '',
        item.place!.category ?? '',
        item.place!.address ?? '',
        item.notes,
      ]);
    });
    // A day's order as a line: My Maps shows it as the day's path.
    const line =
      dayIndex >= 0 && places.length > 1
        ? `<Placemark><name>${text(`Weg ${sectionName(section, dayIndex + 1)}`)}</name><styleUrl>#${style}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${places
            .map((i) => coords(i.place!))
            .join(' ')}</coordinates></LineString></Placemark>`
        : '';
    return `<Folder><name>${text(sectionName(section, dayIndex >= 0 ? dayIndex + 1 : null))}</name>${marks.join('')}${line}</Folder>`;
  });

  const reserved = trip.reservations.filter((r) => r.place);
  const reservationFolder =
    reserved.length > 0
      ? `<Folder><name>Reservierungen</name>${reserved
          .map((r) =>
            placemark(
              `${RESERVATION_TYPE_LABELS[r.type]}: ${r.title || r.place!.name}`,
              r.place!,
              r.type === 'lodging' ? 'lodging' : 'list',
              [r.startAt ? localDateTime(r.startAt) : '', r.endAt ? `bis ${localDateTime(r.endAt)}` : '', r.place!.address ?? ''],
            ),
          )
          .join('')}</Folder>`
      : '';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '<Document>',
    `<name>${text(trip.title)}</name>`,
    ...styles,
    ...folders,
    reservationFolder,
    '</Document>',
    '</kml>',
    '',
  ].join('\n');
}
