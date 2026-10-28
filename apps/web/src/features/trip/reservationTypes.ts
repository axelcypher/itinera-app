import { BedDouble, Car, Paperclip, Plane, Ticket, TrainFront, Utensils, type LucideIcon } from 'lucide-react';
import {
  RESERVATION_DETAIL_FIELDS,
  RESERVATION_TYPE_LABELS,
  type ExpenseCategory,
  type ReservationDetailField,
  type ReservationType,
} from '@itinera/shared';

export interface ReservationTypeInfo {
  label: string;
  icon: LucideIcon;
  titleLabel: string;
  startLabel: string;
  endLabel: string;
  /** Whether a Google place can be attached (hotel, restaurant, pick-up station, …). */
  hasPlace: boolean;
  placeLabel: string;
  /** The extra fields, shared with the print view and the exports so their labels match. */
  details: ReservationDetailField[];
  expenseCategory: ExpenseCategory;
}

export const RESERVATION_INFO: Record<ReservationType, ReservationTypeInfo> = {
  flight: {
    label: RESERVATION_TYPE_LABELS.flight,
    icon: Plane,
    titleLabel: 'Fluggesellschaft',
    startLabel: 'Abflug',
    endLabel: 'Ankunft',
    hasPlace: false,
    placeLabel: '',
    details: RESERVATION_DETAIL_FIELDS.flight,
    expenseCategory: 'flights',
  },
  lodging: {
    label: RESERVATION_TYPE_LABELS.lodging,
    icon: BedDouble,
    titleLabel: 'Name',
    startLabel: 'Check-in',
    endLabel: 'Check-out',
    hasPlace: true,
    placeLabel: 'Hotel / Adresse',
    details: RESERVATION_DETAIL_FIELDS.lodging,
    expenseCategory: 'lodging',
  },
  rental_car: {
    label: RESERVATION_TYPE_LABELS.rental_car,
    icon: Car,
    titleLabel: 'Vermieter',
    startLabel: 'Abholung',
    endLabel: 'Rückgabe',
    hasPlace: true,
    placeLabel: 'Abholort',
    details: RESERVATION_DETAIL_FIELDS.rental_car,
    expenseCategory: 'transport',
  },
  restaurant: {
    label: RESERVATION_TYPE_LABELS.restaurant,
    icon: Utensils,
    titleLabel: 'Name',
    startLabel: 'Uhrzeit',
    endLabel: 'Ende',
    hasPlace: true,
    placeLabel: 'Restaurant',
    details: RESERVATION_DETAIL_FIELDS.restaurant,
    expenseCategory: 'food',
  },
  transport: {
    label: RESERVATION_TYPE_LABELS.transport,
    icon: TrainFront,
    titleLabel: 'Anbieter',
    startLabel: 'Abfahrt',
    endLabel: 'Ankunft',
    hasPlace: false,
    placeLabel: '',
    details: RESERVATION_DETAIL_FIELDS.transport,
    expenseCategory: 'transport',
  },
  activity: {
    label: RESERVATION_TYPE_LABELS.activity,
    icon: Ticket,
    titleLabel: 'Was',
    startLabel: 'Beginn',
    endLabel: 'Ende',
    hasPlace: true,
    placeLabel: 'Ort',
    details: RESERVATION_DETAIL_FIELDS.activity,
    expenseCategory: 'activities',
  },
  other: {
    label: RESERVATION_TYPE_LABELS.other,
    icon: Paperclip,
    titleLabel: 'Titel',
    startLabel: 'Beginn',
    endLabel: 'Ende',
    hasPlace: true,
    placeLabel: 'Ort',
    details: RESERVATION_DETAIL_FIELDS.other,
    expenseCategory: 'other',
  },
};

export const RESERVATION_BUTTONS: ReservationType[] = [
  'flight',
  'lodging',
  'rental_car',
  'restaurant',
  'transport',
  'activity',
  'other',
];
