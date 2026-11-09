import type { FastifyInstance, FastifyRequest } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ShapeOutput, ZodRawShapeCompat } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  MAX_LEG_LINES,
  TRANSIT_ATTRIBUTION,
  currencySchema,
  effectiveLegMode,
  effectiveLodgingLegMode,
  costSplitSchema,
  EXPENSE_CATEGORIES,
  fitsSection,
  hasPlace,
  haversineMeters,
  isoDateSchema,
  isTransit,
  legMinutesSchema,
  localDateTimeSchema,
  foodRatingPatchSchema,
  placeIdSchema,
  placeKindSchema,
  starsSchema,
  RECOMMENDATION_CATEGORIES,
  RESERVATION_TYPES,
  shownPlace,
  timeOfDaySchema,
  TRAVEL_MODES,
  updateSectionSchema,
  type ApiErrorBody,
  type Expense,
  type LatLng,
  type TransitLine,
  type LegRoute,
  type LegStopRef,
  type LodgingLegChoice,
  type LodgingLegEnds,
  type LodgingLegPatch,
  type LodgingSegment,
  type PlaceDetails,
  type PlaceSnapshot,
  type Reservation,
  type SavedPlace,
  type Section,
  type SectionRoute,
  type TripDetail,
  type TripMutationResult,
  type TravelMode,
  type TripSummary,
  type UpdateItemInput,
  type UpdateSectionInput,
} from '@itinera/shared';
import { linesNear, transitLines } from '../transit';
import type { AppContext } from '../context';
import { HttpError } from '../http/errors';
import {
  compactExpense,
  compactItem,
  compactPlace,
  compactPlaceDetails,
  compactReservation,
  compactSavedPlace,
  compactSection,
  compactTrip,
  compactTripMeta,
  compactTripSummary,
  dayLodgingLegs,
  expenseSummary,
  lodgingRef,
  sectionOutline,
  sectionsOverview,
} from './compact';

/** Like the planner's "Merkliste in der Nähe". */
const NEARBY_METERS = 50_000;
const MAX_SEARCH_RESULTS = 10;
const MAX_SAVED_RESULTS = 200;

const INSTRUCTIONS = `Itinera is the user's personal trip planner (like Wanderlog). Everything you see and change here is the user's own data, and the web app shows changes immediately.

Model:
- A trip has a destination, a date range (up to 90 days), an IANA time zone, notes, a budget and a currency.
- A trip is divided into sections, in this order: 'list' sections (collections of places and notes, e.g. "Orte zum Besuchen") and 'checklist' sections (to-dos), then exactly one 'day' section per date of the trip. Day sections come from the date range: they cannot be created or deleted, only renamed, given a subtitle or a travel mode.
- Sections hold items in order: 'place' (a Google place with name, address, coordinates and placeId), 'note' (free text) and 'todo' (checklist entries only). Places and notes go into lists and days; todos only into checklists.
- Times (startTime/endTime HH:MM) are local times in the trip's time zone. Reservation times (YYYY-MM-DDTHH:MM) are local at the reservation's place.
- Between consecutive places of a section (notes in between are skipped) there is a travel leg. Its mode is the section's travelMode unless the place has its own legModeToNext.
- Google's Routes API has no public transit for some regions (Japan, for one): such legs show the car route instead (fallbackMode) or a straight-line estimate. In greater Tokyo, in Kansai (Kyoto, Osaka, Kobe, Nara) and between Shinkansen stations, legs by TRANSIT are planned on the rail network from OpenStreetMap instead (get_day_route: transit), with an estimated time. A real travel time (e.g. what the user reads in Google Maps) can be set per leg with update_item's legMinutes; it replaces the leg's duration while the same next place follows and the leg keeps its mode.
- A day starts at the lodging of the night before and ends at the lodging of the night after (lodging reservations, by their check-in and check-out dates; get_trip names them per day as startLodging and endLodging). A lodging with a place adds a leg to the day's first place and one from its last place (on a day without places that moves on: one from the old lodging to the new); none leads to a place that is the lodging itself. Their mode and real travel time are set with update_section (startLegMode/startLegMinutes, endLegMode/endLegMinutes), bound to the leg like update_item's.
- A day can also stop at a lodging between its places (add_lodging_stop, e.g. a rest at the hotel): such an item has stopAtLodging (the reservation id) and the lodging's place, legs run through it like through a place, and optimize_day keeps it where it is.
- Days can be grouped into stages ("Etappen", e.g. Tokio, Kyoto): a stage starts at the day whose stageTitle is set (update_section) and runs until the next such day or the trip's end; get_trip lists them under stages.
- Deleting an item hides it; restore_item brings it back within 24 hours.
- Place ids are Google place ids: get them from search_places, get_recommendations or list_saved_places, never guess them.
- The saved places list ("Merkliste") holds places to visit one day, independent of any trip.

Work from get_trip: it returns all ids. Tool errors carry the app's message (in German); fix the input instead of retrying the same call. Ask the user before deleting things or making large changes to an existing plan.`;

/**
 * The API routes (method and route pattern) a Bearer token reaches, and nothing else of /api: the ones
 * the tools call, and the places visited (for the owner's website). Share links, calendar feeds,
 * exports, attachments, photos, deleting trips, the account and the tokens themselves stay with the
 * browser session. A read-only token gets only the GET routes of these.
 */
export const TOKEN_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/visited-places',
  'GET /api/trips',
  'POST /api/trips',
  'GET /api/trips/:tripId',
  'PATCH /api/trips/:tripId',
  'GET /api/trips/:tripId/recommendations',
  'POST /api/trips/:tripId/sections',
  'PATCH /api/trips/:tripId/sections/:sectionId',
  'DELETE /api/trips/:tripId/sections/:sectionId',
  'POST /api/trips/:tripId/sections/:sectionId/optimize',
  'GET /api/trips/:tripId/sections/:sectionId/route',
  'PUT /api/trips/:tripId/leg-lines',
  'POST /api/trips/:tripId/sections/:sectionId/items',
  'PATCH /api/trips/:tripId/items/:itemId',
  'DELETE /api/trips/:tripId/items/:itemId',
  'POST /api/trips/:tripId/items/:itemId/restore',
  'PUT /api/trips/:tripId/items/order',
  'POST /api/trips/:tripId/reservations',
  'PATCH /api/trips/:tripId/reservations/:reservationId',
  'DELETE /api/trips/:tripId/reservations/:reservationId',
  'POST /api/trips/:tripId/expenses',
  'PATCH /api/trips/:tripId/expenses/:expenseId',
  'DELETE /api/trips/:tripId/expenses/:expenseId',
  'GET /api/places/:placeId',
  'GET /api/saved-places',
  'POST /api/saved-places',
  'DELETE /api/saved-places/:savedId',
]);

