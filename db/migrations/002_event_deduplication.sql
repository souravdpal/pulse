-- Store a five-second client event bucket hash so retried beacons are idempotent.
ALTER TABLE events ADD COLUMN IF NOT EXISTS dedupe_key text;
CREATE UNIQUE INDEX IF NOT EXISTS events_dedupe_key ON events (dedupe_key) WHERE dedupe_key IS NOT NULL;
