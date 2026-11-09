import { z } from 'zod';
import { MAX_TRIP_DAYS, isIsoDate, tripLength } from './dates';
import {
  EXPENSE_CATEGORIES,
  PLACE_KINDS,
  RECOMMENDATION_CATEGORIES,
  RESERVATION_TYPES,
  RESERVATION_ZONE_KEYS,
  TRAVEL_MODES,
  type FoodCriterion,
} from './types';
import { MAX_LEG_MINUTES } from './legs';
import { MAX_STAGE_TITLE } from './stages';
import { MAX_SPLIT_PEOPLE } from './budget';
import { HEX_COLOR, STAGE_SCHEMES } from './colors';
import { MAX_LEG_LINES } from './transit';
import {
  MAX_IMPORT_DAYS,
  MAX_IMPORT_TRACKS,
  MAX_IMPORT_VISITS,
  MAX_POLYLINE_LENGTH,
  MAX_RATING,
  MIN_RATING,
  MOVE_KINDS,
} from './activity';
import { canonicalTimeZone } from './zones';

// Request bodies. The server validates with these; the client uses them for forms.

export const isoDateSchema = z.string().refine(isIsoDate, 'Ungültiges Datum (erwartet JJJJ-MM-TT)');
export const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Ungültige Uhrzeit (erwartet HH:MM)');
export const localDateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'Ungültiger Zeitpunkt (erwartet JJJJ-MM-TTTHH:MM)')
  .refine((value) => isIsoDate(value.slice(0, 10)), 'Ungültiges Datum');

/** Google place ids are URL-safe base64-ish tokens; this keeps anything else out of upstream URLs. */
export const placeIdSchema = z.string().regex(/^[A-Za-z0-9_-]{10,300}$/, 'Ungültige Place-ID');
/** Google photo resource name: places/{placeId}/photos/{photoId}. */
export const photoNameSchema = z
  .string()
  .max(600)
  .regex(/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/, 'Ungültiger Foto-Name');
export const sessionTokenSchema = z.string().uuid().optional();
/** Ids are generated lower-case; accepting any case keeps hand-written requests from failing. */
export const idSchema = z
  .string()
  .uuid()
  .transform((id) => id.toLowerCase());
export const travelModeSchema = z.enum(TRAVEL_MODES);
/** A leg's travel time entered by hand, in whole minutes. */
export const legMinutesSchema = z
  .number()
  .int('Fahrzeit in ganzen Minuten angeben')
  .min(1, 'Fahrzeit mindestens 1 Minute')
  .max(MAX_LEG_MINUTES, 'Fahrzeit höchstens 99 Std. 59 Min.');
/** An IANA time zone the runtime knows (e.g. "Europe/Lisbon"), stored under its canonical name. */
export const timeZoneSchema = z
  .string()
  .max(64)
  .transform((zone, ctx) => {
    const canonical = canonicalTimeZone(zone);
    if (!canonical) {
      ctx.addIssue({ code: 'custom', message: 'Unbekannte Zeitzone' });
      return z.NEVER;
    }
    return canonical;
  });

export const currencySchema = z.string().regex(/^[A-Z]{3}$/, 'Währung als ISO-Code, z. B. EUR');
const money = z.number().finite().min(0).max(100_000_000);
const shortText = (max: number) => z.string().trim().max(max);
/** Split evenly among people (the user included), or the user's own part as an amount. */
export const costSplitSchema = z.union([
  z.object({ people: z.number().int().min(2).max(MAX_SPLIT_PEOPLE) }).strict(),
  z.object({ share: money }).strict(),
]);

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(8, 'Mindestens 8 Zeichen').max(200),
  setupToken: z.string().max(200).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

const dateRange = <T extends { startDate?: string; endDate?: string }>(schema: z.ZodType<T>) =>
  schema.superRefine((value, ctx) => {
    // Zod still runs this refinement when a date already failed its own check.
    if (!value.startDate || !value.endDate || !isIsoDate(value.startDate) || !isIsoDate(value.endDate)) return;
    const length = tripLength(value.startDate, value.endDate);
    if (length < 1) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Ende liegt vor dem Start' });
    if (length > MAX_TRIP_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: `Höchstens ${MAX_TRIP_DAYS} Tage` });
    }
  });

