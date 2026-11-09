import type { FastifyInstance } from 'fastify';
import type { TripWeather } from '@itinera/shared';
import { requireTrip, type AppContext } from '../context';

/** Each look may ask the weather service a few times; a burst of them must not run up its daily limit. */
const WEATHER_RATE_LIMIT = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

export async function weatherRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // The weather of the trip's past days: what is kept, after fetching the days still missing.
  app.get('/api/trips/:tripId/weather', WEATHER_RATE_LIMIT, async (request): Promise<TripWeather> => {
    const trip = ctx.trips.getTripDetail(requireTrip(ctx, request).id);
    return ctx.weather.forTrip(trip);
  });
}
