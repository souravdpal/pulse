# Pulse

Pulse is a responsive music discovery and listening app built with Next.js. It
combines YouTube Music search, a persistent in-app player, personal playlists,
listening history, recommendations, lyrics, and optional AI-generated mixes.

## What it does

- Search and rank tracks from YouTube Music.
- Play tracks, keep a queue scoped to the selected playlist, and continue
  playback during client-side navigation.
- Save playlists, liked tracks, and listening history when the database is
  configured.
- Show recommendations based on the app's catalog and listening data.
- Generate playlists from a prompt using Neon AI Gateway or a Gemini API key.
- Fetch lyrics through the Python lyrics function.

Playback is maintained across app routes. A browser refresh, closing the tab, or
the operating system suspending the browser can still interrupt playback.

## Tech stack

- Next.js 16, React, and TypeScript
- Neon Postgres and Neon Managed Auth for persistent data and accounts
- Vercel Python functions for YouTube Music search and lyrics
- Python 3.12, `ytmusicapi`, `rapidfuzz`, and `syncedlyrics`

## Requirements

- Node.js and npm
- Python 3.12 for the Vercel Python functions or direct use of the finder
- A Neon project for accounts, saved data, and database-backed recommendations
- An AI provider only if you want to generate AI playlists

## Run locally

Install the JavaScript dependencies and start the local Vercel runtime:

```bash
npm install
npm run dev
```

Open [http://localhost:3001](http://localhost:3001). The `dev` script runs
`vercel dev --local --yes`, which serves the Next.js app and the Python
functions from `api/`. Vercel installs the Python dependencies from
`requirements.txt`; `.python-version` selects Python 3.12.

`npm run dev:next` starts Next.js alone. Python endpoints such as search and
lyrics are not available with that command.

To run the YouTube Music finder directly, install its dependencies in a virtual
environment:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python python/yt_finder.py --query "song title"
```

The finder can also be run as a module:

```bash
python -m python.yt_finder "song title"
```

## Configuration

Create `.env.local` at the repository root and add only the settings for the
services you want to use. Never commit real credentials.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon Postgres connection string. Use the pooled connection string for app traffic. |
| `NEON_AUTH_BASE_URL` | Neon Managed Auth URL for this branch. |
| `NEON_AUTH_COOKIE_SECRET` | Private random secret of at least 32 characters. |
| `NEXT_PUBLIC_NEON_AUTH_READY` | Set to `true` only after Neon Auth is configured. |
| `NEON_AI_GATEWAY_BASE_URL` and `NEON_AI_GATEWAY_TOKEN` | Optional Neon AI Gateway credentials for AI playlists. |
| `GEMINI_API_KEY` | Alternative server-side Gemini credential for AI features. |
| `PULSE_AI_MODEL` | Optional model override; defaults to `gemini-3-flash` for the Neon AI Gateway. |

Database-backed saves, account sync, and recommendations require a configured
database. Sign-in requires Neon Auth. The app can still be explored without
those services, but persistent features will be limited. AI playlist generation
requires either the Neon AI Gateway variables or a Gemini API key; regular
recommendation shelves do not call an AI provider.

The repository's `neon.ts` declares Neon Auth and AI Gateway for Neon branches.
AI Gateway usage may require prepaid credits.

## Database setup

Apply the SQL migrations to the target Neon database in order, using the Neon
SQL Editor or your preferred Postgres client:

1. `db/migrations/001_initial_schema.sql`
2. `db/migrations/002_event_deduplication.sql`
3. `db/migrations/003_profiles_and_preferences.sql`
4. `db/migrations/004_collaborative_recommendations.sql`

The optional `db/seed.sql` inserts synthetic development data. It is not
required for production and its sample tracks are not playable audio.

## Python API

The `api/` directory contains Vercel Python functions:

- `GET /api/yt_finder?query=...` searches YouTube Music. The app requests ranked
  results with `ranked=1`.
- `GET /api/lyrics?title=...&artist=...` looks up lyrics.

The finder uses the public YouTube Music interface through `ytmusicapi`; it
does not require a YouTube Data API key. Search and lyrics depend on their
upstream providers and can be temporarily unavailable.

## Deploy to Vercel

Import the repository into [Vercel](https://vercel.com/new) from the project
root. Vercel detects the Next.js app and builds the Python functions using the
root `requirements.txt` and `.python-version`.

Before deploying:

1. Create or select the Neon project and apply all four migrations in order.
2. Configure Neon Auth for the branch if account sign-in is needed.
3. Add the required variables in Vercel's Environment Variables settings for
   each environment you use:
   - Always add `DATABASE_URL` for persistent accounts, playlists, and
     database-backed recommendations.
   - For sign-in, add `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, and
     `NEXT_PUBLIC_NEON_AUTH_READY=true`.
   - For AI playlist generation, add either both Neon AI Gateway variables or
     `GEMINI_API_KEY`.
4. Do not set `PYTHON_API_BASE_URL` on Vercel. The app uses Vercel's deployment
   URL to call its own Python functions.
5. Run the checks below, deploy, and verify search, playback, sign-in (if
   enabled), playlist saving, and recommendations.

Vercel and Neon service limits and charges are separate. Check the current plan
limits and any AI provider costs before enabling those services.

## Checks

Run these before opening a pull request or deploying:

```bash
npm run lint
npm run build
git diff --check
```
