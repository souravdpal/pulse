# Pulse Project Summary

This document is a code map for debugging and feature changes. [README.md](README.md) covers setup and deployment; this file explains **what owns which behavior** and **where to start** when a feature fails.

## 1. What Pulse is

Pulse is a Next.js 16/React 19 music client. Its main runtime has three parts:

1. **Web UI and API** - TypeScript code in `src/`
2. **Music and lyrics providers** - Python functions in `api/` and `python/`
3. **Persistent profile/catalog data** - Neon Postgres SQL in `db/`, accessed by server routes

Capacitor packages the web app for Android. The Android wrapper provides a native Media3 player, media session, and wake lock for direct-audio tracks.

## 2. High-level request and playback flows

### Search flow

`src/app/(main)/search/page.tsx`
→ `src/components/search/search-experience.tsx`
→ `GET /api/search`
→ `src/lib/youtube.ts`
→ `GET /api/yt_finder`
→ `api/yt_finder.py`
→ `python/yt_finder.py`

The search route optionally combines YouTube Music results with Apple Music metadata, applies personal affinity boosts, caches playable tracks/artists in Neon, and returns ranked tracks plus artist cards.

### Playback flow

`src/components/player-engine.tsx` creates `src/lib/player/HybridPlaybackProvider.ts`.

The hybrid provider chooses:

- Direct `audioUrl` + Android `NativePlayer` bridge → Android ExoPlayer
- Direct `audioUrl` in a browser → `HTMLAudioProvider`
- YouTube `ytId` → `YouTubeProvider` + the YouTube IFrame API

The global player state is in `src/lib/player/usePlayer.ts`. UI components call `playerActions` instead of starting audio providers directly.

### Listening data and recommendations flow

`PlayerEngine` and player actions call `src/lib/tracking/tracker.ts`.

Events are queued in the browser and sent to `/api/events`. The route validates/deduplicates events and updates:

- artist, genre, and tag affinity
- track statistics
- user taste vectors
- recommendation inputs

Home/discovery recommendations are produced by `/api/recommend`, using database affinity data and optional AI reranking.

### Account and persistence flow

Neon Managed Auth is handled by `src/lib/auth/*`, `/api/auth/[...path]`, and `src/components/auth-session-provider.tsx`. Anonymous users are identified with a cookie by `src/lib/anonymous-user.ts`; this lets catalog and preference APIs work without a signed-in account.

## 3. Page routes and owners

| Route | File | What it owns | Debug first |
| --- | --- | --- | --- |
| `/` | `src/app/(main)/page.tsx` | Home page composition | Mood shelf, AI studio, recommendation components |
| `/search` | `src/app/(main)/search/page.tsx` | Search page shell and Suspense fallback | `src/components/search/search-experience.tsx` |
| `/library` | `src/app/(main)/library/page.tsx` | Likes, recent tracks, playlists, discovery | `/api/library`, auth state, database tables |
| `/now-playing` | `src/app/(main)/now-playing/page.tsx` | Full player, seek controls, lyrics, radio | Player store, `PlayerEngine`, `/api/lyrics` |
| `/playlist/[id]` | `src/app/(main)/playlist/[id]/page.tsx` | Playlist detail route | `src/components/playlist-experience.tsx` |
| `/artist/[id]` | `src/app/(main)/artist/[id]/page.tsx` | Artist profile route | `src/components/artist-profile-experience.tsx` |
| `/account` | `src/app/(main)/account/page.tsx` | Account dashboard/settings | Auth session and `/api/profile`, `/api/settings` |
| `/auth/sign-in` | `src/app/auth/sign-in/page.tsx` | Sign-in UI | `authClient`, `/api/auth/*`, Neon Auth environment |
| `/auth/sign-up` | `src/app/auth/sign-up/page.tsx` | Sign-up UI | Same auth files as sign-in |
| `/legal` | `src/app/legal/page.tsx` | Legal/credits text | Static text and links |

The shared layout chain is:

- `src/app/layout.tsx`: root HTML, metadata, auth provider, persistent player, progress saver
- `src/app/(main)/layout.tsx`: applies `PulseShell`
- `src/components/pulse-shell.tsx`: sidebar, top search, profile, mobile navigation, player slot

## 4. Feature map

### Search and metadata

