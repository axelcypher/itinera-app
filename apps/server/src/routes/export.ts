import type { FastifyInstance, FastifyReply } from 'fastify';
import type { CalendarFeedResult, TripDetail, TripMutationResult } from '@itinera/shared';
import { requireTrip, type AppContext } from '../context';
import { HttpError } from '../http/errors';
import { tripToIcs } from '../export/ics';
import { tripToKml } from '../export/kml';

/** A file name from the trip title: "Reise nach Lissabon" → "reise-nach-lissabon". */
export function fileSlug(title: string): string {
  const slug = title
    .toLocaleLowerCase('de')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'reise';
}

/** Format version of the JSON data export, raised when its shape changes incompatibly. */
export const EXPORT_VERSION = 1;

/** Calendar apps refresh a subscription every few minutes to hours; this only stops a hammering client. */
const FEED_RATE_LIMIT = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };
const FEED_FILE = /^([A-Za-z0-9_-]{43})\.ics$/;

/**
 * Both forms of the download name (RFC 6266): the slug for old clients ("sued-tour.ics"), the title
 * as it is for the rest ("Süd-Tour.ics"), minus characters file systems do not allow.
 */
// eslint-disable-next-line no-control-regex
const NOT_IN_FILE_NAMES = /[\u0000-\u001f\u007f"*?<>|]/g;
/** Path separators become dashes: "Lissabon/Porto" → "Lissabon-Porto". */
const SEPARATORS = /\s*[\\/:]\s*/g;

export function attachment(title: string, extension: string): string {
  const readable = title.replace(SEPARATORS, '-').replace(NOT_IN_FILE_NAMES, '').trim().slice(0, 100) || fileSlug(title);
  const encoded = encodeURIComponent(`${readable}.${extension}`).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fileSlug(title)}.${extension}"; filename*=UTF-8''${encoded}`;
}

export async function exportRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const send = (reply: FastifyReply, trip: TripDetail, extension: string, type: string, body: string) =>
    reply
      .header('Content-Type', `${type}; charset=utf-8`)
      .header('Content-Disposition', attachment(trip.title, extension))
      // Personal data: no shared caches, and always the current plan.
      .header('Cache-Control', 'private, no-store')
      .send(body);

  app.get('/api/trips/:tripId/export/ics', async (request, reply) => {
    const trip = ctx.trips.getTripDetail(requireTrip(ctx, request).id);
    return send(reply, trip, 'ics', 'text/calendar', tripToIcs(trip));
  });

  app.get('/api/trips/:tripId/export/kml', async (request, reply) => {
    const trip = ctx.trips.getTripDetail(requireTrip(ctx, request).id);
    return send(reply, trip, 'kml', 'application/vnd.google-earth.kml+xml', tripToKml(trip));
  });

  app.get('/api/trips/:tripId/export/json', async (request, reply) => {
    const trip = ctx.trips.getTripDetail(requireTrip(ctx, request).id);
    const data = { format: 'itinera-trip', version: EXPORT_VERSION, exportedAt: new Date().toISOString(), trip };
    return send(reply, trip, 'json', 'application/json', `${JSON.stringify(data, null, 2)}\n`);
  });

  // Calendar subscription: calendar apps fetch without cookies, so the feed URL carries a secret.
  // Creating a new one replaces (and so revokes) the old link.
  app.post('/api/trips/:tripId/calendar-feed', async (request, reply): Promise<CalendarFeedResult> => {
    const { id } = requireTrip(ctx, request);
    const token = ctx.trips.createCalendarToken(id);
    reply.status(201);
    return { trip: ctx.trips.getTripDetail(id), path: `/api/calendar/${token}.ics` };
  });

  app.delete('/api/trips/:tripId/calendar-feed', async (request): Promise<TripMutationResult> => {
    const { id } = requireTrip(ctx, request);
    ctx.trips.revokeCalendarToken(id);
    return { trip: ctx.trips.getTripDetail(id) };
  });

  app.get('/api/calendar/:file', FEED_RATE_LIMIT, async (request, reply) => {
    const match = FEED_FILE.exec((request.params as { file: string }).file);
    const tripId = match ? ctx.trips.findTripIdByCalendarToken(match[1]!) : undefined;
    if (!tripId) throw new HttpError(404, 'not_found', 'Kalender nicht gefunden');
    const trip = ctx.trips.getTripDetail(tripId);
    return (
      reply
        .header('Content-Type', 'text/calendar; charset=utf-8')
        .header('Content-Disposition', `inline; filename="${fileSlug(trip.title)}.ics"`)
        // Always fresh, never stored by proxies; the secret URL must not leak via Referer either.
        .header('Cache-Control', 'private, no-cache')
        .header('Referrer-Policy', 'no-referrer')
        .header('X-Robots-Tag', 'noindex')
        .send(tripToIcs(trip, { bookingDetails: false }))
    );
  });
}
