import test from "node:test";
import assert from "node:assert/strict";
import { parsePlaylistId } from "../lib/spotify.js";

test("parsePlaylistId accepts a Spotify playlist link, URI, or raw ID", () => {
  assert.equal(parsePlaylistId("https://open.spotify.com/playlist/37i9dQZF1DX0Yxoavh5qJV?si=abc"), "37i9dQZF1DX0Yxoavh5qJV");
  assert.equal(parsePlaylistId("spotify:playlist:37i9dQZF1DX0Yxoavh5qJV"), "37i9dQZF1DX0Yxoavh5qJV");
  assert.equal(parsePlaylistId("37i9dQZF1DX0Yxoavh5qJV"), "37i9dQZF1DX0Yxoavh5qJV");
  assert.equal(parsePlaylistId(""), "");
  assert.throws(() => parsePlaylistId("not a playlist"), /playlist link/);
});
