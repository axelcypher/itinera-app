// Schema migrations, applied in order and recorded in schema_migrations. Never edit a released entry; append a new one.

export interface Migration {
  id: number;
  name: string;
  sql: string;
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
];