| Feature | Owning file(s) | What it does |
| --- | --- | --- |
| Search UI, filters, top result, artist cards | `src/components/search/search-experience.tsx` | Runs search requests and renders track/artist results |
| Browser search endpoint | `src/app/api/search/route.ts` | Validates queries, reads settings/taste, calls providers, caches and ranks results |
| YouTube search adapter | `src/lib/youtube.ts` | Calls the Python endpoint and normalizes external track/profile shapes |
| Python search HTTP function | `api/yt_finder.py` | Validates parameters and dispatches ranked, plain, mix, or artist-profile searches |
| Python search implementation | `python/yt_finder.py` | Uses `ytmusicapi`; performs ranking, dedupe, duration filtering, and explicit-content filtering |
| Apple Music metadata | `src/lib/music-metadata.ts` | Looks up Apple artist/track metadata and enriches search ranking |
| Music metadata endpoint | `src/app/api/music-metadata/route.ts` | Serves metadata or cache operations to client/UI code |
| Search normalization | `src/lib/youtube.ts`, `src/app/api/search/route.ts` | Normalizes names and maps the `The Weekend` alias to `The Weeknd` |

### Home, moods, and recommendations

| Feature | Owning file(s) | What it does |
| --- | --- | --- |
| Personalized recommendation shelves | `src/components/home-recommendations.tsx` | Fetches `/api/recommend`, renders shelf results and loading/error states |
| Recommendation engine | `src/app/api/recommend/route.ts` | Builds radio, cached home, artist/genre/tag/highly-rated/popular shelves |
| Mood shelf | `src/components/personalized-mood-shelf.tsx`, `src/lib/moods.ts` | Creates time/personality-based search suggestions |
| Moods endpoint | `src/app/api/moods/route.ts` | Supplies mood data derived from listening profile |
| Catalog artwork | `src/lib/music.ts` | Static catalog, track shape, and high-quality artwork URL helper |
| Artist URLs | `src/lib/artist-url.ts` | Builds links to artist search/profile views |

### Player

| Feature | Owning file(s) | What it does |
| --- | --- | --- |
| Global player state/actions | `src/lib/player/usePlayer.ts` | Queue, current track, position, repeat, shuffle, sleep timer, radio, and React subscriptions |
| Provider interface/events | `src/lib/player/PlaybackProvider.ts` | Shared provider contract and event names |
| Provider routing | `src/lib/player/HybridPlaybackProvider.ts` | Chooses native, direct HTML audio, or YouTube |
| Direct browser audio | `src/lib/player/HTMLAudioProvider.ts` | Loads and controls an `<audio>` element |
| YouTube iframe playback | `src/lib/player/YouTubeProvider.ts` | Lazy-loads YouTube IFrame API and controls playback |
| Direct URL resolution | `src/lib/audio/source.ts` | Validates HTTPS/HTTP media URLs and supports provider registration |
| Queue navigation | `src/lib/player/queue.ts` | Pure next/previous/repeat/shuffle calculations |
| Persistent player mount | `src/components/player-engine.tsx` | Mounts providers, media session, native transport, progress tracking, and sleep timer |
| Bottom/player controls | `src/components/player-bar.tsx`, `src/components/player-bar-slot.tsx` | Compact player UI and queue panel |
| Full player and lyrics | `src/app/(main)/now-playing/page.tsx` | Seek, repeat, shuffle, sleep, queue, rating, and lyric rendering |
| Lyrics HTTP endpoint | `/api/lyrics` is implemented by `api/lyrics.py` | Searches LRCLIB through `syncedlyrics`; returns plain or timestamped lyrics |
| Sleep timer | `src/components/sleep-timer-control.tsx` | UI for timer actions persisted by the player store |

### Library and playlists

| Feature | Owning file(s) | What it does |
| --- | --- | --- |
| Likes UI and API | `src/components/track-context-menu.tsx`, `src/components/track-rating.tsx`, `src/app/api/likes/route.ts` | Add/remove likes and expose liked tracks |
| Library page | `src/app/(main)/library/page.tsx` | Shows liked songs, recent plays, and playlists |
| Library aggregate endpoint | `src/app/api/library/route.ts` | Loads likes, recent events, and playlist summaries |
| Playlist sidebar | `src/components/playlist-sidebar.tsx` | Lists/links saved playlists |
| Playlist picker | `src/components/playlist-picker.tsx` | Creates playlists or adds a track to selected playlists |
| Playlist CRUD endpoints | `src/app/api/playlists/route.ts`, `src/app/api/playlists/[id]/route.ts` | Create/list and get/update/add/remove/delete playlist operations |
| Playlist detail UI | `src/components/playlist-experience.tsx` | Displays/plays playlist tracks and route actions |
| AI playlist studio | `src/components/ai-playlist-studio.tsx` | Prompt UI and candidate selection feedback |
| AI playlist endpoint | `src/app/api/playlists/ai/route.ts` | Converts a prompt into real available track IDs |
| Prompt parsing/diversity | `src/lib/playlists/prompt.ts` | Finds named artists and caps repetitive artists |
| AI provider fallback | `src/lib/gemini.ts` | Neon AI Gateway first, Gemini API fallback, deterministic fallback |
| Playlist change notifications | `src/lib/playlists/events.ts` | Dispatches same-tab playlist refresh events |

