ALTER TABLE artists ADD COLUMN IF NOT EXISTS musicbrainz_id text;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS apple_artist_id text;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS artists_musicbrainz_id_idx
  ON artists (musicbrainz_id) WHERE musicbrainz_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS artists_apple_artist_id_idx
  ON artists (apple_artist_id) WHERE apple_artist_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_track_preferences (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id uuid NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  rating smallint CHECK (rating BETWEEN 1 AND 5),
  dismissed boolean NOT NULL DEFAULT false,
  less_like boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS user_track_preferences_feedback_idx
  ON user_track_preferences (user_id, dismissed, less_like, rating);

CREATE TABLE IF NOT EXISTS user_tag_affinity (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tag text NOT NULL,
  score real NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, tag)
);
CREATE INDEX IF NOT EXISTS user_tag_affinity_score_idx
  ON user_tag_affinity (user_id, score DESC);

CREATE TABLE IF NOT EXISTS music_metadata_cache (
  provider text NOT NULL,
  cache_key text NOT NULL,
  payload jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (provider, cache_key)
);
CREATE INDEX IF NOT EXISTS music_metadata_cache_expiry_idx
  ON music_metadata_cache (expires_at);

-- A single shared slot prevents concurrent app instances from exceeding the
-- MusicBrainz average request rate. Busy callers skip enrichment and use cache.
CREATE TABLE IF NOT EXISTS music_metadata_rate_limits (
  provider text PRIMARY KEY,
  next_allowed_at timestamptz NOT NULL
);
