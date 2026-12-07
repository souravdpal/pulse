-- Link app profiles to Neon Auth and persist per-profile listening preferences.
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_user_id text;
CREATE UNIQUE INDEX IF NOT EXISTS users_auth_user_id_unique
  ON users (auth_user_id) WHERE auth_user_id IS NOT NULL;

ALTER TABLE tracks ADD COLUMN IF NOT EXISTS is_explicit boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS user_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  autoplay boolean NOT NULL DEFAULT false,
  allow_long_mixes boolean NOT NULL DEFAULT false,
  show_explicit boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO genre_graph (src, dst, weight) VALUES
  ('lofi','chill',0.9), ('chill','lofi',0.9),
  ('lofi','study',0.85), ('study','lofi',0.85),
  ('lofi','bollywood lofi',0.9), ('bollywood lofi','lofi',0.9),
  ('bollywood lofi','slowed reverb',0.8), ('slowed reverb','bollywood lofi',0.8),
  ('chill','study',0.75), ('study','chill',0.75)
ON CONFLICT (src, dst) DO UPDATE SET weight = GREATEST(genre_graph.weight, EXCLUDED.weight);
