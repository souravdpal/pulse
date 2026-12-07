"""Vercel Python function for YouTube Music search and ranking."""

from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit

from python.yt_finder import find_youtube_artist_profile, find_youtube_music_tracks, find_youtube_tracks


class handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        params = parse_qs(urlsplit(self.path).query)
        query = " ".join(params.get("query", [""])[0].split()).strip()
        artist_profile = params.get("type", [""])[0] == "artist-profile"
        try:
            limit = max(1, min(40, int(params.get("limit", ["20"])[0])))
        except (TypeError, ValueError):
            limit = 20
        if not artist_profile and (not query or len(query) > 120):
            self._send_json(400, {"error": {"code": "INVALID_QUERY", "message": "Enter a search of 1 to 120 characters."}})
            return
        try:
            if artist_profile:
                profile = find_youtube_artist_profile(params.get("artist_id", [""])[0])
                if profile is None:
                    self._send_json(404, {"error": {"code": "ARTIST_NOT_FOUND", "message": "This artist profile could not be found."}})
                    return
                self._send_json(200, profile, cache="no-store")
                return
            ranked = params.get("ranked", ["0"])[0] == "1"
            mixes = params.get("type", ["songs"])[0] == "mixes"
            show_explicit = params.get("explicit", ["0"])[0] == "1"
            results = (
                find_youtube_music_tracks(query, limit=limit, mixes=mixes, show_explicit=show_explicit)
                if ranked
                else find_youtube_tracks(query, limit=limit)
            )
        except Exception:
            self._send_json(502, {"error": {"code": "MUSIC_SEARCH_UNAVAILABLE", "message": "YouTube Music search is temporarily unavailable."}})
            return
        self._send_json(200, results, cache="no-store")

    def _send_json(self, status: int, payload: object, cache: str = "no-store") -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)