/** A failed call, answered to the model as a tool error with the app's message. */
class ToolError extends Error {}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Api = <T>(method: Method, url: string, body?: object) => Promise<T>;

/**
 * Calls the REST API in-process with the caller's token, so validation, ownership checks, place
 * lookups, rate limits (counted for the caller's address) and `touch` are the same as for the web app.
 */
function apiFor(app: FastifyInstance, request: FastifyRequest): Api {
  const authorization = request.headers.authorization!;
  return async <T>(method: Method, url: string, body?: object) => {
    const response = await app.inject({ method, url, payload: body, headers: { authorization }, remoteAddress: request.ip });
    if (response.statusCode >= 400) {
      let message = `Fehler ${response.statusCode}`;
      try {
        message = (response.json() as ApiErrorBody).message || message;
      } catch {
        // Not JSON: keep the status.
      }
      throw new ToolError(message);
    }
    return (response.statusCode === 204 ? undefined : response.json()) as T;
  };
}

const enc = encodeURIComponent;
const tripPath = (tripId: string) => `/api/trips/${enc(tripId)}`;

function findSection(trip: TripDetail, sectionId: string): Section {
  const section = trip.sections.find((s) => s.id === sectionId.toLowerCase());
  if (!section) throw new ToolError('Abschnitt nicht gefunden');
  return section;
}

function findItem(trip: TripDetail, itemId: string) {
  for (const section of trip.sections) {
    const item = section.items.find((i) => i.id === itemId.toLowerCase());
    if (item) return { item, section };
  }
  throw new ToolError('Eintrag nicht gefunden');
}

/** Tokyo's subway operators, as the data spells them: their codes win where Tokyo's and Kansai's are alike. */
const TOKYO_SUBWAY = /東京地下鉄|東京メトロ|tokyo metro|東京都交通局|toei/i;

/**
 * A line of the rail network by its id, its code ("G", "JY") or its name, Japanese or English. A code
 * many lines share (Tokyo's "M" and Osaka's) means the one stopping near the leg's ends (`near`), else
 * Tokyo's subway line.
 */
function resolveLine(query: string, near: ReadonlySet<string>): string {
  const lines = transitLines();
  const q = query.trim().toLowerCase();
  const byId = lines.find((line) => line.id === query.trim());
  if (byId) return byId.id;
  const one = (candidates: TransitLine[]) => {
    if (candidates.length <= 1) return candidates;
    const close = candidates.filter((line) => near.has(line.id));
    if (close.length > 0) return close;
    const tokyo = candidates.filter((line) => TOKYO_SUBWAY.test(line.operator ?? ''));
    return tokyo.length === 1 ? tokyo : candidates;
  };
  const byRef = one(lines.filter((line) => line.ref?.toLowerCase() === q));
  const byName = one(lines.filter((line) => [line.name, line.nameEn].some((name) => name?.toLowerCase() === q)));
  const named =
    byRef.length > 0 ? byRef : byName.length > 0 ? byName : one(lines.filter((line) => line.nameEn?.toLowerCase().includes(q)));
  if (named.length === 1) return named[0]!.id;
  if (named.length === 0) throw new ToolError(`Keine Linie „${query}“ im Netz`);
  const which = named.slice(0, 8).map((line) => `${line.id} (${line.nameEn ?? line.name})`);
  throw new ToolError(`„${query}“ ist mehrdeutig: ${which.join(', ')}`);
}

/** Where a leg's end lies: a place of the trip (item id) or a lodging (reservation id). */
function legEnd(trip: TripDetail, id: string): LatLng | null {
  const key = id.toLowerCase();
  const item = trip.sections.flatMap((s) => s.items).find((i) => i.id === key);
  return item?.place ?? trip.reservations.find((r) => r.id === key)?.place ?? null;
}

/** The lines stopping within 2 km of either end of a leg, which a code means first. */
const NEAR_END_METERS = 2000;

function itemView(trip: TripDetail, itemId: string) {
  const { item, section } = findItem(trip, itemId);
  const places = section.items.filter((i) => i.place);
  const next = item.place ? (places[places.indexOf(item) + 1]?.id ?? null) : null;
  const photos = trip.photos.filter((p) => p.itemId === item.id).length;
  return { item: compactItem(item, next, section.travelMode, photos, trip.reservations), section: sectionOutline(section) };
}

const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

// ------------------------------------------------------------------ input fields

const tripId = z.string().describe('Trip id (from list_trips)');
const sectionId = z.string().describe('Section id (from get_trip)');
const itemId = z.string().describe('Item id (from get_trip)');
// The app's own field schemas, so a value the API would refuse never gets past the tool's input check.
const placeId = placeIdSchema.describe('Google place id (from search_places, get_recommendations or list_saved_places)');
const time = timeOfDaySchema.describe('Local time HH:MM (00:00–23:59) in the trip time zone');
const date = isoDateSchema.describe('YYYY-MM-DD');
const localDateTime = localDateTimeSchema
  .nullable()
  .describe('Local date and time YYYY-MM-DDTHH:MM at the reservation place; null clears it');
const position = z.number().int().min(0).optional().describe('0-based index in the section; default: at the end');
const travelMode = z.enum(TRAVEL_MODES);
const placeKind = placeKindSchema.describe(
  'transit: a station only passed through or changed at (no stay, no rating, not counted as visited); normal; highlight: a special place',
);
const restaurant = z
  .boolean()
  .describe('Marks a place as a restaurant (any kind but transit), so its food can be rated by criterion (foodRating)');

const costSplit = costSplitSchema
  .nullable()
  .optional()
  .describe(
    "Shared with others: {people: N} splits evenly among N people (the user included), {share: X} is the user's own part in the trip currency; null: paid alone. Only the own part counts towards the budget",
  );