export const createTripSchema = dateRange(
  z.object({
    destinationPlaceId: placeIdSchema,
    sessionToken: sessionTokenSchema,
    title: shortText(120).optional(),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
  }),
);
export type CreateTripInput = z.infer<typeof createTripSchema>;

export const updateTripSchema = dateRange(
  z
    .object({
      title: shortText(120).min(1),
      startDate: isoDateSchema,
      endDate: isoDateSchema,
      notes: z.string().max(50_000),
      budget: money.nullable(),
      currency: currencySchema,
      timeZone: timeZoneSchema.nullable(),
    })
    .partial()
    .refine((v) => (v.startDate === undefined) === (v.endDate === undefined), {
      message: 'Start und Ende nur gemeinsam ändern',
      path: ['endDate'],
    }),
);
export type UpdateTripInput = z.infer<typeof updateTripSchema>;

export const createSectionSchema = z.object({
  type: z.enum(['list', 'checklist']),
  title: shortText(120).min(1),
});
export type CreateSectionInput = z.infer<typeof createSectionSchema>;

/**
 * A choice for a leg to or from a lodging, like an item's leg fields: for the leg the client shows,
 * named by its two ends (`from`, `to`: a lodging's reservation id or a place's item id). It then
 * applies only while the day has that leg (and, for a time, the mode it was read for).
 */
export const lodgingLegPatchSchema = z
  .object({
    from: idSchema,
    to: idSchema,
    /** The leg's own mode; null follows the day's. */
    legMode: travelModeSchema.nullable(),
    /** Travel time entered by hand; null goes back to the route's. */
    legMinutes: legMinutesSchema.nullable(),
    /** The mode the time was read for: the leg's mode as the client shows it. */
    legMinutesMode: travelModeSchema,
  })
  .partial()
  .refine((v) => v.legMode !== undefined || v.legMinutes !== undefined, {
    message: 'Verkehrsmittel oder Fahrzeit der Strecke angeben',
    path: ['legMode'],
  })
  .refine((v) => (!v.legMode && !v.legMinutes) || (!!v.from && !!v.to && v.from !== v.to), {
    message: 'Strecke fehlt (von und nach)',
    path: ['from'],
  })
  .refine((v) => !v.legMinutes || !!v.legMinutesMode, { message: 'Verkehrsmittel der Fahrzeit fehlt', path: ['legMinutesMode'] })
  .refine((v) => !!v.legMinutes || v.legMinutesMode === undefined, {
    message: 'Verkehrsmittel nur zusammen mit einer Fahrzeit angeben',
    path: ['legMinutesMode'],
  });
export type LodgingLegPatch = z.infer<typeof lodgingLegPatchSchema>;

export const updateSectionSchema = z
  .object({
    title: shortText(120),
    subtitle: shortText(200),
    travelMode: travelModeSchema,
    /** Day sections: the leg from the lodging the day starts at. */
    startLeg: lodgingLegPatchSchema,
    /** Day sections: the leg to the lodging the day ends at. */
    endLeg: lodgingLegPatchSchema,
    /** Day sections: a stage starts at this day under this name (new or renamed); null: none starts here. */
    stageTitle: z
      .string()
      .trim()
      .min(1, 'Name der Etappe fehlt')
      .max(MAX_STAGE_TITLE, `Name der Etappe höchstens ${MAX_STAGE_TITLE} Zeichen`)
      .nullable(),
    /** Day sections: its own colour; null goes back to the stage's scheme or the palette. */
    color: z
      .string()
      .regex(HEX_COLOR, 'Farbe bitte als #rrggbb angeben')
      .transform((c) => c.toLowerCase())
      .nullable(),
    /** The day starting a stage: how the stage colours its days; null: each day by itself. */
    stageScheme: z.enum(STAGE_SCHEMES).nullable(),
  })
  .partial();
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;

export const placeKindSchema = z.enum(PLACE_KINDS, {
  message: 'Art der Station: transit, normal oder highlight',
});

/** The user's own stars: whole ones, MIN_RATING to MAX_RATING. */
export const starsSchema = z.number().int().min(MIN_RATING).max(MAX_RATING);

