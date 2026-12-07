"""Rank music search results from the public YouTube Music catalogue."""

from __future__ import annotations

import logging
import math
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
    return " ".join(re.findall(r"[\w]+", ascii_text, flags=re.UNICODE))


def _similarity(left: str, right: str) -> float:
    if not left or not right:
        return 0.0
    if fuzz is not None:
        return float(fuzz.token_set_ratio(left, right)) / 100.0
    return SequenceMatcher(None, left, right).ratio()


def _duration_seconds(value: Any) -> int | None:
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
    query_words = set(normalized_query.split())
    title_words = set(normalized_title.split())
    result_words = title_words | set(normalized_artist.split())
    title_overlap = len(query_words & title_words) / len(query_words) if query_words else 0.0
    token_overlap = len(query_words & result_words) / len(query_words) if query_words else 0.0
    exact_title = bool(normalized_query and normalized_query == normalized_title)
    exact_artist = bool(normalized_query and normalized_query == normalized_artist)
    phrase_match = bool(normalized_query and (normalized_query in normalized_title or normalized_query in normalized_artist))
    position_score = 1.0 - position / max(total, 1)
    views = _views_count(candidate.get("views"))
    popularity_score = min(1.0, math.log10(views + 10) / 9.0)
    score = 100.0 * (
        0.32 * title_score
        + 0.22 * combined_score
        + 0.20 * artist_score
        + 0.14 * title_overlap
        + 0.06 * token_overlap
        + 0.04 * position_score
        + 0.02 * popularity_score
    )
    if exact_title:
        score += 22
        reason = "Exact song title"
    elif phrase_match and title_overlap >= 0.75:
        score += 12
        reason = "Strong title match"
    elif exact_artist:
        score += 18
        reason = "Exact artist match"
    elif artist_score >= 0.78:
        reason = "Artist match"
    elif title_score >= 0.82:
        reason = "Title match"
    elif title_overlap >= 0.65 and token_overlap >= 0.7:
        reason = "Close title and artist match"
    else:
        reason = "Relevant YouTube Music result"
    return round(score, 2), reason


def _format_results(query: str, candidates: list[dict[str, Any]], limit: int, *, mixes: bool = False, show_explicit: bool = False) -> list[dict[str, Any]]:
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
        duration_seconds = _duration_seconds(candidate.get("duration"))
        if bool(candidate.get("isExplicit")) and not show_explicit:
            continue
        if mixes:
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
            "score": score,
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
