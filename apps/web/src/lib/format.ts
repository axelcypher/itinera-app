import { format } from 'date-fns';
import { de } from 'date-fns/locale';

/** ISO date (YYYY-MM-DD) as a local Date at midnight, so formatting never shifts the day. */
export function parseIsoDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** Local date-time (YYYY-MM-DDTHH:mm) as a local Date. */
export function parseLocalDateTime(value: string): Date {
  const [date, time = '00:00'] = value.split('T') as [string, string?];
  const [h, min] = time.split(':').map(Number) as [number, number];
  const day = parseIsoDate(date);
  day.setHours(h, min);
  return day;
}

const f = (date: Date, pattern: string) => format(date, pattern, { locale: de });

export function formatDateRange(start: string, end: string): string {
  const a = parseIsoDate(start);
  const b = parseIsoDate(end);
  if (start === end) return f(a, 'd. MMMM yyyy');
  if (a.getFullYear() !== b.getFullYear()) return `${f(a, 'd. MMM yyyy')} – ${f(b, 'd. MMM yyyy')}`;
  if (a.getMonth() !== b.getMonth()) return `${f(a, 'd. MMM')} – ${f(b, 'd. MMM yyyy')}`;
  return `${f(a, 'd.')}–${f(b, 'd. MMMM yyyy')}`;
}

/** Days within a trip, without the year: "28. Juni – 8. Juli", "8.–12. Juli", "8. Juli". */
export function formatDayRange(start: string, end: string): string {
  const a = parseIsoDate(start);
  const b = parseIsoDate(end);
  if (start === end) return f(a, 'd. MMMM');
  if (a.getMonth() !== b.getMonth() || a.getFullYear() !== b.getFullYear()) return `${f(a, 'd. MMMM')} – ${f(b, 'd. MMMM')}`;
  return `${f(a, 'd.')}–${f(b, 'd. MMMM')}`;
}

export const formatDayHeader = (date: string) => f(parseIsoDate(date), 'EEEE, d. MMMM');
export const formatDayShort = (date: string) => f(parseIsoDate(date), 'EEE d.M.');
export const formatDateShort = (date: string) => f(parseIsoDate(date), 'EEE, d. MMM');
/** A moment (ISO instant, e.g. createdAt) in the browser's time zone. */
export const formatTimestamp = (iso: string) => f(new Date(iso), "d. MMM yyyy, HH:mm 'Uhr'");
export const formatDateTime = (value: string) => f(parseLocalDateTime(value), "EEE, d. MMM, HH:mm 'Uhr'");
export const formatTime = (value: string) => f(parseLocalDateTime(value), 'HH:mm');

export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} Std.` : `${hours} Std. ${rest} Min.`;
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toLocaleString('de-DE', { maximumFractionDigits: meters < 10_000 ? 1 : 0 })} km`;
}

export function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency, maximumFractionDigits: amount % 1 === 0 ? 0 : 2 }).format(
    amount,
  );
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}

export function formatRating(rating: number): string {
  return rating.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatCount(count: number): string {
  if (count >= 1000) return `${(count / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Tsd.`;
  return String(count);
}

/** "21°": a temperature in whole degrees Celsius. */
export const formatTemp = (celsius: number) => `${Math.round(celsius)}°`;
/** "6,5 mm": precipitation, to a tenth. */
export const formatMm = (mm: number) => `${mm.toLocaleString('de-DE', { maximumFractionDigits: 1 })} mm`;
/** "3,5 Std.": hours (of sunshine), to a tenth. */
export const formatHours = (hours: number) => `${hours.toLocaleString('de-DE', { maximumFractionDigits: 1 })} Std.`;
