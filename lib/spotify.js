const AUTH_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API_URL = "https://api.spotify.com/v1";

export const SPOTIFY_SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-modify-playback-state",
  "user-read-playback-state",
  "playlist-modify-private",
  "playlist-modify-public",
  "playlist-read-private",
  "playlist-read-collaborative",
].join(" ");

const SEARCH_QUERIES = [
  "christmas",
  "christmas hits",
  "holiday classics",
  "xmas songs",
  "silent night",
  "jingle bells",
  "winter wonderland",
  "feliz navidad",
  "all i want for christmas",
  "last christmas",
  "rockin around the christmas tree",
  "santa claus",
  "noel christmas",
  "christmas song",
];

export function spotifyConfigured() {
  return Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
}

export function redirectUri(port) {
  return `http://127.0.0.1:${port}/auth/callback`;
}

export function authorizeUrl({ clientId, redirect, state }) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    scope: SPOTIFY_SCOPES,
    redirect_uri: redirect,
    state,
    show_dialog: "true",
  });
  return `${AUTH_URL}?${params.toString()}`;
}

export async function exchangeCode({ code, redirect }) {
  return tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirect,
  });
}

export async function refreshAccessToken(refreshToken) {
  return tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

async function tokenRequest(body) {
  const credentials = Buffer.from(
    `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`,
  ).toString("base64");
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error_description || data.error || "Spotify token request failed");
  }
  return data;
}

export async function spotifyFetch(accessToken, path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  if (response.status === 204) return null;
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message = data?.error?.message || data?.error_description || `Spotify request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function getProfile(accessToken) {
  return spotifyFetch(accessToken, "/me");
}

function normalizeTrack(track) {
  if (!track?.id || !track?.uri) return null;
  return {
    id: track.id,
    uri: track.uri,
    name: track.name,
    artists: (track.artists || []).map((artist) => artist.name).join(", "),
    album: track.album?.name || "",
    image: track.album?.images?.[1]?.url || track.album?.images?.[0]?.url || "",
    durationMs: track.duration_ms || 0,
  };
}

export function parsePlaylistId(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const uri = raw.match(/spotify:playlist:([A-Za-z0-9]+)/i);
  if (uri) return uri[1];
  const url = raw.match(/open\.spotify\.com\/(?:embed\/)?playlist\/([A-Za-z0-9]+)/i);
  if (url) return url[1];
  if (/^[A-Za-z0-9]{16,}$/.test(raw)) return raw;
  throw new Error("Paste a Spotify playlist link, URI, or ID");
}

export async function listUserPlaylists(accessToken) {
  const playlists = [];
  let offset = 0;
  while (offset < 200) {
    const params = new URLSearchParams({ limit: "50", offset: String(offset) });
    const data = await spotifyFetch(accessToken, `/me/playlists?${params.toString()}`);
    for (const playlist of data?.items || []) {
      if (!playlist?.id) continue;
      playlists.push({
        id: playlist.id,
        name: playlist.name || "Untitled playlist",
        trackCount: playlist.tracks?.total ?? playlist.items?.total ?? 0,
        url: playlist.external_urls?.spotify || `https://open.spotify.com/playlist/${playlist.id}`,
      });
    }
    if (!data?.next) break;
    offset += 50;
  }
  return playlists;
}

export async function loadPlaylistSongs(accessToken, playlistId) {
  const id = parsePlaylistId(playlistId);
  if (!id) throw new Error("Choose a master playlist first");
  const playlist = await spotifyFetch(accessToken, `/playlists/${id}`);
  const songs = [];
  const seen = new Set();
  let offset = 0;
  while (offset < 500) {
    const params = new URLSearchParams({ limit: "50", offset: String(offset) });
    const data = await spotifyFetch(accessToken, `/playlists/${id}/items?${params.toString()}`);
    for (const entry of data?.items || []) {
      const track = entry?.item || entry?.track;
      if (!track || track.type === "episode" || entry?.is_local) continue;
      const song = normalizeTrack(track);
      if (!song || seen.has(song.id)) continue;
      seen.add(song.id);
      songs.push(song);
    }
    if (!data?.next) break;
    offset += 50;
  }
  return {
    playlist: {
      id,
      name: playlist?.name || "Master playlist",
      url: playlist?.external_urls?.spotify || `https://open.spotify.com/playlist/${id}`,
    },
    songs,
  };
}

export async function loadChristmasSongs(accessToken) {
  const seen = new Set();
  const songs = [];

  for (const query of SEARCH_QUERIES) {
    for (const offset of [0, 10, 20]) {
      const params = new URLSearchParams({
        q: query,
        type: "track",
        limit: "10",
        offset: String(offset),
      });
      const data = await spotifyFetch(accessToken, `/search?${params.toString()}`);
      for (const track of data?.tracks?.items || []) {
        const song = normalizeTrack(track);
        if (!song || seen.has(song.id)) continue;
        const haystack = `${song.name} ${song.album}`.toLowerCase();
        if (haystack.includes("karaoke") || haystack.includes("lullaby")) continue;
        seen.add(song.id);
        songs.push(song);
      }
      if (songs.length >= 80) break;
    }
    if (songs.length >= 80) break;
  }

  return shuffle(songs);
}

export async function createPlaylist(accessToken, { name, description }) {
  return spotifyFetch(accessToken, "/me/playlists", {
    method: "POST",
    body: JSON.stringify({
      name,
      description,
      public: false,
    }),
  });
}

export async function addPlaylistItem(accessToken, playlistId, uri) {
  return spotifyFetch(accessToken, `/playlists/${playlistId}/items`, {
    method: "POST",
    body: JSON.stringify({ uris: [uri] }),
  });
}

export async function playTrack(accessToken, deviceId, uri, positionMs = 0) {
  const query = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : "";
  return spotifyFetch(accessToken, `/me/player/play${query}`, {
    method: "PUT",
    body: JSON.stringify({ uris: [uri], position_ms: Math.max(0, Math.round(positionMs)) }),
  });
}

export async function transferPlayback(accessToken, deviceId, play = true) {
  return spotifyFetch(accessToken, "/me/player", {
    method: "PUT",
    body: JSON.stringify({ device_ids: [deviceId], play }),
  });
}

export async function setPlaybackVolume(accessToken, deviceId, volumePercent = 90) {
  const params = new URLSearchParams({
    volume_percent: String(Math.max(0, Math.min(100, Math.round(volumePercent)))),
  });
  if (deviceId) params.set("device_id", deviceId);
  try {
    await spotifyFetch(accessToken, `/me/player/volume?${params.toString()}`, { method: "PUT" });
  } catch (error) {
    if (error.status !== 403 && error.status !== 404) throw error;
  }
}

export async function pausePlayback(accessToken, deviceId) {
  const query = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : "";
  try {
    await spotifyFetch(accessToken, `/me/player/pause${query}`, { method: "PUT" });
  } catch (error) {
    if (error.status !== 403 && error.status !== 404) throw error;
  }
}

export async function getPlaybackState(accessToken) {
  return spotifyFetch(accessToken, "/me/player");
}

export async function seekPlayback(accessToken, deviceId, positionMs) {
  const params = new URLSearchParams({
    position_ms: String(Math.max(0, Math.round(positionMs))),
  });
  if (deviceId) params.set("device_id", deviceId);
  return spotifyFetch(accessToken, `/me/player/seek?${params.toString()}`, {
    method: "PUT",
  });
}

function shuffle(items) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
