-- Supports finding other profiles with positive listening signals for a seed track.
CREATE INDEX IF NOT EXISTS user_track_stats_track_score_idx
  ON user_track_stats (track_id, score DESC)
  INCLUDE (user_id, skips, plays);