const reservationFields = {
  title: z.string().max(200).optional(),
  confirmationCode: z.string().max(100).optional(),
  startAt: localDateTime.optional(),
  endAt: localDateTime.optional(),
  placeId: placeId.nullable().optional().describe('Google place id of the hotel, restaurant, airport …; null removes it'),
  details: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Type-specific fields, replacing all existing ones: flight: flightNumber, from, to, seat, startZone, endZone (IANA zones of departure/arrival when they differ from the place); lodging/restaurant: guests; rental_car: dropoff, car; transport: from, to, seat, startZone, endZone',
    ),
  cost: z.number().min(0).nullable().optional().describe('In the trip currency; counts towards the budget'),
  costSplit,
  notes: z.string().max(10_000).optional(),
};

const expenseFields = {
  title: z.string().min(1).max(200),
  amount: z.number().min(0).describe('In the trip currency'),
  category: z.enum(EXPENSE_CATEGORIES),
  date: date.nullable().optional(),
  itemId: z.string().nullable().optional().describe('Place item this expense belongs to'),
  split: costSplit,
  notes: z.string().max(10_000).optional(),
};

const READ: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Reads that ask Google (search, details, routes): billed per call, cached by the server. */
const READ_GOOGLE: ToolAnnotations = { ...READ, openWorldHint: true };
const ADD: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
// Edits overwrite what was there and deletes remove it: "destructive" in MCP's sense (not only additive).
const EDIT: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
const DELETE: ToolAnnotations = EDIT;

const READ_ONLY_NOTE =
  'This access token is read-only: only the reading tools are available. Changes need a token without that restriction, made by the user in the web app.';

