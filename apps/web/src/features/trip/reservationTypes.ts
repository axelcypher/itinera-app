import { BedDouble, Car, Paperclip, Plane, Ticket, TrainFront, Utensils, type LucideIcon } from 'lucide-react';
import type { ExpenseCategory, ReservationType } from '@itinera/shared';

export interface DetailField {
  key: string;
  label: string;
  placeholder?: string;
}

export interface ReservationTypeInfo {
  label: string;
  icon: LucideIcon;
  titleLabel: string;
  startLabel: string;
  endLabel: string;
  /** Whether a Google place can be attached (hotel, restaurant, pick-up station, …). */
  hasPlace: boolean;
  placeLabel: string;
  details: DetailField[];
  expenseCategory: ExpenseCategory;
}

export const RESERVATION_INFO: Record<ReservationType, ReservationTypeInfo> = {
  flight: {
    label: 'Flug',
    icon: Plane,
    titleLabel: 'Fluggesellschaft',
    startLabel: 'Abflug',
    endLabel: 'Ankunft',
    hasPlace: false,
    placeLabel: '',
    details: [
      { key: 'flightNumber', label: 'Flugnummer', placeholder: 'TP 571' },
      { key: 'from', label: 'Von', placeholder: 'FRA' },
      { key: 'to', label: 'Nach', placeholder: 'LIS' },
      { key: 'seat', label: 'Sitzplatz' },
    ],
    expenseCategory: 'flights',
  },
  lodging: {
    label: 'Unterkunft',
    icon: BedDouble,
    titleLabel: 'Name',
    startLabel: 'Check-in',
    endLabel: 'Check-out',
    hasPlace: true,
    placeLabel: 'Hotel / Adresse',
    details: [{ key: 'guests', label: 'Gäste' }],
    expenseCategory: 'lodging',
  },
  rental_car: {
    label: 'Mietwagen',
    icon: Car,
    titleLabel: 'Vermieter',
    startLabel: 'Abholung',
    endLabel: 'Rückgabe',
    hasPlace: true,
    placeLabel: 'Abholort',
    details: [
      { key: 'dropoff', label: 'Rückgabeort' },
      { key: 'car', label: 'Fahrzeug' },
    ],
    expenseCategory: 'transport',
  },
  restaurant: {
    label: 'Restaurant',
    icon: Utensils,
    titleLabel: 'Name',
    startLabel: 'Uhrzeit',
    endLabel: 'Ende',
    hasPlace: true,
    placeLabel: 'Restaurant',
    details: [{ key: 'guests', label: 'Personen' }],
    expenseCategory: 'food',
  },
  transport: {
    label: 'Zug / Bus / Fähre',
    icon: TrainFront,
    titleLabel: 'Anbieter',
    startLabel: 'Abfahrt',
    endLabel: 'Ankunft',
    hasPlace: false,
    placeLabel: '',
    details: [
      { key: 'from', label: 'Von' },
      { key: 'to', label: 'Nach' },
      { key: 'seat', label: 'Platz / Wagen' },
    ],
    expenseCategory: 'transport',
  },
  activity: {
    label: 'Aktivität / Tickets',
    icon: Ticket,
    titleLabel: 'Was',
    startLabel: 'Beginn',
    endLabel: 'Ende',
    hasPlace: true,
    placeLabel: 'Ort',
    details: [],
    expenseCategory: 'activities',
  },
  other: {
    label: 'Sonstiges',
    icon: Paperclip,
    titleLabel: 'Titel',
    startLabel: 'Beginn',
    endLabel: 'Ende',
    hasPlace: true,
    placeLabel: 'Ort',
    details: [],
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
