-- Pulse core schema. Run with DATABASE_URL_UNPOOLED (direct Neon connection).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS fuzzystrmatch;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  anon_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_identity_present CHECK (email IS NOT NULL OR anon_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS artists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  name_norm text NOT NULL DEFAULT '',
  yt_channel_id text UNIQUE,
  image_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS artists_name_trgm ON artists USING gin (name_norm gin_trgm_ops);

CREATE TABLE IF NOT EXISTS tracks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  yt_video_id text UNIQUE NOT NULL,
  title text NOT NULL,
  title_norm text NOT NULL DEFAULT '',
  artist_id uuid REFERENCES artists(id) ON DELETE SET NULL,
  duration_sec integer CHECK (duration_sec IS NULL OR duration_sec >= 0),
  thumbnail_url text,
  genre text,
  mood text,
  language text,
  tags text[] NOT NULL DEFAULT '{}',
  published_at timestamptz,
  view_count bigint CHECK (view_count IS NULL OR view_count >= 0),
  is_playable boolean NOT NULL DEFAULT true,
  playback_failures integer NOT NULL DEFAULT 0 CHECK (playback_failures >= 0),
  search_doc tsvector NOT NULL DEFAULT ''::tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tracks_title_trgm ON tracks USING gin (title_norm gin_trgm_ops);
CREATE INDEX IF NOT EXISTS tracks_tags_gin ON tracks USING gin (tags);
CREATE INDEX IF NOT EXISTS tracks_fts ON tracks USING gin (search_doc);
CREATE INDEX IF NOT EXISTS tracks_artist ON tracks (artist_id);
CREATE INDEX IF NOT EXISTS tracks_genre ON tracks (genre);

CREATE OR REPLACE FUNCTION pulse_normalize_artist() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.name_norm := lower(regexp_replace(unaccent(coalesce(NEW.name, '')), '[^[:alnum:]]+', ' ', 'g'));
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS artists_normalize_name ON artists;
CREATE TRIGGER artists_normalize_name BEFORE INSERT OR UPDATE OF name ON artists
FOR EACH ROW EXECUTE FUNCTION pulse_normalize_artist();

CREATE OR REPLACE FUNCTION pulse_normalize_track() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.title_norm := lower(regexp_replace(unaccent(coalesce(NEW.title, '')), '[^[:alnum:]]+', ' ', 'g'));
  NEW.search_doc := to_tsvector('simple', unaccent(coalesce(NEW.title, '') || ' ' || array_to_string(NEW.tags, ' ')));
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS tracks_normalize_title ON tracks;
CREATE TRIGGER tracks_normalize_title BEFORE INSERT OR UPDATE OF title, tags ON tracks
FOR EACH ROW EXECUTE FUNCTION pulse_normalize_track();

CREATE TABLE IF NOT EXISTS genre_graph (
  src text NOT NULL,
  dst text NOT NULL,
  weight real NOT NULL DEFAULT 1 CHECK (weight >= 0),
  PRIMARY KEY (src, dst),
  CHECK (src <> dst)
);

CREATE TABLE IF NOT EXISTS playlists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_auto boolean NOT NULL DEFAULT false,
  kind text NOT NULL DEFAULT 'user' CHECK (kind IN ('user','daily_mix','artist_mix','search_mix','discover_weekly','mood_mix')),
  cover_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS playlists_user_updated ON playlists (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (playlist_id, track_id),
  UNIQUE (playlist_id, position)
);

CREATE TABLE IF NOT EXISTS likes (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id)
);

