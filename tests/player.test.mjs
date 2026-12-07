import test from "node:test";
import assert from "node:assert/strict";
import { nextQueueIndex, previousQueueIndex } from "../src/lib/player/queue.ts";
import { directUrlAudioSource, registerAudioSource, resolveAudioSource } from "../src/lib/audio/source.ts";
import { diversifyPlaylistSelection, playlistSearchQueries, requestedArtistFromPrompt } from "../src/lib/playlists/prompt.ts";

const track = {
  id: "local-track-1", title: "Quiet Light", artist: "Pulse Listener", album: "Home recordings",
  duration: "3:20", durationSec: 200, color: "#829275", image: "https://cdn.example.test/cover.jpg",
};

test("queue next stops at the end unless repeat-all is active", () => {
  assert.equal(nextQueueIndex(0, 2, false, "off"), 1);
  assert.equal(nextQueueIndex(1, 2, false, "off"), null);
  assert.equal(nextQueueIndex(1, 2, false, "all"), 0);
});

test("repeat-one restarts the current item and shuffle never selects it twice", () => {
  assert.equal(nextQueueIndex(1, 3, true, "one"), 1);
  assert.equal(nextQueueIndex(1, 3, true, "off", () => 0), 0);
  assert.equal(nextQueueIndex(1, 3, true, "off", () => 0.99), 2);
});

test("previous restarts the current song after three seconds, otherwise moves back", () => {
  assert.deepEqual(previousQueueIndex(2, 12, 4), { index: 2, restartCurrent: true });
  assert.deepEqual(previousQueueIndex(2, 2, 4), { index: 1, restartCurrent: false });
  assert.deepEqual(previousQueueIndex(0, 2, 4), { index: 0, restartCurrent: false });
  assert.deepEqual(previousQueueIndex(-1, 0, 0), { index: -1, restartCurrent: false });
});

test("default AudioSource resolves direct URLs with track metadata", () => {
  const resolved = directUrlAudioSource.resolve({ ...track, audioUrl: "https://cdn.example.test/audio/quiet-light.mp3" });
  assert.equal(resolved?.url, "https://cdn.example.test/audio/quiet-light.mp3");
  assert.equal(resolved?.title, track.title);
  assert.equal(resolved?.artist, track.artist);
  assert.equal(resolved?.duration, 200);
  assert.equal(directUrlAudioSource.resolve(track), null);
  assert.equal(directUrlAudioSource.resolve({ ...track, audioUrl: "javascript:alert(1)" }), null);
});

test("source registry supports a custom provider and unregisters it cleanly", () => {
  const unregister = registerAudioSource({
    id: "test-library",
    resolve: (candidate) => candidate.id === "catalog:1" ? {
      url: "https://media.example.test/track",
      title: candidate.title,
      artist: candidate.artist,
      album: candidate.album,
      artwork: candidate.image,
      duration: 200,
    } : null,
  });
  try {
    assert.equal(resolveAudioSource({ ...track, id: "catalog:1" })?.url, "https://media.example.test/track");
  } finally { unregister(); }
  assert.equal(resolveAudioSource({ ...track, id: "catalog:1" }), null);
});

test("artist playlist prompts recognize The Weeknd even when typed as weekend", () => {
  assert.deepEqual(requestedArtistFromPrompt("Make a The weekend playlist of his music"), { name: "The Weeknd", search: "weeknd" });
  assert.deepEqual(requestedArtistFromPrompt("The Weeknd songs for a weekend drive"), { name: "The Weeknd", search: "weeknd" });
  assert.equal(requestedArtistFromPrompt("Make a weekend playlist for a party"), null);
});

test("artist playlist search includes the named artist and similar artists", () => {
  const artist = requestedArtistFromPrompt("Make a The weekend playlist of his music");
  assert.deepEqual(playlistSearchQueries("Make a The weekend playlist of his music", artist), [
    "The Weeknd best songs", "artists similar to The Weeknd songs", "The Weeknd fans also like songs",
  ]);
});

test("playlist selection includes the requested artist and caps repetitive artists", () => {
  const candidates = [
    { id: "a1", artist: "The Weeknd" }, { id: "a2", artist: "The Weeknd" }, { id: "a3", artist: "The Weeknd" },
    { id: "b1", artist: "SZA" }, { id: "b2", artist: "SZA" }, { id: "c1", artist: "Drake" }, { id: "d1", artist: "Dua Lipa" },
  ];
  const selected = diversifyPlaylistSelection(["b1", "b2", "c1", "d1", "a1", "a2", "a3"], candidates, 6, "The Weeknd");
  assert.equal(selected[0], "a1");
  assert.equal(selected.length, 6);
  assert.ok(selected.filter((id) => candidates.find((candidate) => candidate.id === id)?.artist === "The Weeknd").length <= 2);
  assert.ok(new Set(selected.map((id) => candidates.find((candidate) => candidate.id === id)?.artist)).size >= 3);
});