const criterionStars = starsSchema.nullable();

/** Stars for some of a restaurant's criteria: only those given change, null clears one. */
export const foodRatingPatchSchema = z
  .object({
    taste: criterionStars,
    service: criterionStars,
    ambience: criterionStars,
    value: criterionStars,
  } satisfies Record<FoodCriterion, z.ZodType>)
  .partial()
  .strict();
export type FoodRatingPatch = z.infer<typeof foodRatingPatchSchema>;

export const createItemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('place'),
    placeId: placeIdSchema,
    sessionToken: sessionTokenSchema,
    notes: z.string().max(10_000).optional(),
    // Planned straight away (AI assistants), so a place never exists without the times it was added with.
    startTime: timeOfDaySchema.optional(),
    endTime: timeOfDaySchema.optional(),
    placeKind: placeKindSchema.optional(),
    restaurant: z.boolean().optional(),
  }),
  z.object({ type: z.literal('note'), text: z.string().trim().min(1).max(10_000) }),
  z.object({ type: z.literal('todo'), text: shortText(500).min(1) }),
  // A stop at one of the trip's lodgings (its reservation), on a day: a place item whose place is the lodging's.
  z.object({
    type: z.literal('lodgingStop'),
    reservationId: idSchema,
    notes: z.string().max(10_000).optional(),
    startTime: timeOfDaySchema.optional(),
    endTime: timeOfDaySchema.optional(),
  }),
]);
export type CreateItemInput = z.infer<typeof createItemSchema>;

export const updateItemSchema = z
  .object({
    text: z.string().max(10_000),
    notes: z.string().max(10_000),
    startTime: timeOfDaySchema.nullable(),
    endTime: timeOfDaySchema.nullable(),
    checked: z.boolean(),
    legMode: travelModeSchema.nullable(),
    /** The place the chosen leg mode is for (the next place as the client shows it). */
    legTo: idSchema.nullable(),
    /** Travel time of the leg from this place, entered by hand; null goes back to the route's. */
    legMinutes: legMinutesSchema.nullable(),
    /**
     * The leg the time is for, as the client shows it: the next place and the leg's mode. Like legTo,
     * the time then applies only while that place follows and the leg still has that mode.
     */
    legMinutesTo: idSchema,
    legMinutesMode: travelModeSchema,
    hiddenOnMap: z.boolean(),
    placeKind: placeKindSchema,
    rating: starsSchema.nullable(),
    restaurant: z.boolean(),
    foodRating: foodRatingPatchSchema,
  })
  .partial()
  .refine((v) => !v.legMode || !!v.legTo, { message: 'Zielort der Strecke fehlt', path: ['legTo'] })
  .refine((v) => v.legTo === undefined || v.legMode !== undefined, {
    message: 'Zielort nur zusammen mit dem Verkehrsmittel ändern',
    path: ['legTo'],
  })
  .refine((v) => !v.legMinutes || (!!v.legMinutesTo && !!v.legMinutesMode), {
    message: 'Strecke der Fahrzeit fehlt (Zielort und Verkehrsmittel)',
    path: ['legMinutesTo'],
  })
  .refine((v) => !!v.legMinutes || (v.legMinutesTo === undefined && v.legMinutesMode === undefined), {
    message: 'Zielort und Verkehrsmittel nur zusammen mit einer Fahrzeit angeben',
    path: ['legMinutesTo'],
  });
export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export const reorderItemsSchema = z.object({
  sections: z
    .array(
      z.object({
        sectionId: idSchema,
        itemIds: z.array(idSchema).max(500),
      }),
    )
    .min(1)
    .max(100),
});
export type ReorderItemsInput = z.infer<typeof reorderItemsSchema>;

/** The place items of a day in the order the client shows them, so legs never lag behind an unsaved move. */
const legModesSchema = z
  .string()
  .max(100 * 8)
  .optional()
  .transform((value) => (value === undefined ? undefined : value.split(',')))
  .pipe(
    z
      .array(z.union([z.literal(''), travelModeSchema]))
      .max(100)
      .optional(),
  );

