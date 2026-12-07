# Pulse database

Migrations target Neon Postgres and are written to be safe to re-run. For schema
changes, use the **direct/unpooled** connection string so session-level migration
behavior is reliable. Keep the pooled `DATABASE_URL` for application requests.

```bash
psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f db/migrations/001_initial_schema.sql
psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f db/migrations/002_event_deduplication.sql
psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f db/migrations/003_profiles_and_preferences.sql
psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f db/migrations/004_collaborative_recommendations.sql
psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f db/migrations/005_music_taste_and_metadata.sql
psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f db/seed.sql
```

The seed file creates 50 clearly labeled demo artists and 500 synthetic catalog
rows. Their `pulse_demo_` IDs are placeholders; they do not point to playable
YouTube videos. Do not use this catalog as production data.

The schema enables `pg_trgm`, `fuzzystrmatch`, `unaccent`, and `vector`. The
current vector index uses the pgvector HNSW cosine operator class.
