from __future__ import annotations

import contextlib
import io
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.request import urlopen
from unittest.mock import patch

from api import yt_finder as api_yt_finder
from python import yt_finder


class YouTubeFinderTests(unittest.TestCase):
    def test_collector_returns_only_title_and_video_id(self) -> None:
        videos = [
            {"videoId": "abcdefghijk", "title": {"simpleText": "Song - Official Video"}},
            {"videoId": "abcdefghijk", "title": "Duplicate ID"},
            {"videoId": "not-a-valid-id", "title": "Invalid ID"},
            {"videoId": "lmnopqrstuv", "title": "Song"},
            {"videoId": "zyxwvutsrqp", "title": "Another Song"},
        ]

        results = yt_finder._collect_ranked_videos(videos, "Song", limit=10)

        self.assertEqual(len(results), 2)
        self.assertTrue(all(set(result) == {"title", "id"} for result in results))
        self.assertEqual(
            {result["id"] for result in results},
            {"abcdefghijk", "zyxwvutsrqp"},
        )

    def test_blank_query_returns_empty_list(self) -> None:
        with patch.object(yt_finder, "_yt_html_lister") as html_search:
            self.assertEqual(yt_finder.find_youtube_tracks("  "), [])
        html_search.assert_not_called()

    def test_finder_returns_title_id_objects(self) -> None:
        expected = [{"title": "Song", "id": "abcdefghijk"}]
        with (
            patch.object(yt_finder, "scrapetube", object()),
            patch.object(yt_finder, "_scrapetube_lister", return_value=expected),
        ):
            self.assertEqual(yt_finder.list_youtube_tracks("Song"), expected)

    def test_cli_prints_a_json_list(self) -> None:
        expected = [{"title": "Song", "id": "abcdefghijk"}]
        output = io.StringIO()
        with (
            patch.object(yt_finder, "find_youtube_tracks", return_value=expected),
            contextlib.redirect_stdout(output),
        ):
            result = yt_finder.main(["--query", "Song"])

        self.assertEqual(result, 0)
        self.assertEqual(json.loads(output.getvalue()), expected)

    def test_vercel_handler_returns_json_list(self) -> None:
        expected = [{"title": "Song", "id": "abcdefghijk"}]
        server = ThreadingHTTPServer(("127.0.0.1", 0), api_yt_finder.handler)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            with (
                patch.object(api_yt_finder, "find_youtube_tracks", return_value=expected),
                urlopen(f"http://127.0.0.1:{server.server_port}/api/yt_finder?query=Song") as response,
            ):
                payload = json.load(response)
        finally:
            server.shutdown()
            thread.join()
            server.server_close()

        self.assertEqual(payload, expected)


if __name__ == "__main__":
    unittest.main()