/** Like the modes: per place the travel time entered by hand for its leg, '' for none. */
const legMinutesListSchema = z
  .string()
  .max(100 * 5)
  .optional()
  .transform((value) => (value === undefined ? undefined : value.split(',')))
  .pipe(
    z
      .array(z.union([z.literal(''), z.string().regex(/^\d{1,4}$/)]))
      .max(100)
      .optional(),
  )
  .transform((list) => list?.map((m) => (m === '' ? null : Number(m))))
  .pipe(z.array(legMinutesSchema.nullable()).optional());

/** A lodging as the client shows it: its reservation id, or '' for none. */
const shownLodgingSchema = z.union([z.literal(''), idSchema]).optional();
/** A lodging leg's mode as the client shows it: '' for the day's. */
const shownLegModeSchema = z.union([z.literal(''), travelModeSchema]).optional();
/** A lodging leg's travel time entered by hand as the client shows it: '' for the route's. */
const shownLegMinutesSchema = z
  .union([z.literal(''), z.string().regex(/^\d{1,4}$/)])
  .optional()
  .transform((m) => (m === undefined ? undefined : m === '' ? null : Number(m)))
  .pipe(legMinutesSchema.nullable().optional());

export const routeQuerySchema = z
  .object({
    /** Per place in `items`: the mode of the leg starting there as the client shows it ('' = day's mode). */
    modes: legModesSchema,
    /** Per place in `items`: the leg's travel time entered by hand as the client shows it ('' = the route's). */
    minutes: legMinutesListSchema,
    /** The lodgings the day starts and ends at as the client shows them; left out: the trip's own (dayLodgings). */
    startLodging: shownLodgingSchema,
    endLodging: shownLodgingSchema,
    /** The modes and times of the legs to and from them as the client shows them; left out: the stored ones. */
    startMode: shownLegModeSchema,
    startMinutes: shownLegMinutesSchema,
    endMode: shownLegModeSchema,
    endMinutes: shownLegMinutesSchema,
    /** '' names a day without places (it may still have a leg from one lodging to the next). */
    items: z
      .string()
      .max(100 * 37)
      .optional()
      .transform((value) => (value === undefined ? undefined : value === '' ? [] : value.split(',')))
      .pipe(
        z
          .array(idSchema)
          .max(100)
          .refine((ids) => new Set(ids).size === ids.length, 'Ort mehrfach angegeben')
          .optional(),
      ),
  })
  .refine((q) => !q.modes || (q.items !== undefined && q.modes.length === q.items.length), {
    message: 'Für jeden Ort ein Verkehrsmittel (oder leer) angeben',
    path: ['modes'],
  })
  .refine((q) => !q.minutes || (q.items !== undefined && q.minutes.length === q.items.length), {
    message: 'Für jeden Ort eine Fahrzeit (oder leer) angeben',
    path: ['minutes'],
  });

/** Left out, the first place stays first unless the day starts at a lodging (see optimizeDayOrder). */
export const optimizeSectionSchema = z.object({
  fixStart: z.boolean().optional(),
  fixEnd: z.boolean().default(false),
});

const reservationFields = {
  type: z.enum(RESERVATION_TYPES),
  title: shortText(200),
  confirmationCode: shortText(100),
  startAt: localDateTimeSchema.nullable(),
  endAt: localDateTimeSchema.nullable(),
  /** undefined keeps the current place, null removes it. */
  placeId: placeIdSchema.nullable(),
  sessionToken: sessionTokenSchema,
  details: z
    .record(z.string().max(50), shortText(300))
    .refine((v) => Object.keys(v).length <= 20, 'Zu viele Felder')
    .transform((details, ctx) => {
      // The zone fields steer the calendar export: only known zones, under their canonical names.
      const result = { ...details };
      for (const key of RESERVATION_ZONE_KEYS) {
        const value = details[key];
        if (value === undefined || value === '') continue;
        const canonical = canonicalTimeZone(value);
        if (canonical) result[key] = canonical;
        else ctx.addIssue({ code: 'custom', path: [key], message: 'Unbekannte Zeitzone' });
      }
      return result;
    }),
  cost: money.nullable(),
  /** How the cost is shared; null: paid alone. */
  costSplit: costSplitSchema.nullable(),
  notes: z.string().max(10_000),
};

