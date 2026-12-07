"""Fetch freely available plain or timestamped lyrics through syncedlyrics."""

from __future__ import annotations

import json
import re
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit

import syncedlyrics

_CACHE: dict[str, dict[str, object]] = {}


class handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        params = parse_qs(urlsplit(self.path).query)
        title = " ".join(params.get("title", [""])[0].split()).strip()[:180]
        artist = " ".join(params.get("artist", [""])[0].split()).strip()[:120]
        if not title:
            self._send_json(400, {"error": "A track title is required."})
            return
        key = f"{title.casefold()}::{artist.casefold()}"
        if key in _CACHE:
            self._send_json(200, _CACHE[key], "public, max-age=3600")
            return
        try:
            query = f"{title} {artist}".strip()
            text = syncedlyrics.search(query, providers=["Lrclib"], enhanced=False)
            text = text.strip() if isinstance(text, str) else ""
        except Exception:
            text = ""
        # Bound provider data before sending it to the client.
        if len(text) > 20_000:
            text = text[:20_000]
        result = {"lyrics": text, "synced": bool(re.search(r"\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]", text))}
        _CACHE[key] = result
        self._send_json(200, result, "public, max-age=3600")

    def _send_json(self, status: int, payload: object, cache: str = "no-store") -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)
