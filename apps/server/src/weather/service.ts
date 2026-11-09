import type { FastifyBaseLogger } from 'fastify';
import {
  addDays,
  haversineMeters,
  pastDays,
  tripToday,
  WEATHER_SPOT_METERS,
  weatherSpot,
  zonedDate,
  type DayWeather,
  type LatLng,
  type TripDetail,
  type TripWeather,
  type WeatherSource,
} from '@itinera/shared';
import type { Db } from '../db/database';
import type { TripStore } from '../trips/store';
import { WeatherError, type WeatherProvider } from './provider';

/** How many days the record (ERA5) lags behind: younger days come from the forecast service, provisionally. */
const ARCHIVE_DELAY_DAYS = 6;
/** Requests to the weather service for one look at a trip's weather, and for one housekeeping run. */
const REQUESTS_PER_LOOK = 8;
const REQUESTS_PER_RUN = 40;

interface WeatherRow {
  date: string;
  lat: number;
  lng: number;
  code: number;
  temp_max: number;
  temp_min: number;
  precipitation: number;
  sunshine_hours: number;
  wind_max: number;
  source: WeatherSource;
}

const toWeather = (row: WeatherRow): DayWeather => ({
  date: row.date,
  lat: row.lat,
  lng: row.lng,
  code: row.code,
  tempMax: row.temp_max,
  tempMin: row.temp_min,
  precipitation: row.precipitation,
  sunshineHours: row.sunshine_hours,
  windMax: row.wind_max,
  source: row.source,
});

/** A past day whose weather is to be fetched: at its spot, from the record or (the last days) the forecast. */
interface Wanted {
  date: string;
  spot: LatLng;
  source: WeatherSource;
}

/**
 * The weather of trips' past days, fetched once and kept in the database (and so in its backups): a
 * day once kept needs the weather service no more, unless its spot moves (places changed) or its
 * values were the provisional ones of the last days and the record now has the measured ones.
 */
export class WeatherService {
  /** Why fetching a trip's weather failed last, by trip; cleared by the next success. */
  private readonly errors = new Map<string, string>();

  constructor(
    private readonly db: Db,
    private readonly trips: TripStore,
    /** Null: no weather service (switched off); what is kept still shows. */
    private readonly provider: WeatherProvider | null,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** The weather kept for the trip's days (rows of dates the trip no longer has are left out). */
  stored(trip: Pick<TripDetail, 'id' | 'startDate' | 'endDate'>): DayWeather[] {
    const rows = this.db
      .prepare('SELECT * FROM day_weather WHERE trip_id = ? AND date BETWEEN ? AND ? ORDER BY date')
      .all(trip.id, trip.startDate, trip.endDate) as WeatherRow[];
    return rows.map(toWeather);
  }

  /**
   * The trip's past days that have no weather kept for their spot, or only provisional values the
   * record now has.
   */
  pending(trip: TripDetail, now = new Date()): Wanted[] {
    const recorded = addDays(tripToday(trip, now), -ARCHIVE_DELAY_DAYS);
    const kept = new Map(this.stored(trip).map((day) => [day.date, day]));
    return pastDays(trip, now).flatMap((day) => {
      const spot = weatherSpot(trip, day);
      const source = day.date <= recorded ? 'archive' : 'forecast';
      const have = kept.get(day.date);
      const current =
        have && haversineMeters(have, spot) <= WEATHER_SPOT_METERS && (have.source === 'archive' || source === 'forecast');
      return current ? [] : [{ date: day.date, spot, source }];
    });
  }

  /** What the API answers: the weather kept, after fetching what is pending (within a few requests). */
  async forTrip(trip: TripDetail, now = new Date()): Promise<TripWeather> {
    await this.fill(trip, REQUESTS_PER_LOOK, now);
    const error = this.provider ? (this.errors.get(trip.id) ?? null) : 'Kein Wetterdienst eingerichtet';
    return { days: this.stored(trip), missing: this.pending(trip, now).length, error };
  }

  /**
   * For housekeeping: drops the weather of dates trips no longer have, and fetches what is pending for
   * every trip that has begun, within a budget of requests.
   */
  async fillAll(now = new Date()): Promise<void> {
    this.prune();
    if (!this.provider) return;
    // A rough choice (by UTC); which days are over decides pending, by each trip's time zone.
    const begun = this.db.prepare('SELECT id FROM trips WHERE start_date < ? ORDER BY start_date').all(zonedDate(now, 'UTC')) as {
      id: string;
    }[];
    let budget = REQUESTS_PER_RUN;
    for (const { id } of begun) {
      if (budget <= 0) break;
      budget -= await this.fill(this.trips.getTripDetail(id), budget, now);
    }
  }

  /** Drops the weather of dates a trip no longer has (its dates changed). */
  prune(): number {
    return this.db
      .prepare(
        `DELETE FROM day_weather WHERE EXISTS (
           SELECT 1 FROM trips t WHERE t.id = day_weather.trip_id AND (day_weather.date < t.start_date OR day_weather.date > t.end_date))`,
      )
      .run().changes;
  }

  /**
   * Fetches the trip's pending days, one request per run of days at about the same spot from the same
   * source, at most `budget` requests. Returns how many were made; stops at the first failure.
   */
  private async fill(trip: TripDetail, budget: number, now: Date): Promise<number> {
    if (!this.provider) return 0;
    const groups: Wanted[][] = [];
    for (const wanted of this.pending(trip, now)) {
      const last = groups.at(-1);
      const seed = last?.[0];
      if (last && seed && seed.source === wanted.source && haversineMeters(seed.spot, wanted.spot) <= WEATHER_SPOT_METERS)
        last.push(wanted);
      else groups.push([wanted]);
    }
    let made = 0;
    for (const group of groups.slice(0, budget)) {
      const { spot, source } = group[0]!;
      const dates = new Set(group.map((w) => w.date));
      made += 1;
      try {
        const days = await this.provider.daily(spot, group[0]!.date, group.at(-1)!.date, source);
        this.keep(
          trip.id,
          days.filter((day) => dates.has(day.date)).map((day) => ({ ...day, lat: spot.lat, lng: spot.lng, source })),
        );
        this.errors.delete(trip.id);
      } catch (error) {
        const message = error instanceof WeatherError ? error.message : 'Das Wetter konnte nicht geladen werden';
        this.errors.set(trip.id, message);
        this.log.warn({ err: error, tripId: trip.id }, 'weather fetch failed');
        break;
      }
    }
    return made;
  }

  private keep(tripId: string, days: DayWeather[]): void {
    const upsert = this.db.prepare(
      `INSERT INTO day_weather (trip_id, date, lat, lng, code, temp_max, temp_min, precipitation, sunshine_hours, wind_max, source, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (trip_id, date) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, code = excluded.code,
         temp_max = excluded.temp_max, temp_min = excluded.temp_min, precipitation = excluded.precipitation,
         sunshine_hours = excluded.sunshine_hours, wind_max = excluded.wind_max, source = excluded.source,
         fetched_at = excluded.fetched_at`,
    );
    const fetchedAt = new Date().toISOString();
    this.db.transaction(() => {
      for (const d of days) {
        upsert.run(
          tripId,
          d.date,
          d.lat,
          d.lng,
          d.code,
          d.tempMax,
          d.tempMin,
          d.precipitation,
          d.sunshineHours,
          d.windMax,
          d.source,
          fetchedAt,
        );
      }
    })();
  }
}