export const createReservationSchema = z.object(reservationFields).partial().required({ type: true });
export type CreateReservationInput = z.infer<typeof createReservationSchema>;
export const updateReservationSchema = z.object(reservationFields).partial();
export type UpdateReservationInput = z.infer<typeof updateReservationSchema>;

const expenseFields = {
  title: shortText(200).min(1),
  amount: money,
  category: z.enum(EXPENSE_CATEGORIES),
  date: isoDateSchema.nullable(),
  itemId: idSchema.nullable(),
  /** How the amount is shared; null: paid alone. */
  split: costSplitSchema.nullable(),
  notes: z.string().max(10_000),
};
export const createExpenseSchema = z.object(expenseFields).partial().required({ title: true, amount: true, category: true });
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export const updateExpenseSchema = z.object(expenseFields).partial();
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;

/** The list is meant for a lifetime of ideas, but not for a dump of a whole city. */
export const MAX_SAVED_PLACES = 2000;

export const createSavedPlaceSchema = z.object({
  placeId: placeIdSchema,
  sessionToken: sessionTokenSchema,
  notes: z.string().max(10_000).optional(),
});
export type CreateSavedPlaceInput = z.infer<typeof createSavedPlaceSchema>;
export const updateSavedPlaceSchema = z.object({ notes: z.string().max(10_000) });
export type UpdateSavedPlaceInput = z.infer<typeof updateSavedPlaceSchema>;

/** Access tokens for AI assistants: one per device or tool is plenty. */
export const MAX_API_TOKENS = 20;
/** Marks the secret as an Itinera token (and lets secret scanners recognise it). */
export const API_TOKEN_PREFIX = 'itn_';

export const createApiTokenSchema = z.object({
  name: shortText(100).min(1, 'Bitte einen Namen angeben'),
  /** Reads only: every writing method and every writing MCP tool is refused. */
  readOnly: z.boolean().default(false),
});
export type CreateApiTokenInput = z.input<typeof createApiTokenSchema>;

export const createShareSchema = z.object({ notes: z.boolean().default(false) });
export type CreateShareInput = z.input<typeof createShareSchema>;

const coverPositionSchema = z.number().int().min(0).max(100);

/** A cover from a photo the trip already has: a Google photo of its places, or one of its Immich album. */
export const setCoverSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('google'), photoName: photoNameSchema, position: coverPositionSchema.optional() }),
  z.object({ kind: z.literal('immich'), assetId: idSchema, position: coverPositionSchema.optional() }),
]);
export type SetCoverInput = z.input<typeof setCoverSchema>;

export const coverPositionInputSchema = z.object({ position: coverPositionSchema });

/** One trip links at most this many photos; far more than a trip's album usually holds. */
export const MAX_TRIP_PHOTOS = 5000;

export const savePhotosSchema = z
  .object({
    /** Null unlinks the album (and so needs an empty list). */
    albumId: idSchema.nullable(),
    /** `hidden` left out keeps what the photo had (a new one is shown). */
    assignments: z.array(z.object({ assetId: idSchema, itemId: idSchema, hidden: z.boolean().optional() })).max(MAX_TRIP_PHOTOS),
  })
  .superRefine((value, ctx) => {
    if (value.albumId === null && value.assignments.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['albumId'], message: 'Zuordnungen brauchen ein Album' });
    }
    if (new Set(value.assignments.map((a) => a.assetId)).size !== value.assignments.length) {
      ctx.addIssue({ code: 'custom', path: ['assignments'], message: 'Jedes Foto gehört zu höchstens einem Ort' });
    }
  });
export type SavePhotosInput = z.infer<typeof savePhotosSchema>;

/** Hides assigned photos from the presentation and the public link, or shows them again. */
export const hidePhotosSchema = z.object({
  photoIds: z.array(idSchema).min(1).max(MAX_TRIP_PHOTOS),
  hidden: z.boolean(),
});
export type HidePhotosInput = z.infer<typeof hidePhotosSchema>;

export const autocompleteQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  session: z.string().uuid().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  /** "regions" restricts suggestions to cities, countries and areas (trip destinations). */
  scope: z.enum(['all', 'regions']).default('all'),
});

export const recommendationQuerySchema = z.object({
  category: z.enum(RECOMMENDATION_CATEGORIES).default('attractions'),
});