### Listening profile, ratings, and settings

| Feature | Owning file(s) | What it does |
| --- | --- | --- |
| Event collection | `src/lib/tracking/tracker.ts` | Builds session/device/time context and queues batches |
| Event ingestion | `src/app/api/events/route.ts` | Validates, deduplicates, and aggregates listening events |
| Listening progress | `src/components/progress-saver.tsx`, `src/app/api/progress/route.ts` | Saves/restores playback progress |
| Ratings/preferences | `src/components/track-rating.tsx`, `src/app/api/ratings/route.ts` | Stores love/less-like/dismiss feedback |
| Recommendation feedback | `src/app/api/recommendation-feedback/route.ts` | Records feedback about recommendation items |
| Settings API/UI | `src/app/api/settings/route.ts`, `src/components/account-dashboard.tsx` | Autoplay, long mixes, and explicit-content preferences |
| Profile API/UI | `src/app/api/profile/route.ts`, `src/components/account-dashboard.tsx` | Profile lookup and account deletion/reset operations |

### Authentication and account UI

| Feature | Owning file(s) | What it does |
| --- | --- | --- |
| Auth route proxy | `src/app/api/auth/[...path]/route.ts` | Forwards auth HTTP methods to Neon auth |
| Server auth setup | `src/lib/auth/server.ts` | Reads Neon auth URL/secret and creates server auth instance |
| Client auth setup | `src/lib/auth/client.ts` | Creates browser auth client |
| Auth state | `src/components/auth-session-provider.tsx` | Loads current user and broadcasts auth changes |
| Auth guards/setup status | `proxy.ts`, `src/lib/auth/setup-status.ts` | Protects `/account` and detects missing public auth setup |
| Account menu/sign-out | `src/components/user-menu.tsx`, `src/components/account-sign-out.tsx`, `src/components/auth-status.tsx` | Sidebar, account menu, and sign-out behavior |
| Anonymous persistence identity | `src/lib/anonymous-user.ts` | Maintains `anon_id` and ensures a database user row |

### Android wrapper

| Feature | Owning file(s) | What it does |
| --- | --- | --- |
| Capacitor app configuration | `capacitor.config.ts` | App ID, app name, web asset/base server configuration |
| JavaScript/native bridge | `android/app/src/main/java/com/pulse/app/MainActivity.java` | Exposes `NativePlayer`, notification permission, service commands, and state callbacks |
| Native queue/media session | `android/app/src/main/java/com/pulse/app/PulseMediaSessionService.kt` | ExoPlayer queue, Media3 session, foreground behavior, wake lock, headset disconnect pause |
| Android manifest/services | `android/app/src/main/AndroidManifest.xml` | Activities, permissions, service declaration |
| Android build settings | `android/app/build.gradle`, `android/build.gradle`, `android/settings.gradle`, `android/variables.gradle` | Gradle, SDK, dependencies, app build configuration |

The native bridge is used only for direct audio. YouTube playback remains inside the web iframe.

## 5. Database schema and migrations

Apply migrations with the direct/unpooled Neon URL in numeric order. Use migration 005 after migrations 001-004.

| Migration | Primary responsibility |
| --- | --- |
| `db/migrations/001_initial_schema.sql` | PostgreSQL extensions, users, artists, tracks, playlists, likes, playback progress, events, affinity/statistics, vectors, caches, search aliases |
| `db/migrations/002_event_deduplication.sql` | Adds unique `dedupe_key` support to events |
| `db/migrations/003_profiles_and_preferences.sql` | Links Neon auth users, adds explicit-content metadata, and user settings |
| `db/migrations/004_collaborative_recommendations.sql` | Collaborative-recommendation indexes/statistics support |
| `db/migrations/005_music_taste_and_metadata.sql` | Artist metadata, per-track preferences, tag affinity, metadata cache/rate limits |
| `db/seed.sql` | Synthetic demo catalog only; demo track IDs are not playable |

Important database areas:

- `users`, `artists`, `tracks`
- `likes`, `playlists`, `playlist_tracks`, `playback_state`, `track_progress`
- `events`, `user_track_stats`
- `user_artist_affinity`, `user_genre_affinity`, `user_tag_affinity`, `user_track_preferences`
- `user_time_profile`, `track_cooccurrence`, `user_taste_vec`, `track_vec`
- `recommendation_cache`, `search_cache`, `music_metadata_cache`

`src/lib/db.ts` creates a cached Neon SQL client and throws clearly when `DATABASE_URL` is absent.

## 6. Configuration and startup

