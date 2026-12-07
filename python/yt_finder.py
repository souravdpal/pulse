"""Rank music search results from the public YouTube Music catalogue."""

from __future__ import annotations

import logging
import re
import unicodedata
from difflib import SequenceMatcher
from typing import Any

import requests
from ytmusicapi import YTMusic

try:
    from rapidfuzz import fuzz
except ImportError:  # A lightweight fallback keeps local installs usable.
    fuzz = None

_LOGGER = logging.getLogger(__name__)
_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_LONG_QUERY = re.compile(r"\b(mix|playlist|live|compilation|full album|long version|1 hour|study session)\b", re.I)
_LONG_TITLE = re.compile(r"\b(mix|playlist|live|compilation|full album|1 hour|2 hours|study session|radio)\b", re.I)
_SPOKEN_WORD = re.compile(r"\b(podcast|audiobook|interview|talk show|commentary|episode|news report|storytime|guided meditation|affirmations|sleep sounds|rain sounds|white noise|sound effects|healing frequencies|breathing exercise)\b", re.I)
_TITLE_DECORATION = re.compile(r"\b(official (music )?video|official audio|lyrics? video|visuali[sz]er|lyric video|audio only|remaster(?:ed)?|4k|hd)\b", re.I)
_QUERY_STOP_WORDS = {"a", "an", "the", "by", "song", "songs", "music", "track", "tracks", "audio", "official", "please", "play"}
_DISCOVERY_WORDS = {"lofi", "chill", "ambient", "focus", "study", "workout", "relax", "party", "sad", "happy", "romantic", "rock", "pop", "jazz", "soul", "indie", "metal", "country", "classical", "punjabi", "hindi", "bollywood", "reggaeton", "afrobeats", "dance", "electronic", "rnb", "hip", "hop"}


class _TimeoutSession(requests.Session):
    """Apply a bounded timeout to ytmusicapi's HTTP requests."""

    def __init__(self, timeout_seconds: float) -> None:
        super().__init__()
        self.timeout_seconds = timeout_seconds

    def request(self, method: str, url: str, **kwargs: Any) -> requests.Response:
        kwargs.setdefault("timeout", self.timeout_seconds)
        return super().request(method, url, **kwargs)


