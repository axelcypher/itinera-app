import { createHash } from 'node:crypto';
import type {
  Attachment,
  CostSplit,
  CoverKind,
  Expense,
  ExpenseCategory,
  Item,
  ItemPhoto,
  ItemType,
  LodgingLegChoice,
  PlaceKind,
  PlacePhoto,
  PlaceSnapshot,
  Reservation,
  ReservationType,
  Section,
  SectionType,
  StageScheme,
  TravelMode,
  Trip,
  TripCover,
} from '@itinera/shared';

// Row shapes as SQLite returns them, and their mapping to API objects.

export interface TripRow {
  id: string;
  owner_id: string;
  title: string;
  destination_name: string;
  destination_place_id: string | null;
  destination_lat: number;
  destination_lng: number;
  start_date: string;
  end_date: string;
  time_zone: string | null;
  calendar_token_hash: string | null;
  photo_album_id: string | null;
  share_token_hash: string | null;
  share_notes: number;
  notes: string;
  cover_photo_name: string | null;
  cover_kind: CoverKind;
  cover_ref: string | null;
  cover_type: string | null;
  cover_credit: string | null;
  cover_position: number;
  budget: number | null;
  currency: string;
  created_at: string;
  updated_at: string;
}

export interface SectionRow {
  id: string;
  trip_id: string;
  type: SectionType;
  title: string;
  subtitle: string;
  date: string | null;
  stage_title: string | null;
  color: string | null;
  stage_scheme: StageScheme | null;
  position: number;
  travel_mode: TravelMode;
  start_leg_mode: TravelMode | null;
  start_leg_from: string | null;
  start_leg_to: string | null;
  start_leg_minutes: number | null;
  start_leg_minutes_from: string | null;
  start_leg_minutes_to: string | null;
  start_leg_minutes_mode: TravelMode | null;
  end_leg_mode: TravelMode | null;
  end_leg_from: string | null;
  end_leg_to: string | null;
  end_leg_minutes: number | null;
  end_leg_minutes_from: string | null;
  end_leg_minutes_to: string | null;
  end_leg_minutes_mode: TravelMode | null;
}

export interface ItemRow {
  id: string;
  trip_id: string;
  section_id: string;
  type: ItemType;
  position: number;
  text: string;
  notes: string;
  start_time: string | null;
  end_time: string | null;
  checked: number;
  place_json: string | null;
  leg_mode: TravelMode | null;
  leg_to: string | null;
  leg_minutes: number | null;
  leg_minutes_to: string | null;
  leg_minutes_mode: TravelMode | null;
  hidden_on_map: number;
  place_kind: PlaceKind;
  rating: number | null;
  restaurant: number;
  food_taste: number | null;
  food_service: number | null;
  food_ambience: number | null;
  food_value: number | null;
  lodging_id: string | null;
  created_at: string;
}

export interface ReservationRow {
  id: string;
  trip_id: string;
  type: ReservationType;
  title: string;
  confirmation_code: string;
  start_at: string | null;
  end_at: string | null;
  place_json: string | null;
  details_json: string;
  cost: number | null;
  cost_split_people: number | null;
  cost_split_share: number | null;
  notes: string;
  created_at: string;
}

export interface ExpenseRow {
  id: string;
  trip_id: string;
  title: string;
  amount: number;
  category: ExpenseCategory;
  date: string | null;
  item_id: string | null;
  split_people: number | null;
  split_share: number | null;
  notes: string;
  created_at: string;
}

export interface AttachmentRow {
  id: string;
  trip_id: string;
  reservation_id: string | null;
  filename: string;
  mime_type: string;
  size: number;
  storage_key: string;
  created_at: string;
}

export interface ItemPhotoRow {
  id: string;
  trip_id: string;
  item_id: string;
  asset_id: string;
  taken_at: string | null;
  hidden: number;
  created_at: string;
}

/** Changes with the picture without naming its asset or file. */
const coverVersion = (ref: string) => createHash('sha256').update(ref).digest('hex').slice(0, 16);

