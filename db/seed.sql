-- Small synthetic catalog for local development only. Run after migrations.
-- No real YouTube IDs or audio are included in these rows.
WITH names AS (
  SELECT ARRAY[
    'Mira Sol','North Arcade','June Harbor','Olive Sunday','Paper Atlas',
    'Low Season','Cedar Bloom','Echo Valley','Satin Moon','The Soft Hours',
    'Honey Static','Blue Fern','Quiet Cinema','Golden Thread','Daydream Club',
    'Milo Winters','Afterglow Dept.','Fern & Fable','Cloud Index','Velvet Coast',
    'Sunday Shapes','Lumen Park','Wildflower Radio','Slow Motion','Orchid Eyes',
    'Westward Bloom','Honeywater','Glass Orchard','Amber Rooms','Little Comet',
    'Moss Library','Electric June','Soft Animal','Silver Weekend','Maple Arcade',
    'Summer Fiction','New Familiar','Kindred Waves','Rosewood Club','Quietly Yours',
    'Golden Static','Lakehouse Kids','Mellow Atlas','Moon Hotel','Apricot Sky',
    'Sunday Elsewhere','Neon Meadow','The Blue Between','Warm Reception','Open Window'
  ]::text[] AS artists
), inserted_artists AS (
  INSERT INTO artists (name, yt_channel_id)
  SELECT a.name, 'pulse_demo_artist_' || a.n
  FROM names
  CROSS JOIN LATERAL unnest(names.artists) WITH ORDINALITY AS a(name, n)
  ON CONFLICT (yt_channel_id) DO UPDATE SET name = EXCLUDED.name
  RETURNING id, yt_channel_id
)
INSERT INTO tracks (yt_video_id, title, artist_id, duration_sec, thumbnail_url, genre, mood, language, tags, view_count)
SELECT
  'pulse_demo_' || n,
  (ARRAY['Slow Motion','Afterglow','Open Window','Soft Landing','Blue Hour','Almost Home','Golden','Between Us','Daylight','On Repeat'])[(n - 1) % 10 + 1] || ' (' || lpad(n::text, 3, '0') || ')',
  a.id,
  150 + (n * 37 % 170),
  NULL,
  (ARRAY['indie pop','lofi','ambient','alt rock','soul','jazz hop'])[(n - 1) % 6 + 1],
  (ARRAY['calm','hopeful','dreamy','focused','warm'])[(n - 1) % 5 + 1],
  'en',
  ARRAY['demo','pulse'],
  10000 + n * 71
FROM generate_series(1, 500) AS n
JOIN inserted_artists a ON a.yt_channel_id = 'pulse_demo_artist_' || (((n - 1) % 50) + 1)
ON CONFLICT (yt_video_id) DO UPDATE SET
  title = EXCLUDED.title,
  artist_id = EXCLUDED.artist_id,
  genre = EXCLUDED.genre,
  mood = EXCLUDED.mood,
  tags = EXCLUDED.tags;

INSERT INTO playlists (user_id, name, kind, is_auto)
SELECT id, 'Pulse Demo Mix', 'user', false FROM users WHERE anon_id = 'pulse-demo'
AND NOT EXISTS (SELECT 1 FROM playlists WHERE name = 'Pulse Demo Mix' AND user_id = (SELECT id FROM users WHERE anon_id = 'pulse-demo'));

INSERT INTO playlist_tracks (playlist_id, track_id, position)
SELECT p.id, t.id, row_number() OVER (ORDER BY t.yt_video_id)::integer - 1
FROM playlists p
JOIN tracks t ON t.yt_video_id LIKE 'pulse_demo_%'
WHERE p.name = 'Pulse Demo Mix' AND p.user_id = (SELECT id FROM users WHERE anon_id = 'pulse-demo')
  AND t.yt_video_id IN ('pulse_demo_1','pulse_demo_2','pulse_demo_3','pulse_demo_4','pulse_demo_5','pulse_demo_6')
ON CONFLICT (playlist_id, track_id) DO NOTHING;