def _normalize(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    ascii_text = "".join(char for char in decomposed if not unicodedata.combining(char))
    words = re.findall(r"[\w]+", ascii_text, flags=re.UNICODE)
    # Frequently mistyped when people search by voice or by artist name.
    words = ["weeknd" if word == "weekend" else word for word in words]
    return " ".join(words)


def _similarity(left: str, right: str) -> float:
    if not left or not right:
        return 0.0
    if fuzz is not None:
        return float(fuzz.token_set_ratio(left, right)) / 100.0
    return SequenceMatcher(None, left, right).ratio()


def _duration_seconds(value: Any) -> int | None:
    if isinstance(value, (int, float)):
        seconds = int(value)
        return seconds if 0 < seconds <= 24 * 60 * 60 else None
    if not isinstance(value, str) or not re.fullmatch(r"\d{1,3}:\d{2}(?::\d{2})?", value):
        return None
    parts = [int(part) for part in value.split(":")]
    total = 0
    for part in parts:
        total = total * 60 + part
    return total if 0 < total <= 24 * 60 * 60 else None


def _views_count(value: Any) -> int:
    if isinstance(value, (int, float)):
        return max(0, int(value))
    if not isinstance(value, str):
        return 0
    match = re.search(r"([\d,.]+)\s*([KMB])?", value, re.IGNORECASE)
    if not match:
        return 0
    amount = float(match.group(1).replace(",", ""))
    suffix = (match.group(2) or "").upper()
    return int(amount * {"": 1, "K": 1_000, "M": 1_000_000, "B": 1_000_000_000}[suffix])


def _artist_fields(value: Any) -> tuple[str, str]:
    if isinstance(value, str) and value.strip():
        return value.strip(), ""
    if not isinstance(value, list):
        return "Unknown artist", ""
    names: list[str] = []
    artist_id = ""
    for artist in value:
        if not isinstance(artist, dict):
            continue
        name = artist.get("name")
        if isinstance(name, str) and name.strip():
            names.append(name.strip())
        if not artist_id and isinstance(artist.get("id"), str):
            artist_id = artist["id"]
    return ", ".join(dict.fromkeys(names)) or "Unknown artist", artist_id


def _thumbnail(value: Any) -> str:
    if not isinstance(value, list):
        return ""
    images = [image for image in value if isinstance(image, dict) and isinstance(image.get("url"), str)]
    def resolution(image: dict[str, Any]) -> int:
        width = image.get("width") if isinstance(image.get("width"), int) else 0
        height = image.get("height") if isinstance(image.get("height"), int) else 0
        if width and height:
            return width * height
        match = re.search(r"[=/?]w(\d+)-h(\d+)", str(image.get("url") or ""))
        return int(match.group(1)) * int(match.group(2)) if match else 0
    if not images:
        return ""
    best = max(images, key=resolution)
    url = str(best["url"])
    return re.sub(r"=w\d+-h\d+[^?]*", "=w800-h800-l90-rj", url)


def _score_candidate(query: str, candidate: dict[str, Any], position: int, total: int) -> tuple[float, str]:
    title = str(candidate.get("title") or "")
    artist, _ = _artist_fields(candidate.get("artists"))
    normalized_query = _normalize(query)
    clean_title = _TITLE_DECORATION.sub(" ", title)
    normalized_title = _normalize(clean_title)
    normalized_artist = _normalize(artist)
    title_score = _similarity(normalized_query, normalized_title)
    artist_score = _similarity(normalized_query, normalized_artist)
    combined_score = _similarity(normalized_query, _normalize(f"{clean_title} {artist}"))
    query_words = {word for word in normalized_query.split() if word not in _QUERY_STOP_WORDS}
    title_words = set(normalized_title.split())
    artist_words = {word for word in normalized_artist.split() if word not in _QUERY_STOP_WORDS}
    combined_words = title_words | artist_words
    title_coverage = len(query_words & title_words) / len(query_words) if query_words else 0.0
    artist_coverage = len(query_words & artist_words) / len(query_words) if query_words else 0.0
    combined_coverage = len(query_words & combined_words) / len(query_words) if query_words else 0.0
    exact_title = bool(normalized_query and normalized_query == normalized_title)
    exact_artist = bool(query_words and query_words == artist_words)
    query_in_result = bool(normalized_query and (normalized_query in normalized_title or normalized_query in normalized_artist))
    words = set(normalized_query.split())
    discovery = bool(words) and words <= _DISCOVERY_WORDS.union(_QUERY_STOP_WORDS)

    if exact_title:
        return 100.0, "Exact title"
    if exact_artist:
        return 98.0, "Artist match"
    if query_words and query_words <= combined_words and title_coverage > 0 and artist_coverage > 0:
        return 96.0, "Title and artist match"
    if query_in_result and (title_coverage >= 0.5 or artist_coverage >= 0.8):
        return 91.0, "Strong title or artist match"
    if combined_coverage >= 0.8 and combined_score >= 0.62:
        return 84.0, "Strong match"
    if combined_coverage >= 0.65 and combined_score >= 0.68:
        return 73.0, "Likely match"
    if discovery and position < 12:
        return max(50.0, 68.0 - position * 1.5), "Related music"
    if combined_coverage >= 0.5 and max(title_score, artist_score, combined_score) >= 0.78:
        return 64.0, "Close match"
    return 0.0, ""


def _format_results(
    query: str,
    candidates: list[dict[str, Any]],
    limit: int,
    *,
    mixes: bool = False,
    show_explicit: bool = False,
    artist_catalog: bool = False,
) -> list[dict[str, Any]]:
    scored: list[tuple[float, int, dict[str, Any], str, str, str]] = []
    seen_ids: set[str] = set()
    seen_tracks: set[tuple[str, str]] = set()
    for position, candidate in enumerate(candidates):
        if not isinstance(candidate, dict):
            continue
        video_id = candidate.get("videoId")
        if not isinstance(video_id, str) or not _VIDEO_ID.fullmatch(video_id) or video_id in seen_ids:
            continue
        artist, artist_id = _artist_fields(candidate.get("artists"))
        title = str(candidate.get("title") or "").strip()
        if artist == "Unknown artist":
            author = candidate.get("author")
            if isinstance(author, str) and author.strip():
                artist = re.sub(r"\s*[-|]\s*(topic|vevo)$", "", author.strip(), flags=re.I)
            elif " - " in title:
                artist = title.split(" - ", 1)[0].strip() or artist
        duration_seconds = _duration_seconds(candidate.get("duration") or candidate.get("duration_seconds") or candidate.get("durationSeconds"))
        if bool(candidate.get("isExplicit")) and not show_explicit:
            continue
        if artist_catalog:
            pass
        elif mixes:
            if duration_seconds is not None and duration_seconds < 600 and not _LONG_TITLE.search(title):
                continue
        elif not _LONG_QUERY.search(query):
            if duration_seconds is None or duration_seconds < 45 or duration_seconds >= 600 or _LONG_TITLE.search(title) or _SPOKEN_WORD.search(title):
                continue
        if artist == "Unknown artist":
            continue
        key = (_normalize(title), _normalize(artist))
        if not title or key in seen_tracks:
            continue
        seen_ids.add(video_id)
        seen_tracks.add(key)
        score, reason = _score_candidate(query, candidate, position, len(candidates))
        if score < 50 and not artist_catalog:
            continue
        scored.append((score, position, candidate, artist, artist_id, reason))

    scored.sort(key=lambda item: (-item[0], item[1]))
    results: list[dict[str, Any]] = []
    for rank, (score, _position, candidate, artist, artist_id, reason) in enumerate(scored[:limit], start=1):
        video_id = str(candidate["videoId"])
        duration = candidate.get("duration")
        album = candidate.get("album")
        if isinstance(album, dict):
            album = album.get("name") or album.get("title")
        results.append({
            "id": video_id,
            "videoId": video_id,
            "title": str(candidate.get("title") or "Untitled"),
            "artist": artist,
            "artistId": artist_id,
            "album": str(album or "YouTube Music"),
            "duration": str(duration or ""),
            "durationSeconds": _duration_seconds(duration),
            "thumbnail": _thumbnail(candidate.get("thumbnails")),
            "views": _views_count(candidate.get("views")),
            "score": min(100.0, score),
            "rank": rank,
            "reason": reason,
            "explicit": bool(candidate.get("isExplicit")),
            "source": "music.youtube.com",
            "url": f"https://music.youtube.com/watch?v={video_id}",
        })
    return results


def find_youtube_music_tracks(
    query: str, limit: int = 15, timeout_seconds: float = 3.0, region: str = "US", *, mixes: bool = False, show_explicit: bool = False
) -> list[dict[str, Any]]:
    """Search songs on YouTube Music and return relevance-ranked display records."""
    cleaned = " ".join(str(query or "").split()).strip()
    if not cleaned:
        return []
    bounded = max(1, min(40, int(limit)))
    timeout = max(0.1, min(4.0, float(timeout_seconds)))
    try:
        ytmusic = YTMusic(
            requests_session=_TimeoutSession(timeout),
            language="en",
            location=(region or "US").upper()[:2],
        )
        candidates = ytmusic.search(cleaned, filter="videos" if mixes else "songs", limit=max(bounded + 8, 20), ignore_spelling=False)
    except (requests.RequestException, ValueError, KeyError, TypeError) as exc:
        _LOGGER.warning("YouTube Music search failed: %s", exc)
        return []
    return _format_results(cleaned, candidates, bounded, mixes=mixes, show_explicit=show_explicit)


def find_youtube_artist_profile(artist_id: str, timeout_seconds: float = 3.0) -> dict[str, Any] | None:
    """Fetch an artist's current songs and related artist profiles from YouTube Music."""
    channel_id = " ".join(str(artist_id or "").split()).strip()
    if not channel_id or len(channel_id) > 128:
        return None
    timeout = max(0.1, min(4.0, float(timeout_seconds)))
    try:
        ytmusic = YTMusic(requests_session=_TimeoutSession(timeout), language="en", location="US")
        profile = ytmusic.get_artist(channel_id)
        songs_section = profile.get("songs") or {}
        songs = songs_section.get("results") or []
        playlist_id = songs_section.get("browseId")
        if isinstance(playlist_id, str) and playlist_id:
            try:
                playlist = ytmusic.get_playlist(playlist_id, limit=None)
                full_tracks = playlist.get("tracks") or []
                if full_tracks:
                    songs = full_tracks
            except (requests.RequestException, ValueError, KeyError, TypeError):
                pass
        name = str(profile.get("name") or "Artist").strip()
        tracks = _format_results(name, songs, len(songs), show_explicit=False, artist_catalog=True)
        related = []
        for artist in (profile.get("related") or {}).get("results") or []:
            if not isinstance(artist, dict):
                continue
            browse_id = artist.get("browseId")
            title = str(artist.get("title") or artist.get("name") or "").strip()
            if not title or not isinstance(browse_id, str):
                continue
            related.append({
                "id": browse_id,
                "name": title,
                "thumbnail": _thumbnail(artist.get("thumbnails")),
                "subscribers": artist.get("subscribers"),
            })
        return {
            "artist": {
                "id": channel_id,
                "name": name,
                "thumbnail": _thumbnail(profile.get("thumbnails")),
                "description": str(profile.get("description") or ""),
                "monthlyListeners": str(profile.get("monthlyListeners") or ""),
            },
            "tracks": tracks,
            "relatedArtists": related[:12],
        }
    except (requests.RequestException, ValueError, KeyError, TypeError) as exc:
        _LOGGER.warning("YouTube Music artist lookup failed: %s", exc)
        return None


def find_youtube_tracks(query: str, limit: int = 15, timeout_seconds: float = 5.0) -> list[dict[str, str]]:
    """Compatibility wrapper for callers that only need a title and video ID."""
    return [{"title": result["title"], "id": result["id"]} for result in find_youtube_music_tracks(query, limit, timeout_seconds)]


def list_youtube_tracks(query: str, limit: int = 15, timeout_seconds: float = 5.0) -> list[dict[str, str]]:
    return find_youtube_tracks(query, limit, timeout_seconds)


def main(argv: list[str] | None = None) -> int:
    import argparse
    import json
    import sys

    parser = argparse.ArgumentParser(description="Search YouTube Music for songs")
    parser.add_argument("search", nargs="?", default="")
    parser.add_argument("--query", dest="query_option")
    parser.add_argument("--limit", type=int, default=15)
    parser.add_argument("--timeout", type=float, default=5.0)
    args = parser.parse_args(argv)
    query = args.query_option if args.query_option is not None else args.search
    results = find_youtube_music_tracks(query, args.limit, args.timeout)
    sys.stdout.write(json.dumps(results, ensure_ascii=False))
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