| File | Purpose |
| --- | --- |
| `package.json` | Scripts and JavaScript dependencies |
| `scripts/dev.mjs` | Starts Vercel dev on port 3001 and Python functions |
| `next.config.ts` | Next/Cache Components/Turbopack configuration |
| `proxy.ts` | Protects `/account` when Neon auth is configured |
| `neon.ts` | Declares Neon Auth and AI Gateway and branch behavior |
| `capacitor.config.ts` | Android wrapper configuration |
| `vercel.json` | Vercel/Python routing/build settings |
| `requirements.txt` | Python dependencies |
| `.python-version` | Python runtime version |
| `eslint.config.mjs`, `tsconfig.json` | Lint and TypeScript configuration |
| `src/app/globals.css` | Application-wide visual styling |

Environment-sensitive behavior:

- No `DATABASE_URL`: local persistence returns empty/default values rather than the full saved library.
- No Neon Auth variables: auth routes and account proxy do not activate.
- No AI gateway/Gemini keys: `/api/playlists/ai` uses deterministic candidate selection.
- No Python runtime in `npm run dev:next`: `/api/yt_finder` and `/api/lyrics` will not be provided.
- On Vercel, `src/lib/youtube.ts` uses `VERCEL_URL`; locally it uses `PYTHON_API_BASE_URL` or `127.0.0.1:3001`.

## 7. Debugging by symptom

### Search returns no tracks

1. Check `GET /api/yt_finder` directly.
2. Check `python/yt_finder.py` and `ytmusicapi`/provider availability.
3. Check query validation in `src/app/api/search/route.ts`.
4. Check 11-character YouTube ID and 45-600 second filters.
5. Check show-explicit settings and database migration 005.

### Search is slow or unauthenticated

1. Confirm `DATABASE_URL` in server logs.
2. Check `/api/search` database settings queries.
3. Check Apple metadata requests in `src/lib/music-metadata.ts`.
4. Check the 8-second Python timeout in `src/lib/youtube.ts`.
5. A provider failure should degrade to notice text, but database caching failures are logged separately.

### A track does not play

1. Check whether the track has `audioUrl` or `ytId`.
2. Check `resolveAudioSource()` in `src/lib/audio/source.ts`.
3. For direct audio, inspect the browser `<audio>` error or Android native logs.
4. For YouTube, inspect `YouTubeProvider.ts` and YouTube IFrame API errors.
5. Check browser autoplay policy, network/CORS/format support, and whether the direct URL is authorized.

### Android playback fails or disappears

1. Check `NativePlayer` bridge calls in `MainActivity.java`.
2. Check notification permission and media playback foreground service declaration.
3. Check `PulseMediaSessionService.kt` ExoPlayer URL, queue JSON, and playback state.
4. Check `HybridPlaybackProvider.ts` native state routing.
5. Confirm direct URLs are HTTPS/HTTP and support Android/ExoPlayer playback.

### Likes, history, playlists, or settings fail

1. Confirm `DATABASE_URL` and migrations 001-005.
2. Confirm the anonymous or signed-in user is returned by `getAnonymousUser()`.
3. Inspect route logs for SQL errors.
4. Check event batching and `/api/events` before diagnosing stale recommendations.
5. Verify Neon auth linking in migration 003.

### Recommendations are stale or empty

1. Inspect recommendation cache rows for `mode='home-personal-v5'`.
2. Call `/api/recommend?fresh=1` for a cache-bypass home request.
3. Inspect affinity tables and track statistics.
4. Check explicit/long-mix settings.
5. Confirm tracks are marked playable and have valid 11-character IDs.

### AI playlists do not improve

1. Check `isAiConfigured()` in `src/lib/gemini.ts`.
2. Verify Neon gateway URL/token or Gemini keys.
3. Check model and timeout logs.
4. Confirm `/api/playlists/ai` received at least four fresh candidates.
5. The deterministic fallback can be correct even if AI returns no valid selection.

### Lyrics are missing

1. Call `/api/lyrics?title=...&artist=...`.
2. Check title/artist parameters and LRCLIB availability.
3. Check `syncedlyrics` dependency and Vercel Python logs.
4. Note that `api/lyrics.py` caches one process-level result for one hour in its private cache and also marks HTTP cache one hour.

## 8. Tests and checks

`tests/player.test.mjs` currently validates:

- queue next/previous/repeat/shuffle behavior
- direct URL audio source resolution
- custom audio source registration
- artist prompt recognition
- playlist prompt searches
- artist-capped playlist diversification

Run:

```bash
npm test
npm run lint
npm run build
git diff --check
```

There is also a Python finder test: `python/test_yt_finder.py`.

## 9. Files that should normally not be edited for features

- `node_modules/`, `.next/`, `android/app/build/`, `.gradle-home/` - generated/dependency/build state
- `android/app/src/main/assets/public/` - generated Capacitor web assets
- `tsconfig.tsbuildinfo`, `*.pyc` - generated caches

Use source files under `src/`, `api/`, `python/`, `db/`, and `android/app/src/main/` for implementation changes.
