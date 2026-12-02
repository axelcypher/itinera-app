// Schema migrations, applied in order and recorded in schema_migrations. Never edit a released entry; append a new one.

import { timeZoneAt } from '../trips/timezone';
import type { Db } from './database';

export interface Migration {
  id: number;
  name: string;
  sql: string;
  /** Data changes SQL cannot express, run after `sql` in the same transaction. */
  run?: (db: Db) => void;
}

export const migrations: Migration[] = [
  {
    id: 1,
    name: 'initial schema',
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,           -- sha256 of the cookie token
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX sessions_user ON sessions(user_id);

      CREATE TABLE trips (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        destination_name TEXT NOT NULL,
        destination_place_id TEXT,
        destination_lat REAL NOT NULL,
        destination_lng REAL NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        cover_photo_name TEXT,
        budget REAL,
        currency TEXT NOT NULL DEFAULT 'EUR',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX trips_owner ON trips(owner_id, start_date);

      CREATE TABLE sections (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('list', 'day', 'checklist')),
        title TEXT NOT NULL DEFAULT '',
        subtitle TEXT NOT NULL DEFAULT '',
        date TEXT,
        position INTEGER NOT NULL,
        travel_mode TEXT NOT NULL DEFAULT 'DRIVE' CHECK (travel_mode IN ('DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'))
      );
      CREATE INDEX sections_trip ON sections(trip_id, position);

      CREATE TABLE items (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('place', 'note', 'todo')),
        position INTEGER NOT NULL,
        text TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        start_time TEXT,
        end_time TEXT,
        checked INTEGER NOT NULL DEFAULT 0,
        place_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX items_section ON items(section_id, position);
      CREATE INDEX items_trip ON items(trip_id);

      CREATE TABLE reservations (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        confirmation_code TEXT NOT NULL DEFAULT '',
        start_at TEXT,
        end_at TEXT,
        place_json TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        cost REAL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX reservations_trip ON reservations(trip_id);

      CREATE TABLE expenses (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        amount REAL NOT NULL,
        category TEXT NOT NULL,
        date TEXT,
        item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX expenses_trip ON expenses(trip_id);

      CREATE TABLE attachments (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        reservation_id TEXT REFERENCES reservations(id) ON DELETE SET NULL,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        storage_key TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE INDEX attachments_trip ON attachments(trip_id);

      -- Upstream responses (place details, searches, routes) to keep Google API costs down.
      CREATE TABLE api_cache (
        cache_key TEXT PRIMARY KEY,
        data_json TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      );
    `,
  },
  {
    id: 2,
    name: 'soft-deleted items, foreign-key indexes',
    sql: `
      -- Deleted items stay for a while so "Rückgängig" can bring them back; housekeeping purges them.
      ALTER TABLE items ADD COLUMN deleted_at TEXT;
      CREATE INDEX items_deleted ON items(deleted_at) WHERE deleted_at IS NOT NULL;
      CREATE INDEX expenses_item ON expenses(item_id);
      CREATE INDEX attachments_reservation ON attachments(reservation_id);
    `,
  },
  {
    id: 3,
    name: 'travel mode per leg',
    sql: `
      -- Mode of the leg that starts at this item; NULL follows the day's mode.
      ALTER TABLE items ADD COLUMN leg_mode TEXT CHECK (leg_mode IN ('DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'));
    `,
  },
  {
    id: 4,
    name: 'leg mode bound to its target place',
    sql: `
      -- A leg mode is chosen for one pair of places; it applies only while leg_to follows the item.
      ALTER TABLE items ADD COLUMN leg_to TEXT;
      -- Modes from before this had no target; there are no real ones yet (development only).
      UPDATE items SET leg_mode = NULL;
    `,
  },
  {
    id: 5,
    name: 'trip time zone, calendar subscription',
    sql: `
      -- IANA zone of the destination (NULL: times are meant as written); existing trips: see run().
      ALTER TABLE trips ADD COLUMN time_zone TEXT;
      -- sha256 of the secret in the calendar subscription URL (calendar apps send no cookies).
      ALTER TABLE trips ADD COLUMN calendar_token_hash TEXT;
      CREATE UNIQUE INDEX trips_calendar_token ON trips(calendar_token_hash) WHERE calendar_token_hash IS NOT NULL;
    `,
    // Once, for the trips that existed before: later a NULL zone is the user's choice and stays.
    // It uses the app's zone lookup, so its result depends on the tz data of the release it ran in.
    run: (db) => {
      const trips = db.prepare('SELECT id, destination_lat AS lat, destination_lng AS lng FROM trips').all() as {
        id: string;
        lat: number;
        lng: number;
      }[];
      const set = db.prepare('UPDATE trips SET time_zone = ? WHERE id = ?');
      for (const trip of trips) set.run(timeZoneAt(trip.lat, trip.lng), trip.id);
    },
  },
  {
    id: 6,
    name: 'photos from the photo library',
    sql: `
      -- The Immich album the trip's photos come from.
      ALTER TABLE trips ADD COLUMN photo_album_id TEXT;
      -- A photo (Immich asset) assigned to a place; one place per photo and trip.
      CREATE TABLE item_photos (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        asset_id TEXT NOT NULL,
        taken_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (trip_id, asset_id)
      );
      CREATE INDEX item_photos_item ON item_photos(item_id);
    `,
  },
  {
    id: 7,
    name: 'public presentation link',
    sql: `
      -- sha256 of the secret in the public presentation link; share_notes: the link shows the places' notes.
      ALTER TABLE trips ADD COLUMN share_token_hash TEXT;
      ALTER TABLE trips ADD COLUMN share_notes INTEGER NOT NULL DEFAULT 0;
      CREATE UNIQUE INDEX trips_share_token ON trips(share_token_hash) WHERE share_token_hash IS NOT NULL;
    `,
  },
  {
    id: 8,
    name: 'saved places',
    sql: `
      -- The user's own list of places to visit one day, apart from any trip; each place once per user.
      CREATE TABLE saved_places (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        place_id TEXT NOT NULL,
        place_json TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE (owner_id, place_id)
      );
    `,
  },
  {
    id: 9,
    name: 'hidden photos',
    sql: `
      -- Left out of the presentation and the public link; still assigned, and shown to the owner.
      ALTER TABLE item_photos ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 10,
    name: 'places hidden on the map',
    sql: `
      -- A place left out of the map (a stopover far away), still part of the plan.
      ALTER TABLE items ADD COLUMN hidden_on_map INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 11,
    name: 'personal access tokens',
    sql: `
      -- Bearer tokens for the API and the MCP endpoint (AI assistants); only the sha256 of the secret is kept.
      CREATE TABLE api_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );
      CREATE INDEX api_tokens_user ON api_tokens(user_id);
    `,
  },
  {
    id: 12,
    name: 'travel time per leg',
    sql: `
      -- Travel time in minutes entered by hand for the leg that starts at this item (Google's Routes API
      -- has no transit in Japan, for one). Like leg_mode, it applies only while leg_minutes_to follows
      -- the item, and only while the leg still has the mode it was entered for (leg_minutes_mode).
      ALTER TABLE items ADD COLUMN leg_minutes INTEGER CHECK (leg_minutes BETWEEN 1 AND 5999);
      ALTER TABLE items ADD COLUMN leg_minutes_to TEXT;
      ALTER TABLE items ADD COLUMN leg_minutes_mode TEXT CHECK (leg_minutes_mode IN ('DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'));
    `,
  },
  {
    id: 13,
    name: 'chosen cover pictures',
    sql: `
      -- 'google': cover_photo_name (refreshed like every Google photo name); 'immich': cover_ref is an asset
      -- of the trip's album; 'upload': cover_ref is the storage key of the file, cover_type its image type.
      -- cover_photo_name stays with the other kinds, as the Google photo to fall back to.
      ALTER TABLE trips ADD COLUMN cover_kind TEXT NOT NULL DEFAULT 'google' CHECK (cover_kind IN ('google', 'immich', 'upload'));
      ALTER TABLE trips ADD COLUMN cover_ref TEXT;
      ALTER TABLE trips ADD COLUMN cover_type TEXT;
      -- Authors of the Google photo (JSON, as Google names them), credited next to the cover.
      ALTER TABLE trips ADD COLUMN cover_credit TEXT;
      -- Vertical focal point of the banner crop, 0 (top) to 100 (bottom).
      ALTER TABLE trips ADD COLUMN cover_position INTEGER NOT NULL DEFAULT 50;
    `,
  },
  {
    id: 14,
    name: 'sign-in through OpenID Connect',
    sql: `
      -- An account at an OpenID Connect provider (Authentik), known by the provider's issuer and the subject it
      -- names the person with: the e-mail address may change there, the subject does not.
      -- Accounts created this way have no password (password_hash holds a marker no password matches).
      -- email and username are what the provider called the person at the last sign-in, shown to tell which
      -- provider account is linked; they identify nothing.
      CREATE TABLE oidc_identities (
        issuer TEXT NOT NULL,
        subject TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        email TEXT,
        username TEXT,
        created_at TEXT NOT NULL,
        last_login_at TEXT NOT NULL,
        PRIMARY KEY (issuer, subject)
      );
      CREATE INDEX oidc_identities_user ON oidc_identities(user_id);
    `,
  },
  {
    id: 15,
    name: 'legs to and from the lodgings',
    sql: `
      -- A day starts at the lodging of the night before and ends at the one of the night after. The legs
      -- there (start_leg_*: from the lodging to the first place; end_leg_*: from the last place, or the
      -- lodging of the night before, to the lodging) take a mode and a travel time by hand like the legs
      -- between places (items.leg_mode, items.leg_minutes). Each applies only to the leg it was chosen
      -- for, named by its two ends (*_from, *_to: a reservation or item id), a time also only to its mode.
      ALTER TABLE sections ADD COLUMN start_leg_mode TEXT CHECK (start_leg_mode IN ('DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'));
      ALTER TABLE sections ADD COLUMN start_leg_from TEXT;
      ALTER TABLE sections ADD COLUMN start_leg_to TEXT;
      ALTER TABLE sections ADD COLUMN start_leg_minutes INTEGER CHECK (start_leg_minutes BETWEEN 1 AND 5999);
      ALTER TABLE sections ADD COLUMN start_leg_minutes_from TEXT;
      ALTER TABLE sections ADD COLUMN start_leg_minutes_to TEXT;
      ALTER TABLE sections ADD COLUMN start_leg_minutes_mode TEXT CHECK (start_leg_minutes_mode IN ('DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'));
      ALTER TABLE sections ADD COLUMN end_leg_mode TEXT CHECK (end_leg_mode IN ('DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'));
      ALTER TABLE sections ADD COLUMN end_leg_from TEXT;
      ALTER TABLE sections ADD COLUMN end_leg_to TEXT;
      ALTER TABLE sections ADD COLUMN end_leg_minutes INTEGER CHECK (end_leg_minutes BETWEEN 1 AND 5999);
      ALTER TABLE sections ADD COLUMN end_leg_minutes_from TEXT;
      ALTER TABLE sections ADD COLUMN end_leg_minutes_to TEXT;
      ALTER TABLE sections ADD COLUMN end_leg_minutes_mode TEXT CHECK (end_leg_minutes_mode IN ('DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'));
    `,
  },
  {
    id: 16,
    name: 'stages of a trip',
    sql: `
      -- A stage ("Etappe", e.g. Tokio) starts at the day that carries its name and runs until the next day
      -- that carries one, or to the trip's end; days are always in date order, so nothing else is needed.
      -- Only day sections have one; NULL: the day continues the stage before it (or belongs to none).
      ALTER TABLE sections ADD COLUMN stage_title TEXT CHECK (stage_title IS NULL OR (type = 'day' AND length(stage_title) BETWEEN 1 AND 80));
    `,
  },
  {
    id: 17,
    name: 'shared costs',
    sql: `
      -- A cost shared with others: split evenly among *_split_people (the user included), or *_split_share
      -- is the user's own part. Only that part counts towards the budget; at most one of the two is set, and a
      -- reservation without a cost has nothing to share.
      ALTER TABLE expenses ADD COLUMN split_people INTEGER CHECK (split_people BETWEEN 2 AND 99);
      ALTER TABLE expenses ADD COLUMN split_share REAL
        CHECK (split_share IS NULL OR (split_share >= 0 AND split_share <= amount AND split_people IS NULL));
      ALTER TABLE reservations ADD COLUMN cost_split_people INTEGER
        CHECK (cost_split_people IS NULL OR (cost_split_people BETWEEN 2 AND 99 AND cost IS NOT NULL));
      ALTER TABLE reservations ADD COLUMN cost_split_share REAL
        CHECK (cost_split_share IS NULL OR (cost IS NOT NULL AND cost_split_share >= 0 AND cost_split_share <= cost AND cost_split_people IS NULL));
    `,
  },
  {
    id: 18,
    name: 'ratings, ways, day numbers and stays',
    sql: `
      -- How a place was, in whole stars.
      ALTER TABLE items ADD COLUMN rating INTEGER CHECK (rating BETWEEN 1 AND 5);

      -- A way travelled. With from_id/to_id (a place's item id or a lodging's reservation id) it is a leg's
      -- own way and replaces the route's length (and line) wherever that leg is planned; without, it is a
      -- way of the day 'date' (imported from Google Maps Timeline, a GPX file of a hike). polyline is a
      -- Google encoded line, NULL for a length typed by hand. Times are local (YYYY-MM-DDTHH:mm).
      CREATE TABLE tracks (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        date TEXT,
        from_id TEXT,
        to_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('walk', 'run', 'bicycle', 'car', 'bus', 'train', 'subway', 'tram', 'ferry', 'flight', 'transit', 'other')),
        source TEXT NOT NULL CHECK (source IN ('manual', 'drawn', 'gpx', 'timeline')),
        name TEXT NOT NULL DEFAULT '',
        polyline TEXT,
        distance_meters REAL NOT NULL CHECK (distance_meters >= 0),
        duration_seconds INTEGER CHECK (duration_seconds >= 0),
        start_at TEXT,
        end_at TEXT,
        created_at TEXT NOT NULL,
        CHECK ((from_id IS NULL) = (to_id IS NULL)),
        CHECK ((from_id IS NULL) = (date IS NOT NULL)),
        CHECK (polyline IS NOT NULL OR source = 'manual')
      );
      -- One way per leg.
      CREATE UNIQUE INDEX tracks_leg ON tracks(trip_id, from_id, to_id) WHERE from_id IS NOT NULL;
      CREATE INDEX tracks_trip ON tracks(trip_id, date);

      -- A day's own numbers (steps, distance, the night starting that evening), one row per source (an
      -- export, or typed by hand): removing an import never takes another source's numbers with it. Read
      -- merged, field by field: typed values first, then the newest import.
      CREATE TABLE day_metrics (
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        steps INTEGER CHECK (steps >= 0),
        distance_meters REAL CHECK (distance_meters >= 0),
        sleep_start TEXT,
        sleep_end TEXT,
        source TEXT NOT NULL CHECK (source IN ('samsung', 'fit', 'manual')),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (trip_id, date, source)
      );

      -- Stays Google Maps Timeline recorded, linked to the plan's place where one matches; at_lodging: at
      -- one of the trip's lodgings (its nights are no activity).
      CREATE TABLE visits (
        id TEXT PRIMARY KEY,
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        name TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        place_id TEXT,
        item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
        at_lodging INTEGER NOT NULL DEFAULT 0 CHECK (at_lodging IN (0, 1)),
        start_at TEXT NOT NULL,
        end_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX visits_trip ON visits(trip_id, date);
      CREATE INDEX visits_item ON visits(item_id);
    `,
  },
  {
    id: 19,
    name: 'day colours, lines of recorded rides',
    sql: `
      -- A day's own colour (#rrggbb, lower case); NULL takes its stage's scheme or the palette.
      ALTER TABLE sections ADD COLUMN color TEXT
        CHECK (color IS NULL OR (type = 'day' AND color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'));
      -- On the day starting a stage: how the stage colours its days (shades of one colour, or matching ones).
      ALTER TABLE sections ADD COLUMN stage_scheme TEXT
        CHECK (stage_scheme IS NULL OR (stage_scheme IN ('shades', 'harmony') AND stage_title IS NOT NULL));
      -- A recorded ride on rails, assigned to the lines of a network of ours (Tokyo) at import: JSON.
      ALTER TABLE tracks ADD COLUMN lines_json TEXT;
    `,
  },
  {
    id: 20,
    name: 'lines chosen for legs',
    sql: `
      -- The lines a leg by public transport is planned on (Tokyo), chosen by hand: a JSON array of
      -- line ids. A leg is its two ends, places (item ids) or lodgings (reservation ids), like a leg's way.
      CREATE TABLE leg_lines (
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        from_id TEXT NOT NULL,
        to_id TEXT NOT NULL,
        line_ids_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (trip_id, from_id, to_id)
      );
    `,
  },
  {
    id: 21,
    name: 'read-only access tokens',
    sql: `
      -- A token that only reads (e.g. the owner's website showing the places visited): the request guard
      -- refuses its writing methods, and the MCP endpoint offers it only the reading tools.
      ALTER TABLE api_tokens ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0 CHECK (read_only IN (0, 1));
    `,
  },
  {
    id: 22,
    name: 'place kinds',
    sql: `
      -- How much a place weighs: a station passed through or changed at, an ordinary one, a highlight.
      -- Notes and todos stay 'normal'.
      ALTER TABLE items ADD COLUMN place_kind TEXT NOT NULL DEFAULT 'normal'
        CHECK (place_kind IN ('transit', 'normal', 'highlight'));
    `,
  },
  {
    id: 23,
    name: 'restaurants',
    sql: `
      -- A place marked as a restaurant (whatever its kind) and its food in stars by criterion. The stars
      -- stay when the mark goes, unseen, and count again when it comes back.
      ALTER TABLE items ADD COLUMN restaurant INTEGER NOT NULL DEFAULT 0 CHECK (restaurant IN (0, 1));
      ALTER TABLE items ADD COLUMN food_taste INTEGER CHECK (food_taste BETWEEN 1 AND 5);
      ALTER TABLE items ADD COLUMN food_service INTEGER CHECK (food_service BETWEEN 1 AND 5);
      ALTER TABLE items ADD COLUMN food_ambience INTEGER CHECK (food_ambience BETWEEN 1 AND 5);
      ALTER TABLE items ADD COLUMN food_value INTEGER CHECK (food_value BETWEEN 1 AND 5);
    `,
  },
  {
    id: 24,
    name: 'day weather',
    sql: `
      -- The weather of a trip's past days, kept so it stays when the weather service does not: the daily
      -- values at the day's spot (where it was spent), and whether they are final ('archive') or the
      -- service's provisional ones for the last days ('forecast').
      CREATE TABLE day_weather (
        trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        code INTEGER NOT NULL,
        temp_max REAL NOT NULL,
        temp_min REAL NOT NULL,
        precipitation REAL NOT NULL,
        sunshine_hours REAL NOT NULL,
        wind_max REAL NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('archive', 'forecast')),
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (trip_id, date)
      );
    `,
  },
  {
    id: 25,
    name: 'lodging stops',
    sql: `
      -- A place item that is a stop at one of the trip's lodgings during a day (a rest at the hotel): its
      -- place follows the booking's. When the booking goes, the stop stays as the place it was.
      ALTER TABLE items ADD COLUMN lodging_id TEXT REFERENCES reservations(id) ON DELETE SET NULL;
      CREATE INDEX items_lodging ON items(lodging_id) WHERE lodging_id IS NOT NULL;
    `,
  },
  {
    id: 26,
    name: 'no google ratings',
    sql: `
      -- Google's ratings and price level are no longer fetched (they cost the Enterprise rate, and the stars
      -- that count are the user's own): the stored places drop theirs, and cached lookups that still carry
      -- them lose them too (searches, arrays of places, are simply dropped: asked again when needed).
      UPDATE items SET place_json = json_set(place_json, '$.rating', json('null'), '$.ratingCount', json('null'))
        WHERE json_valid(place_json) AND json_type(place_json) = 'object';
      UPDATE reservations SET place_json = json_set(place_json, '$.rating', json('null'), '$.ratingCount', json('null'))
        WHERE json_valid(place_json) AND json_type(place_json) = 'object';
      UPDATE saved_places SET place_json = json_set(place_json, '$.rating', json('null'), '$.ratingCount', json('null'))
        WHERE json_valid(place_json) AND json_type(place_json) = 'object';
      UPDATE api_cache
        SET data_json = json_set(data_json, '$.rating', json('null'), '$.ratingCount', json('null'), '$.priceLevel', json('null'))
        WHERE cache_key LIKE 'details:%' AND json_valid(data_json) AND json_type(data_json) = 'object';
      DELETE FROM api_cache WHERE cache_key LIKE 'search:%';
    `,
  },
];