// ------------------------------------------------------------ activity

/** Characters of a Google encoded polyline (ASCII 63–126). */
const polylineSchema = z
  .string()
  .min(4)
  .max(MAX_POLYLINE_LENGTH)
  .regex(/^[?-~]+$/, 'Ungültige Linie');
const meters = z.number().finite().min(0).max(50_000_000);
const seconds = z
  .number()
  .int()
  .min(0)
  .max(30 * 24 * 3600);

/**
 * A way drawn on the map, read from a GPX file or a length typed for a leg: for a leg (fromId and
 * toId, its two ends) or a day (date). Without a line the length is required.
 */
export const createTrackSchema = z
  .object({
    fromId: idSchema.optional(),
    toId: idSchema.optional(),
    date: isoDateSchema.optional(),
    kind: z.enum(MOVE_KINDS),
    source: z.enum(['manual', 'drawn', 'gpx']),
    name: shortText(200).optional(),
    polyline: polylineSchema.optional(),
    distanceMeters: meters.optional(),
    durationSeconds: seconds.nullable().optional(),
    startAt: localDateTimeSchema.nullable().optional(),
    endAt: localDateTimeSchema.nullable().optional(),
  })
  .refine((v) => (v.fromId === undefined) === (v.toId === undefined), {
    message: 'Eine Strecke braucht Start und Ziel',
    path: ['toId'],
  })
  .refine((v) => (v.fromId !== undefined) !== (v.date !== undefined), {
    message: 'Entweder eine Strecke oder ein Tag',
    path: ['date'],
  })
  .refine((v) => v.polyline !== undefined || v.distanceMeters !== undefined, {
    message: 'Linie oder Länge fehlt',
    path: ['distanceMeters'],
  })
  .refine((v) => (v.source === 'manual') === (v.polyline === undefined), {
    message: 'Nur eine von Hand eingetragene Länge kommt ohne Linie',
    path: ['polyline'],
  });
export type CreateTrackInput = z.infer<typeof createTrackSchema>;

/** The lines to plan a leg by public transport on; null goes back to the automatic connection. */
export const legLinesSchema = z.object({
  fromId: idSchema,
  toId: idSchema,
  lineIds: z.array(z.string().min(1).max(40)).min(1).max(MAX_LEG_LINES).nullable(),
});
export type LegLinesInput = z.infer<typeof legLinesSchema>;

/** A day's numbers typed by hand; null clears one. */
export const dayMetricsSchema = z
  .object({
    steps: z.number().int().min(0).max(200_000).nullable(),
    distanceMeters: z.number().finite().min(0).max(1_000_000).nullable(),
    sleepStart: localDateTimeSchema.nullable(),
    sleepEnd: localDateTimeSchema.nullable(),
  })
  .partial();
export type DayMetricsInput = z.infer<typeof dayMetricsSchema>;

const importedTimes = { startAt: localDateTimeSchema, endAt: localDateTimeSchema };

/** What the browser read from export files (see ImportPayload). */
export const importSchema = z.object({
  source: z.enum(['samsung', 'fit', 'timeline']),
  days: z
    .array(
      z.object({
        date: isoDateSchema,
        steps: z.number().int().min(0).max(200_000).optional(),
        distanceMeters: z.number().finite().min(0).max(1_000_000).optional(),
        sleepStart: localDateTimeSchema.optional(),
        sleepEnd: localDateTimeSchema.optional(),
      }),
    )
    .max(MAX_IMPORT_DAYS),
  tracks: z
    .array(
      z.object({
        date: isoDateSchema,
        kind: z.enum(MOVE_KINDS),
        polyline: polylineSchema,
        distanceMeters: meters,
        durationSeconds: seconds.nullable(),
        startAt: localDateTimeSchema.nullable(),
        endAt: localDateTimeSchema.nullable(),
      }),
    )
    .max(MAX_IMPORT_TRACKS),
  visits: z
    .array(
      z.object({
        date: isoDateSchema,
        name: shortText(200),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        placeId: placeIdSchema.nullable(),
        ...importedTimes,
      }),
    )
    .max(MAX_IMPORT_VISITS),
});
export type ImportInput = z.infer<typeof importSchema>;