/** One MCP server per request (stateless transport), acting as the token's user. */
export function createMcpServer(app: FastifyInstance, ctx: AppContext, request: FastifyRequest): McpServer {
  const readOnly = request.readOnlyToken;
  const server = new McpServer(
    { name: 'itinera', version: '1.0.0' },
    { instructions: (readOnly ? [INSTRUCTIONS, READ_ONLY_NOTE] : [INSTRUCTIONS]).join('\n\n') },
  );
  const api = apiFor(app, request);
  const getTrip = (id: string) => api<TripDetail>('GET', tripPath(id));
  const mutate = async (method: Method, url: string, body?: object) => api<TripMutationResult>(method, url, body);

  const tool = <S extends ZodRawShapeCompat>(
    name: string,
    description: string,
    annotations: ToolAnnotations,
    inputSchema: S,
    run: (args: ShapeOutput<S>) => Promise<unknown>,
  ) => {
    // A read-only token is offered only the reading tools (the request guard refuses what the others would call).
    if (readOnly && !annotations.readOnlyHint) return;
    // The SDK's callback type is conditional on S, which TypeScript cannot resolve for a generic S.
    server.registerTool(name, { description, inputSchema, annotations }, (async (args: ShapeOutput<S>) => {
      try {
        return json(await run(args));
      } catch (error) {
        // Errors of the app (also from services used directly) go to the model; anything else is a bug.
        if (error instanceof ToolError || error instanceof HttpError) {
          return { isError: true, content: [{ type: 'text', text: error.message }] } satisfies CallToolResult;
        }
        request.log.error({ err: error, tool: name }, 'mcp tool failed');
        return { isError: true, content: [{ type: 'text', text: 'Interner Fehler' }] } satisfies CallToolResult;
      }
    }) as never);
  };

  /** Moves a just created or moved item to `index` of its section. */
  const placeAt = async (trip: TripDetail, section: Section, id: string, index: number | undefined) => {
    if (index === undefined) return trip;
    const ids = section.items.map((i) => i.id).filter((i) => i !== id);
    ids.splice(Math.min(index, ids.length), 0, id);
    return (await mutate('PUT', `${tripPath(trip.id)}/items/order`, { sections: [{ sectionId: section.id, itemIds: ids }] }))
      .trip;
  };

  // ------------------------------------------------------------------ trips

  tool(
    'list_trips',
    "Lists the user's trips (id, title, destination, dates, time zone, number of places), newest first.",
    READ,
    {},
    async () => (await api<TripSummary[]>('GET', '/api/trips')).map(compactTripSummary),
  );

  tool(
    'get_trip',
    'The planning view of one trip: trip details (dates, time zone, budget, currency, notes), its stages (title, the day it starts at, first and last date, number of days), all sections in order with their items (id, kind, place name/address/coordinates/placeId/category/rating (Google’s), startTime/endTime, notes, checked, legModeToNext, legMinutes, hiddenOnMap, placeKind (transit or highlight; left out: normal), restaurant, foodRating (a restaurant’s stars for taste, service, ambience and value), myRating (the user’s own stars; myRatingFromFood: none given, so the rounded mean of the foodRating), photoCount), for days also the lodgings they start and end at (startLodging, endLodging; withoutPlace: no leg leads there) and the modes and times set for the legs there (startLegMode, startLegMinutes, endLegMode, endLegMinutes), reservations and an expense summary. Fields that are not set are left out. Photos are only counted.',
    READ,
    { tripId },
    async (args) => compactTrip(await getTrip(args.tripId)),
  );

  tool(
    'create_trip',
    'Creates a trip. The destination is a Google place id of a city, region or country (use search_places). One day section per date and the list "Orte zum Besuchen" are created; the time zone is taken from the destination.',
    { ...ADD, openWorldHint: true },
    {
      destinationPlaceId: placeId,
      startDate: date.describe('First day YYYY-MM-DD'),
      endDate: date.describe('Last day YYYY-MM-DD (at most 90 days)'),
      title: z.string().max(120).optional().describe('Default: "Reise nach <destination>"'),
    },
    async (args) => {
      const { trip } = await mutate('POST', '/api/trips', args);
      return { trip: compactTripMeta(trip), sections: sectionsOverview(trip) };
    },
  );

  tool(
    'update_trip',
    "Changes a trip's details. Dates change together (startDate and endDate both): where the old and new range overlap, every day keeps its plan on its date; a completely shifted range takes the plan along day by day; items of days that fall away move to the first list, and a stage whose first day falls away starts at its next remaining day (without one, it is gone). timeZone is an IANA zone (e.g. Europe/Lisbon), null for floating times.",
    EDIT,
    {
      tripId,
      title: z.string().min(1).max(120).optional(),
      startDate: date.optional(),
      endDate: date.optional(),
      notes: z.string().max(50_000).optional().describe('Replaces the trip notes'),
      budget: z.number().min(0).nullable().optional(),
      currency: currencySchema.optional().describe('ISO code, e.g. EUR'),
      timeZone: z.string().max(64).nullable().optional(),
    },
    async ({ tripId: id, ...patch }) => {
      const { trip } = await mutate('PATCH', tripPath(id), patch);
      return { trip: compactTripMeta(trip), sections: sectionsOverview(trip) };
    },
  );

  // ------------------------------------------------------------------ places

  tool(
    'search_places',
    'Free-text search for places at Google ("Pastéis de Belém", "Museen in Porto", "Strand bei Lagos"). With tripId, results are biased towards the trip destination and carry their distance from it. Returns up to 10 places with placeId, address, coordinates, category, rating and opening hours.',
    READ_GOOGLE,
    { query: z.string().trim().min(1).max(200), tripId: tripId.optional().describe('Bias results towards this trip') },
    async (args) => {
      const bias = args.tripId ? (await getTrip(args.tripId)).destination : undefined;
      const places = await ctx.places.textSearch(args.query, bias);
      return places.slice(0, MAX_SEARCH_RESULTS).map((place) => compactPlaceDetails(place, bias));
    },
  );

  tool(
    'get_place_details',
    'Full Google details of a place: address, rating, category and types, price level, opening hours, website, phone, summary.',
    READ_GOOGLE,
    { placeId },
    async (args) => compactPlaceDetails(await api<PlaceDetails>('GET', `/api/places/${enc(args.placeId)}`)),
  );

  tool(
    'get_recommendations',
    "Popular places at the trip's destination from Google, by category.",
    READ_GOOGLE,
    { tripId, category: z.enum(RECOMMENDATION_CATEGORIES).default('attractions') },
    async (args) => {
      const places = await api<PlaceSnapshot[]>('GET', `${tripPath(args.tripId)}/recommendations?category=${enc(args.category)}`);
      return places.map(compactPlace);
    },
  );

  // ---------------------------------------------------------------- sections

  tool(
    'create_section',
    "Adds a list (places and notes) or a checklist (todos) to a trip. Lists and checklists come before the days. Day sections can't be created: they follow the trip dates.",
    ADD,
    { tripId, type: z.enum(['list', 'checklist']), title: z.string().min(1).max(120) },
    async ({ tripId: id, ...body }) => {
      const result = await mutate('POST', `${tripPath(id)}/sections`, body);
      return { id: result.id, sections: sectionsOverview(result.trip) };
    },
  );

  const legMinutesField = (leg: string) =>
    legMinutesSchema
      .nullable()
      .optional()
      .describe(
        `Real travel time in minutes (1–5999) of the leg ${leg}, replacing the route duration (e.g. a train ride looked up in Google Maps). It belongs to the leg as it is after this call (its lodging, its place and its mode) and stops applying when one of them changes. null: the route’s duration again.`,
      );

  tool(
    'update_section',
    'Renames a section, sets its subtitle (e.g. a day\'s theme: "Altstadt & Fado") or its travel mode, which applies to every leg of the section without its own mode. For a day it also starts, renames or ends a stage (stageTitle), sets its colour or the colour scheme of its stage, and sets the mode and the real travel time of the legs to and from its lodgings (see get_day_route): start* for the leg from the lodging of the night before to the first place, end* for the leg from the last place (on a day without places: from the old lodging) to the lodging of the night after.',
    EDIT,
    {
      tripId,
      sectionId,
      title: z.string().max(120).optional(),
      subtitle: z.string().max(200).optional(),
      travelMode: travelMode.optional(),
      stageTitle: updateSectionSchema.shape.stageTitle.describe(
        'Days only: a stage (e.g. "Tokio", 1–80 characters) starts at this day under this name and runs until the next day with a stageTitle, or to the trip’s end; on a day that starts one, it renames it. null: no stage starts here any more (its days join the stage before).',
      ),
      color: updateSectionSchema.shape.color.describe(
        "Days only: the day's own colour on the map and in the plan (#rrggbb); null: automatic (its stage's scheme or the palette)",
      ),
      stageScheme: updateSectionSchema.shape.stageScheme.describe(
        "On a day that starts a stage: colour the stage's days as shades of its first day's colour ('shades') or as colours that go with it ('harmony'); null: each day by itself",
      ),
      startLegMode: travelMode
        .nullable()
        .optional()
        .describe("Mode of the leg from the day's start lodging; null: the section's mode"),
      startLegMinutes: legMinutesField("from the day's start lodging"),
      endLegMode: travelMode.nullable().optional().describe("Mode of the leg to the day's end lodging; null: the section's mode"),
      endLegMinutes: legMinutesField("to the day's end lodging"),
    },
    async ({ tripId: id, sectionId: sid, startLegMode, startLegMinutes, endLegMode, endLegMinutes, ...fields }) => {
      const patch: UpdateSectionInput = { ...fields };
      const legs = [startLegMode, startLegMinutes, endLegMode, endLegMinutes].some((v) => v !== undefined);
      if (legs || fields.stageTitle !== undefined) {
        // Everything is checked before the write, so a refused stage or leg never leaves a half-saved change.
        const trip = await getTrip(id);
        const section = findSection(trip, sid);
        if (fields.stageTitle !== undefined && section.type !== 'day') throw new ToolError('Etappen beginnen nur an Tagen');
        if (legs && section.type !== 'day') throw new ToolError('Strecken zu Unterkünften gibt es nur an Tagen');
        const { legs: lodgingLegs } = dayLodgingLegs(section, trip.reservations);
        const dayMode = fields.travelMode ?? section.travelMode;
        const legPatch = (
          leg: LodgingLegEnds | null,
          choice: LodgingLegChoice,
          mode: TravelMode | null | undefined,
          minutes: number | null | undefined,
          missing: string,
        ): LodgingLegPatch | undefined => {
          if (mode === undefined && minutes === undefined) return undefined;
          if (!leg) {
            if (mode || minutes) throw new ToolError(missing);
            return { legMode: mode, legMinutes: minutes };
          }
          // Like update_item: a time belongs to the leg's mode after this call (the one given here,
          // its own one, or the section's).
          const shown = (mode !== undefined ? mode : effectiveLodgingLegMode(choice, leg)) ?? dayMode;
          return {
            from: leg.from.id,
            to: leg.to.id,
            legMode: mode,
            ...(minutes ? { legMinutes: minutes, legMinutesMode: shown } : { legMinutes: minutes }),
          };
        };
        patch.startLeg = legPatch(
          lodgingLegs.start,
          section.startLeg,
          startLegMode,
          startLegMinutes,
          'Dieser Tag hat keine Strecke von einer Unterkunft: keine Unterkunft mit Ort für die Nacht davor, kein Ort an diesem Tag, oder sein erster Ort ist die Unterkunft selbst',
        );
        patch.endLeg = legPatch(
          lodgingLegs.end,
          section.endLeg,
          endLegMode,
          endLegMinutes,
          'Dieser Tag hat keine Strecke zu einer Unterkunft: keine Unterkunft mit Ort für die Nacht danach, sein letzter Ort ist die Unterkunft selbst, oder er hat keinen Ort und keine andere Unterkunft davor',
        );
      }
      const { trip } = await mutate('PATCH', `${tripPath(id)}/sections/${enc(sid)}`, patch);
      const { items, ...section } = compactSection(findSection(trip, sid), trip.reservations);
      return { ...section, itemCount: items.length };
    },
  );

  tool(
    'delete_section',
    'Deletes a list or checklist together with all its items; this cannot be undone. Day sections cannot be deleted (change the trip dates instead).',
    DELETE,
    { tripId, sectionId },
    async (args) => {
      const { trip } = await mutate('DELETE', `${tripPath(args.tripId)}/sections/${enc(args.sectionId)}`);
      return { deleted: args.sectionId, sections: sectionsOverview(trip) };
    },
  );

  // ------------------------------------------------------------------- items

  tool(
    'add_place',
    'Adds a Google place to a list or day, optionally with times (endTime not before startTime), notes, its placeKind (transit: only passed through or changed at, without endTime; highlight: a special place) and whether it is a restaurant. Returns the new item and the order of its section.',
    { ...ADD, openWorldHint: true },
    {
      tripId,
      sectionId,
      placeId,
      notes: z.string().max(10_000).optional(),
      startTime: time.optional(),
      endTime: time.optional(),
      placeKind: placeKind.optional(),
      restaurant: restaurant.optional(),
      position,
    },
    async (args) => {
      // One call with the times, so a refused time never leaves a place behind.
      const created = await mutate('POST', `${tripPath(args.tripId)}/sections/${enc(args.sectionId)}/items`, {
        type: 'place',
        placeId: args.placeId,
        notes: args.notes,
        startTime: args.startTime,
        endTime: args.endTime,
        placeKind: args.placeKind,
        restaurant: args.restaurant,
      });
      const trip = await placeAt(created.trip, findSection(created.trip, args.sectionId), created.id!, args.position);
      return itemView(trip, created.id!);
    },
  );

  tool(
    'add_lodging_stop',
    "Adds a stop at one of the trip's lodgings to a day, e.g. a rest at the hotel between two places, optionally with times and notes. The day's startLodging and endLodging (get_trip) are the usual ones. Its place is the lodging's: legs run through it like through a place, but it is no station (no number, kind, rating or restaurant mark, not counted as visited). Returns the new item and the order of its day.",
    ADD,
    {
      tripId,
      sectionId: sectionId.describe('Day section id (from get_trip)'),
      reservationId: z.string().describe('Reservation id of a lodging with a place (from get_trip)'),
      notes: z.string().max(10_000).optional(),
      startTime: time.optional(),
      endTime: time.optional(),
      position,
    },
    async (args) => {
      const created = await mutate('POST', `${tripPath(args.tripId)}/sections/${enc(args.sectionId)}/items`, {
        type: 'lodgingStop',
        reservationId: args.reservationId,
        notes: args.notes,
        startTime: args.startTime,
        endTime: args.endTime,
      });
      const trip = await placeAt(created.trip, findSection(created.trip, args.sectionId), created.id!, args.position);
      return itemView(trip, created.id!);
    },
  );

  tool(
    'add_note',
    'Adds a note (free text, to lists and days) or a todo (to checklists only) to a section. Returns the new item and the order of its section.',
    ADD,
    {
      tripId,
      sectionId,
      text: z.string().trim().min(1).max(10_000),
      type: z.enum(['note', 'todo']).default('note'),
      position,
    },
    async (args) => {
      const created = await mutate('POST', `${tripPath(args.tripId)}/sections/${enc(args.sectionId)}/items`, {
        type: args.type,
        text: args.text,
      });
      const trip = await placeAt(created.trip, findSection(created.trip, args.sectionId), created.id!, args.position);
      return itemView(trip, created.id!);
    },
  );

  tool(
    'update_item',
    "Changes an item: its text (notes and todos), notes (places), times, checked (todos), legModeToNext (the travel mode from this place to the next place of its section; null: the section's mode), legMinutes (the real travel time of that leg), hiddenOnMap (keeps a far-away place off the map), placeKind (places: transit, normal or highlight), restaurant, foodRating (a restaurant's food by criterion), myRating (the user's own 1–5 stars after the visit), or moves it to another section and/or position. Only the given fields change.",
    EDIT,
    {
      tripId,
      itemId,
      text: z.string().max(10_000).optional(),
      notes: z.string().max(10_000).optional(),
      startTime: time.nullable().optional().describe('Local time HH:MM in the trip time zone; null clears it'),
      endTime: time.nullable().optional().describe('Local time HH:MM, not before startTime; null clears it'),
      checked: z.boolean().optional(),
      legModeToNext: travelMode.nullable().optional(),
      legMinutes: legMinutesSchema
        .nullable()
        .optional()
        .describe(
          'Travel time in minutes (1–5999) from this place to the next place of its section, replacing the route duration: use it to record real times, e.g. a train ride the user looked up in Google Maps, where Google’s API has no transit (Japan) or only estimates. It belongs to the leg as it is after this call (the next place and the leg’s mode) and stops applying when either changes. null: the route’s duration again.',
        ),
      hiddenOnMap: z.boolean().optional(),
      placeKind: placeKind.optional(),
      restaurant: restaurant.optional(),
      foodRating: foodRatingPatchSchema
        .optional()
        .describe(
          "A restaurant's food after the visit, 1–5 stars per criterion (taste, service, ambience, value); only the criteria given change, null removes one. Without myRating, their rounded mean is the place's rating",
        ),
      myRating: starsSchema
        .nullable()
        .optional()
        .describe("The user's own rating of a place after the visit, 1–5 stars; null removes it"),
      sectionId: sectionId.optional().describe('Moves the item to this section (at the end unless position is given)'),
      position,
    },
    async ({ tripId: id, itemId: iid, legModeToNext, legMinutes, myRating, sectionId: target, position: index, ...fields }) => {
      const trip = await getTrip(id);
      const { item, section: from } = findItem(trip, iid);
      const to = target === undefined ? from : findSection(trip, target);
      const moving = target !== undefined || index !== undefined;
      // Everything is checked before the first write, so a refused change never leaves half of it saved.
      if (to.id !== from.id && !fitsSection(to.type, item)) {
        throw new ToolError('Dieser Eintrag passt nicht in diesen Abschnitt');
      }
      const start = fields.startTime === undefined ? item.startTime : fields.startTime;
      const end = fields.endTime === undefined ? item.endTime : fields.endTime;
      // A transit station's kept end time is no stay, and the server settles it when the kind changes back.
      const transitInvolved = isTransit(item) || (fields.placeKind !== undefined && isTransit(fields.placeKind));
      if (!transitInvolved && start && end && end < start) throw new ToolError('Endzeit liegt vor der Startzeit');
      const order = to.items.filter((i) => i.id !== item.id);
      if (moving) order.splice(Math.min(index ?? order.length, order.length), 0, item);
      else order.splice(to.items.indexOf(item), 0, item);

      const patch: UpdateItemInput = { ...fields, rating: myRating };
      if (myRating !== undefined && !item.place) throw new ToolError('Bewerten lassen sich nur Orte');
      if (legModeToNext !== undefined) {
        if (!item.place) throw new ToolError('Strecken gibt es nur zwischen zwei Orten dieser Reise');
        // A leg mode belongs to the pair of places it was chosen for: the place that follows after the move.
        const places = order.filter((i) => i.place);
        const next = places[places.indexOf(item) + 1];
        if (legModeToNext && !next) throw new ToolError('Nach diesem Ort folgt in seinem Abschnitt kein weiterer Ort');
        Object.assign(patch, legModeToNext ? { legMode: legModeToNext, legTo: next!.id } : { legMode: null });
      }
      if (legMinutes) {
        if (!item.place) throw new ToolError('Fahrzeiten gibt es nur für Strecken zwischen zwei Orten dieser Reise');
        // Like the mode: for the leg as it is after this call (the next place after a move, and the
        // leg's mode then: the one given here, its own one for that pair, or the section's).
        const places = order.filter((i) => i.place);
        const next = places[places.indexOf(item) + 1];
        if (!next) throw new ToolError('Nach diesem Ort folgt in seinem Abschnitt kein weiterer Ort');
        const mode = (legModeToNext !== undefined ? legModeToNext : effectiveLegMode(item, next.id)) ?? to.travelMode;
        Object.assign(patch, { legMinutes, legMinutesTo: next.id, legMinutesMode: mode });
      } else if (legMinutes === null) {
        patch.legMinutes = null;
      }

      let result = trip;
      if (Object.values(patch).some((v) => v !== undefined)) {
        result = (await mutate('PATCH', `${tripPath(id)}/items/${item.id}`, patch)).trip;
      }
      if (moving) {
        const sections = [{ sectionId: to.id, itemIds: order.map((i) => i.id) }];
        if (from.id !== to.id) {
          sections.push({ sectionId: from.id, itemIds: from.items.filter((i) => i.id !== item.id).map((i) => i.id) });
        }
        result = (await mutate('PUT', `${tripPath(id)}/items/order`, { sections })).trip;
      }
      return itemView(result, item.id);
    },
  );

  tool(
    'reorder_items',
    'Sets the order of items in one or more sections. To move items between sections, include both the section they leave and the one they join, and list each item in exactly one section. Items of a listed section that are left out keep their relative order after the listed ones.',
    EDIT,
    {
      tripId,
      sections: z
        .array(z.object({ sectionId, itemIds: z.array(z.string()).describe('Item ids in their new order') }))
        .min(1)
        .max(100),
    },
    async (args) => {
      const { trip } = await mutate('PUT', `${tripPath(args.tripId)}/items/order`, { sections: args.sections });
      return args.sections.map((s) => sectionOutline(findSection(trip, s.sectionId)));
    },
  );

  tool(
    'delete_item',
    'Deletes an item (place, note or todo). It can be brought back with restore_item within 24 hours.',
    DELETE,
    { tripId, itemId },
    async (args) => {
      const { trip } = await mutate('DELETE', `${tripPath(args.tripId)}/items/${enc(args.itemId)}`);
      return { deleted: args.itemId, restorableWithin: '24 hours (restore_item)', sections: sectionsOverview(trip) };
    },
  );

  tool(
    'restore_item',
    'Restores an item deleted within the last 24 hours at its old position.',
    { ...ADD, idempotentHint: true },
    { tripId, itemId },
    async (args) =>
      itemView((await mutate('POST', `${tripPath(args.tripId)}/items/${enc(args.itemId)}/restore`)).trip, args.itemId),
  );

  // ------------------------------------------------------------------ routes

  tool(
    'get_day_route',
    'Travel legs of a section (usually a day) as currently planned: mode, duration and distance per leg, and totals. A day starts at the lodging of the night before and ends at the lodging of the night after: its first leg (kind fromLodging) runs from that lodging to the first place, its last (kind toLodging) from the last place to the next lodging (on a day without places: from the old lodging to the new); their lodging ends name the reservation (reservationId). The legs in between connect consecutive places. estimated: no route was found and the values are a straight-line estimate (beyond 1000 km: a flight). fallbackMode: Google had no route for the mode (typically TRANSIT) and the car route stands in. manual: the duration is the travel time set by hand (update_item legMinutes, for lodging legs update_section startLegMinutes/endLegMinutes); distance, estimated and fallbackMode still describe the route. ownWay: the leg has its own way (typed length, drawn or GPX) that its distance comes from. transit: in greater Tokyo, Kansai and by Shinkansen, where Google has no public transport, the connection on the rail network (from OpenStreetMap) with its rides (lineId, line code and name, stations, stops, minutes), the walk to and from the stations (walkKm) and, outside Tokyo and Kansai, the stretch to a Shinkansen station by local bus or taxi (localTransportKm, estimated); the duration is then an estimate from it. chosenLines: lines chosen for the leg (set_leg_lines); transit.chosen false means no connection on them was found and the automatic one is shown.',
    READ_GOOGLE,
    { tripId, sectionId },
    async (args) => {
      const trip = await getTrip(args.tripId);
      const section = findSection(trip, args.sectionId);
      const route = await api<SectionRoute>('GET', `${tripPath(trip.id)}/sections/${section.id}/route`);
      // A stop at the lodging under the lodging's name, as the plan shows it.
      const names = new Map(section.items.filter(hasPlace).map((i) => [i.id, shownPlace(i, trip.reservations).name]));
      const lodgingNames = new Map(trip.reservations.map((r) => [r.id, lodgingRef(r).name]));
      const stop = (ref: LegStopRef) =>
        ref.type === 'lodging'
          ? { reservationId: ref.id, name: lodgingNames.get(ref.id) }
          : { id: ref.id, name: names.get(ref.id) };
      const view = (s: LegRoute) => ({
        mode: s.mode,
        durationMinutes: Math.round(s.durationSeconds / 60),
        distanceKm: Math.round(s.distanceMeters / 100) / 10,
        ...(s.estimated ? { estimated: true } : {}),
        ...(s.fallbackMode ? { fallbackMode: s.fallbackMode } : {}),
        ...(s.manual ? { manual: true } : {}),
        ...(s.track ? { ownWay: s.track.source } : {}),
        // Tokyo, Kansai, Shinkansen, where Google has no transit: the connection on the network from OpenStreetMap.
        ...(s.transit
          ? {
              walkKm: Math.round(s.transit.walkMeters / 100) / 10,
              ...(s.transit.localMeters ? { localTransportKm: Math.round(s.transit.localMeters / 100) / 10 } : {}),
              transit: s.transit.rides.map((r) => ({
                lineId: r.lineId,
                ...(r.lineRef ? { code: r.lineRef } : {}),
                line: r.lineNameEn ?? r.lineName,
                operator: r.operator,
                from: r.fromStation,
                to: r.toStation,
                stops: r.stops,
                minutes: Math.round(r.minutes),
              })),
            }
          : {}),
        ...(s.lineChoice ? { chosenLines: s.lineChoice, chosenFound: !!s.transit?.chosen } : {}),
      });
      const lodgingLeg = (kind: 'fromLodging' | 'toLodging', s: LodgingSegment | null) =>
        s ? [{ kind, from: stop(s.from), to: stop(s.to), ...view(s) }] : [];
      const legs = [
        ...lodgingLeg('fromLodging', route.start),
        ...route.segments.map((s) => ({
          from: { id: s.fromItemId, name: names.get(s.fromItemId) },
          to: { id: s.toItemId, name: names.get(s.toItemId) },
          ...view(s),
        })),
        ...lodgingLeg('toLodging', route.end),
      ];
      const all: LegRoute[] = [...(route.start ? [route.start] : []), ...route.segments, ...(route.end ? [route.end] : [])];
      const seconds = all.reduce((sum, s) => sum + s.durationSeconds, 0);
      const meters = all.reduce((sum, s) => sum + s.distanceMeters, 0);
      const { lodgings } = dayLodgingLegs(section, trip.reservations);
      return {
        sectionId: section.id,
        ...(section.title ? { title: section.title } : {}),
        ...(section.date ? { date: section.date } : {}),
        sectionMode: route.mode,
        ...(lodgings.start ? { startLodging: lodgingRef(lodgings.start) } : {}),
        ...(lodgings.end ? { endLodging: lodgingRef(lodgings.end) } : {}),
        legs,
        total: { durationMinutes: Math.round(seconds / 60), distanceKm: Math.round(meters / 100) / 10 },
        ...(all.some((s) => s.transit) ? { transitData: TRANSIT_ATTRIBUTION } : {}),
      };
    },
  );

  tool(
    'set_leg_lines',
    'Chooses the lines a leg by public transport is planned on, in greater Tokyo, Kansai or by Shinkansen (see get_day_route: transit). The leg is given by its ends as get_day_route names them: place item ids, or reservation ids for lodging legs. lines: line ids (from get_day_route), codes as on station signs ("G", "JY"; a code several lines share means the one stopping near the leg, else Tokyo Metro or Toei) or names ("Ginza Line"); the connection then rides only these, walking between them where needed. null: the automatic connection again.',
    EDIT,
    {
      tripId,
      fromId: z.string().describe('Item id of the leg’s start, or the reservation id of its lodging'),
      toId: z.string().describe('Item id of the leg’s end, or the reservation id of its lodging'),
      lines: z.array(z.string().min(1)).min(1).max(MAX_LEG_LINES).nullable(),
    },
    async (args) => {
      const trip = await getTrip(args.tripId);
      const ends = [legEnd(trip, args.fromId), legEnd(trip, args.toId)].filter((end) => end !== null);
      const near = new Set(ends.flatMap((end) => [...linesNear(end, NEAR_END_METERS)]));
      const lineIds = args.lines && args.lines.map((line) => resolveLine(line, near));
      await mutate('PUT', `${tripPath(args.tripId)}/leg-lines`, { fromId: args.fromId, toId: args.toId, lineIds });
      return { fromId: args.fromId, toId: args.toId, lineIds };
    },
  );

  tool(
    'optimize_day',
    'Reorders the places of a section to shorten the total straight-line distance (nearest neighbour + 2-opt) and SAVES the new order right away. Notes keep their slots. A day with lodgings (see get_day_route) runs from the lodging of the night before to the one of the night after: those are the fixed ends, and every place may move. fixStart keeps the first place first instead (the default only for a day without a start lodging), fixEnd keeps the last place last. Times are not adjusted. Returns the previous and the new order; to undo, pass previousOrder to reorder_items.',
    { ...EDIT, idempotentHint: false },
    {
      tripId,
      sectionId,
      fixStart: z.boolean().optional(),
      fixEnd: z.boolean().optional(),
    },
    async ({ tripId: id, sectionId: sid, ...options }) => {
      const before = findSection(await getTrip(id), sid);
      const { trip } = await mutate('POST', `${tripPath(id)}/sections/${before.id}/optimize`, options);
      return { previousOrder: before.items.map((i) => i.id), section: sectionOutline(findSection(trip, sid)) };
    },
  );

  // ------------------------------------------------------------ saved places

  tool(
    'list_saved_places',
    "The user's saved places (Merkliste), newest first. With tripId only those within 50 km of the trip's destination or one of its places, nearest first. query filters by name, address or notes. At most 200 entries.",
    READ,
    { tripId: tripId.optional(), query: z.string().trim().max(200).optional() },
    async (args) => {
      let saved = await api<SavedPlace[]>('GET', '/api/saved-places');
      let from: LatLng | undefined;
      if (args.tripId) {
        const trip = await getTrip(args.tripId);
        const anchors = [trip.destination, ...trip.sections.flatMap((s) => s.items.flatMap((i) => (i.place ? [i.place] : [])))];
        saved = saved.filter((s) => anchors.some((a) => haversineMeters(a, s.place) <= NEARBY_METERS));
        const origin = (from = trip.destination);
        saved.sort((a, b) => haversineMeters(origin, a.place) - haversineMeters(origin, b.place));
      }
      if (args.query) {
        const q = args.query.toLocaleLowerCase('de');
        saved = saved.filter((s) =>
          [s.place.name, s.place.address ?? '', s.notes].some((t) => t.toLocaleLowerCase('de').includes(q)),
        );
      }
      return {
        total: saved.length,
        places: saved.slice(0, MAX_SAVED_RESULTS).map((s) => compactSavedPlace(s, from)),
      };
    },
  );

  tool(
    'save_place',
    'Puts a Google place on the saved places list (Merkliste), with optional notes. A place already on the list stays as it is (with its notes).',
    { ...ADD, idempotentHint: true, openWorldHint: true },
    { placeId, notes: z.string().max(10_000).optional() },
    async (args) => compactSavedPlace(await api<SavedPlace>('POST', '/api/saved-places', args)),
  );

  tool(
    'delete_saved_place',
    'Removes a place from the saved places list (Merkliste). Trips that contain the place are not affected.',
    DELETE,
    { savedPlaceId: z.string().describe('Id from list_saved_places') },
    async (args) => {
      await api('DELETE', `/api/saved-places/${enc(args.savedPlaceId)}`);
      return { deleted: args.savedPlaceId };
    },
  );

  tool(
    'add_saved_place_to_trip',
    'Adds a saved place (Merkliste) with its notes to a list or day of a trip. It stays on the saved places list.',
    ADD,
    {
      savedPlaceId: z.string().describe('Id from list_saved_places'),
      tripId,
      sectionId,
      placeKind: placeKind.optional(),
      position,
    },
    async (args) => {
      const saved = (await api<SavedPlace[]>('GET', '/api/saved-places')).find((s) => s.id === args.savedPlaceId.toLowerCase());
      if (!saved?.place.placeId) throw new ToolError('Ort nicht auf der Merkliste');
      const created = await mutate('POST', `${tripPath(args.tripId)}/sections/${enc(args.sectionId)}/items`, {
        type: 'place',
        placeId: saved.place.placeId,
        notes: saved.notes || undefined,
        placeKind: args.placeKind,
      });
      const trip = await placeAt(created.trip, findSection(created.trip, args.sectionId), created.id!, args.position);
      return itemView(trip, created.id!);
    },
  );

  // ------------------------------------------------------------ reservations

  const reservationView = (trip: TripDetail, id: string) => {
    const reservation = trip.reservations.find((r: Reservation) => r.id === id.toLowerCase());
    if (!reservation) throw new ToolError('Reservierung nicht gefunden');
    return compactReservation(reservation, trip.attachments.filter((a) => a.reservationId === reservation.id).length);
  };

  tool(
    'add_reservation',
    'Adds a booking (flight, lodging, rental car, restaurant, transport, activity, other). The planner shows it on its days (departure, check-in/out, overnight stays); its cost counts towards the budget.',
    { ...ADD, openWorldHint: true },
    { tripId, type: z.enum(RESERVATION_TYPES), ...reservationFields },
    async ({ tripId: id, ...body }) => {
      const result = await mutate('POST', `${tripPath(id)}/reservations`, body);
      return reservationView(result.trip, result.id!);
    },
  );

  tool(
    'update_reservation',
    'Changes a reservation; only the given fields change (details are replaced as a whole).',
    { ...EDIT, openWorldHint: true },
    { tripId, reservationId: z.string(), type: z.enum(RESERVATION_TYPES).optional(), ...reservationFields },
    async ({ tripId: id, reservationId, ...body }) => {
      const { trip } = await mutate('PATCH', `${tripPath(id)}/reservations/${enc(reservationId)}`, body);
      return reservationView(trip, reservationId);
    },
  );

  tool(
    'delete_reservation',
    'Deletes a reservation together with its attachments; this cannot be undone.',
    DELETE,
    { tripId, reservationId: z.string() },
    async (args) => {
      await mutate('DELETE', `${tripPath(args.tripId)}/reservations/${enc(args.reservationId)}`);
      return { deleted: args.reservationId };
    },
  );

  // ---------------------------------------------------------------- expenses

  tool(
    'list_expenses',
    "A trip's manual expenses and the budget summary (reservation costs count as well).",
    READ,
    { tripId },
    async (args) => {
      const trip = await getTrip(args.tripId);
      return { summary: expenseSummary(trip), expenses: trip.expenses.map(compactExpense) };
    },
  );

  const expenseView = (trip: TripDetail, id: string) => {
    const expense = trip.expenses.find((e: Expense) => e.id === id.toLowerCase());
    if (!expense) throw new ToolError('Ausgabe nicht gefunden');
    return { expense: compactExpense(expense), summary: expenseSummary(trip) };
  };

  tool(
    'add_expense',
    'Adds an expense to the trip budget.',
    ADD,
    { tripId, ...expenseFields },
    async ({ tripId: id, ...body }) => {
      const result = await mutate('POST', `${tripPath(id)}/expenses`, body);
      return expenseView(result.trip, result.id!);
    },
  );

  tool(
    'update_expense',
    'Changes an expense; only the given fields change.',
    EDIT,
    {
      tripId,
      expenseId: z.string(),
      ...expenseFields,
      title: expenseFields.title.optional(),
      amount: expenseFields.amount.optional(),
      category: expenseFields.category.optional(),
    },
    async ({ tripId: id, expenseId, ...body }) => {
      const { trip } = await mutate('PATCH', `${tripPath(id)}/expenses/${enc(expenseId)}`, body);
      return expenseView(trip, expenseId);
    },
  );

  tool(
    'delete_expense',
    'Deletes an expense; this cannot be undone.',
    DELETE,
    { tripId, expenseId: z.string() },
    async (args) => {
      const { trip } = await mutate('DELETE', `${tripPath(args.tripId)}/expenses/${enc(args.expenseId)}`);
      return { deleted: args.expenseId, summary: expenseSummary(trip) };
    },
  );

  return server;
}