CREATE TABLE IF NOT EXISTS playback_state (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  track_id uuid REFERENCES tracks(id) ON DELETE SET NULL,
  position_sec real NOT NULL DEFAULT 0 CHECK (position_sec >= 0),
  queue jsonb NOT NULL DEFAULT '[]'::jsonb,
  queue_index integer NOT NULL DEFAULT 0 CHECK (queue_index >= 0),
  volume real NOT NULL DEFAULT 0.8 CHECK (volume BETWEEN 0 AND 1),
  repeat text NOT NULL DEFAULT 'off' CHECK (repeat IN ('off','all','one')),
  shuffle boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS track_progress (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position_sec real NOT NULL DEFAULT 0 CHECK (position_sec >= 0),
  duration_sec real CHECK (duration_sec IS NULL OR duration_sec >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id)
);

CREATE TABLE IF NOT EXISTS events (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  track_id uuid REFERENCES tracks(id) ON DELETE SET NULL,
  artist_id uuid REFERENCES artists(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('play_start','play_progress','play_complete','skip','seek','like','unlike','add_playlist','search','search_click','impression','replay','playback_error')),
  listened_sec real,
  duration_sec real,
  position_sec real,
  context text,
  query text,
  hour smallint CHECK (hour BETWEEN 0 AND 23),
  dow smallint CHECK (dow BETWEEN 0 AND 6),
  device text,
  result_rank integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_user_time ON events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS events_track ON events (track_id);
CREATE INDEX IF NOT EXISTS events_session_time ON events (session_id, created_at);

CREATE TABLE IF NOT EXISTS user_artist_affinity (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id uuid NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  score real NOT NULL DEFAULT 0,
  plays integer NOT NULL DEFAULT 0,
  completes integer NOT NULL DEFAULT 0,
  skips integer NOT NULL DEFAULT 0,
  last_played timestamptz,
  PRIMARY KEY (user_id, artist_id)
);
CREATE TABLE IF NOT EXISTS user_genre_affinity (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  genre text NOT NULL,
  score real NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, genre)
);
CREATE TABLE IF NOT EXISTS user_track_stats (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  plays integer NOT NULL DEFAULT 0,
  completes integer NOT NULL DEFAULT 0,
  skips integer NOT NULL DEFAULT 0,
  last_played timestamptz,
  score real NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, track_id)
);
CREATE TABLE IF NOT EXISTS user_time_profile (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dow smallint NOT NULL CHECK (dow BETWEEN 0 AND 6),
  hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  genre text NOT NULL,
  score real NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, dow, hour, genre)
);
CREATE TABLE IF NOT EXISTS track_cooccurrence (
  a uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  b uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  weight real NOT NULL DEFAULT 0 CHECK (weight >= 0),
  PRIMARY KEY (a, b),
  CHECK (a <> b)
);

CREATE TABLE IF NOT EXISTS user_taste_vec (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vec vector(32) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS track_vec (
  track_id uuid PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  vec vector(32) NOT NULL
);
CREATE INDEX IF NOT EXISTS track_vec_cosine ON track_vec USING hnsw (vec vector_cosine_ops);

CREATE TABLE IF NOT EXISTS recommendation_cache (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode text NOT NULL,
  payload jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, mode)
);
CREATE INDEX IF NOT EXISTS recommendation_cache_expiry ON recommendation_cache (expires_at);
CREATE TABLE IF NOT EXISTS search_cache (
  query_norm text PRIMARY KEY,
  payload jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS search_aliases (
  term text NOT NULL,
  alt text NOT NULL,
  PRIMARY KEY (term, alt)
);
CREATE INDEX IF NOT EXISTS search_aliases_alt_trgm ON search_aliases USING gin (alt gin_trgm_ops);

-- Common spellings and genre adjacency seed data.
INSERT INTO search_aliases (term, alt) VALUES
  ('pyar','pyaar'), ('pyaar','pyar'), ('tum','toom'), ('toom','tum'),
  ('lofi','lo-fi'), ('lo-fi','lofi'), ('ft','feat'), ('feat','ft')
ON CONFLICT DO NOTHING;
INSERT INTO genre_graph (src, dst, weight) VALUES
  ('lofi','chill',0.9), ('lofi','jazz hop',0.8), ('lofi','ambient',0.7),
  ('punjabi','hip-hop',0.8), ('punjabi','bhangra',0.9), ('rock','alt rock',0.9),
  ('rock','metal',0.65), ('pop','indie pop',0.75), ('jazz','soul',0.8)
ON CONFLICT DO NOTHING;