export function toCover(row: TripRow): TripCover | null {
  const position = row.cover_position;
  if (row.cover_kind === 'immich' && row.cover_ref) {
    return { kind: 'immich', assetId: row.cover_ref, version: coverVersion(row.cover_ref), position };
  }
  if (row.cover_kind === 'upload' && row.cover_ref) return { kind: 'upload', version: coverVersion(row.cover_ref), position };
  if (!row.cover_photo_name) return null;
  const credit = row.cover_credit ? (JSON.parse(row.cover_credit) as PlacePhoto['attributions']) : [];
  return { kind: 'google', photoName: row.cover_photo_name, credit, position };
}

const parsePlace = (json: string | null): PlaceSnapshot | null => (json ? (JSON.parse(json) as PlaceSnapshot) : null);

export const toTrip = (row: TripRow): Trip => ({
  id: row.id,
  title: row.title,
  destination: {
    name: row.destination_name,
    placeId: row.destination_place_id,
    lat: row.destination_lat,
    lng: row.destination_lng,
  },
  startDate: row.start_date,
  endDate: row.end_date,
  timeZone: row.time_zone,
  notes: row.notes,
  cover: toCover(row),
  budget: row.budget,
  currency: row.currency,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const toItem = (row: ItemRow): Item => ({
  id: row.id,
  sectionId: row.section_id,
  type: row.type,
  position: row.position,
  text: row.text,
  notes: row.notes,
  startTime: row.start_time,
  endTime: row.end_time,
  checked: row.checked === 1,
  place: parsePlace(row.place_json),
  legMode: row.leg_mode,
  legTo: row.leg_to,
  legMinutes: row.leg_minutes,
  legMinutesTo: row.leg_minutes_to,
  legMinutesMode: row.leg_minutes_mode,
  hiddenOnMap: row.hidden_on_map === 1,
  placeKind: row.place_kind,
  rating: row.rating,
  restaurant: row.restaurant === 1,
  foodRating: { taste: row.food_taste, service: row.food_service, ambience: row.food_ambience, value: row.food_value },
  lodgingId: row.lodging_id,
  createdAt: row.created_at,
});

/** The columns of one lodging leg of a section: `start_leg` or `end_leg`. */
const toLegChoice = (row: SectionRow, leg: 'start_leg' | 'end_leg'): LodgingLegChoice => ({
  legMode: row[`${leg}_mode`],
  legFrom: row[`${leg}_from`],
  legTo: row[`${leg}_to`],
  legMinutes: row[`${leg}_minutes`],
  legMinutesFrom: row[`${leg}_minutes_from`],
  legMinutesTo: row[`${leg}_minutes_to`],
  legMinutesMode: row[`${leg}_minutes_mode`],
});

export const toSection = (row: SectionRow, items: Item[]): Section => ({
  id: row.id,
  type: row.type,
  title: row.title,
  subtitle: row.subtitle,
  date: row.date,
  stageTitle: row.stage_title,
  color: row.color,
  stageScheme: row.stage_scheme,
  position: row.position,
  travelMode: row.travel_mode,
  items,
  startLeg: toLegChoice(row, 'start_leg'),
  endLeg: toLegChoice(row, 'end_leg'),
});

const toSplit = (people: number | null, share: number | null): CostSplit | null =>
  people !== null ? { people } : share !== null ? { share } : null;

export const toReservation = (row: ReservationRow): Reservation => ({
  id: row.id,
  type: row.type,
  title: row.title,
  confirmationCode: row.confirmation_code,
  startAt: row.start_at,
  endAt: row.end_at,
  place: parsePlace(row.place_json),
  details: JSON.parse(row.details_json) as Record<string, string>,
  cost: row.cost,
  costSplit: toSplit(row.cost_split_people, row.cost_split_share),
  notes: row.notes,
  createdAt: row.created_at,
});

export const toExpense = (row: ExpenseRow): Expense => ({
  id: row.id,
  title: row.title,
  amount: row.amount,
  category: row.category,
  date: row.date,
  itemId: row.item_id,
  split: toSplit(row.split_people, row.split_share),
  notes: row.notes,
  createdAt: row.created_at,
});

export const toAttachment = (row: AttachmentRow): Attachment => ({
  id: row.id,
  reservationId: row.reservation_id,
  filename: row.filename,
  mimeType: row.mime_type,
  size: row.size,
  createdAt: row.created_at,
});

export const toItemPhoto = (row: ItemPhotoRow): ItemPhoto => ({
  id: row.id,
  itemId: row.item_id,
  assetId: row.asset_id,
  takenAt: row.taken_at,
  hidden: row.hidden === 1,
});
