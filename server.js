import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import QRCode from "qrcode";
import { DEMO_SONGS, shuffleSongs } from "./lib/catalog.js";
import {
  addParticipant,
  advanceSong,
  autoCompleteIfNoVoters,
  createRoom,
  hydrateRoom,
  makeRoomCode,
  markDisconnected,
  publicState,
  recordVote,
  removeParticipant,
  setQueue,
  startParty,
} from "./lib/rooms.js";
import {
  addPlaylistItem,
  authorizeUrl,
  createPlaylist,
  exchangeCode,
  getProfile,
  listUserPlaylists,
  loadChristmasSongs,
  loadPlaylistSongs,
  parsePlaylistId,
  getPlaybackState,
  pausePlayback,
  playTrack,
  setPlaybackVolume,
  transferPlayback,
  redirectUri,
  refreshAccessToken,
  seekPlayback,
  spotifyConfigured,
} from "./lib/spotify.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3847);
const rooms = new Map();
const sessions = new Map();
const oauthStates = new Map();
const SESSION_FILE = path.join(__dirname, ".spotify-sessions.json");
const ROOMS_FILE = path.join(__dirname, ".rooms.json");
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;

function loadSessions() {
  try {
    const saved = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
    for (const [id, session] of Object.entries(saved)) sessions.set(id, session);
  } catch {
    // First run, or the local session file is unreadable.
  }
}

function saveSessions() {
  fs.writeFileSync(SESSION_FILE, JSON.stringify(Object.fromEntries(sessions)), { mode: 0o600 });
}

loadSessions();
loadRooms();

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function lanAddress() {
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === "IPv4" && !address.internal) return address.address;
    }
  }
  return "127.0.0.1";
}

function parseCookies(header = "") {
  return Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf("=");
        return [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      }),
  );
}

function getSessionId(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies.csv_session || null;
}

function getSession(req) {
  const id = getSessionId(req);
  if (!id) return null;
  return sessions.get(id) || null;
}

function roomSession(room, req) {
  if (room?.sessionId && sessions.has(room.sessionId)) {
    return sessions.get(room.sessionId);
  }
  return getSession(req);
}

function hostPlaybackSession(req) {
  const cookieSession = getSession(req);
  if (cookieSession?.accessToken) return cookieSession;
  for (const room of rooms.values()) {
    if (room.mode === "spotify" && room.sessionId && sessions.has(room.sessionId)) {
      return sessions.get(room.sessionId);
    }
  }
  return cookieSession;
}

function setSessionCookie(res, id) {
  res.setHeader(
    "Set-Cookie",
    `csv_session=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`,
  );
}

async function validAccessToken(session) {
  if (!session?.accessToken) throw new Error("Connect Spotify first");
  if (Date.now() < session.expiresAt - 30_000) return session.accessToken;
  if (!session.refreshToken) throw new Error("Spotify session expired. Connect again.");
  const refreshed = await refreshAccessToken(session.refreshToken);
  session.accessToken = refreshed.access_token;
  session.expiresAt = Date.now() + refreshed.expires_in * 1000;
  if (refreshed.refresh_token) session.refreshToken = refreshed.refresh_token;
  if (refreshed.scope) session.scope = refreshed.scope;
  saveSessions();
  return session.accessToken;
}

function joinUrl(code) {
  return `http://${lanAddress()}:${PORT}/?join=${code}`;
}

function roomBySocket(socket) {
  const code = socket.data.roomCode;
  return code ? rooms.get(code) : null;
}

function serializeRoom(room) {
  return {
    ...room,
    hostId: null,
    participants: room.participants.map((person) => ({
      ...person,
      socketId: null,
      connected: false,
    })),
  };
}

function saveRooms() {
  const cutoff = Date.now() - ROOM_TTL_MS;
  for (const [code, room] of rooms) {
    if ((room.createdAt || 0) < cutoff) rooms.delete(code);
  }
  fs.writeFileSync(
    ROOMS_FILE,
    JSON.stringify([...rooms.values()].map(serializeRoom)),
    { mode: 0o600 },
  );
}

function loadRooms() {
  try {
    const saved = JSON.parse(fs.readFileSync(ROOMS_FILE, "utf8"));
    const cutoff = Date.now() - ROOM_TTL_MS;
    for (const room of saved) {
      if (!room?.code || (room.createdAt || 0) < cutoff) continue;
      room.hostId = null;
      hydrateRoom(room);
      for (const person of room.participants || []) {
        person.connected = false;
        person.socketId = null;
      }
      rooms.set(room.code, room);
    }
  } catch {
    // First run, or the local party file is unreadable.
  }
}

function emitRoom(room) {
  saveRooms();
  io.to(room.code).emit("state", publicState(room, { revealVotes: true }));
}

async function ensureQueue(room, session) {
  if (room.queue.length >= 8) return;
  if (room.mode === "demo") {
    const extra = shuffleSongs(DEMO_SONGS).filter(
      (song) =>
        song.id !== room.currentSong?.id &&
        !room.accepted.some((kept) => kept.id === song.id) &&
        !room.queue.some((queued) => queued.id === song.id),
    );
    room.queue.push(...extra);
    return;
  }
  const token = await validAccessToken(session);
  if (room.sourcePlaylist) return;
  const songs = await loadChristmasSongs(token);
  const extra = songs.filter(
    (song) =>
      song.id !== room.currentSong?.id &&
      !room.accepted.some((kept) => kept.id === song.id) &&
      !room.queue.some((queued) => queued.id === song.id),
  );
  room.queue.push(...extra);
}

async function playCurrentSong(room, session) {
  if (!room.currentSong) return;
  if (room.mode === "demo") {
    io.to(room.hostId).emit("play", { mode: "demo", song: room.currentSong });
    return;
  }
  const token = await validAccessToken(session);
  io.to(room.hostId).emit("play", {
    mode: "spotify",
    song: room.currentSong,
    accessToken: token,
    deviceId: room.deviceId || null,
  });
  if (room.deviceId) {
    try {
      await transferPlayback(token, room.deviceId, false);
      await setPlaybackVolume(token, room.deviceId, 90);
      await playTrack(token, room.deviceId, room.currentSong.uri);
    } catch {
      // The host page also starts playback and can recover if this device is stale.
    }
  }
}

async function pauseCurrentSong(room, session) {
  io.to(room.hostId).emit("pause");
  if (room.mode === "spotify" && session) {
    try {
      const token = await validAccessToken(session);
      await pausePlayback(token, room.deviceId);
    } catch {
      // Host player pause is best-effort; the UI still stops the round.
    }
  }
}

function emitCongratulations(room) {
  io.to(room.code).emit("congratulations", {
    playlist: room.playlist,
    songs: room.accepted,
    message: "Congratulations! The family playlist is complete.",
  });
}

async function keepAcceptedSong(room, session, song) {
  if (room.mode === "spotify" && room.playlist && song?.uri) {
    const token = await validAccessToken(session);
    await addPlaylistItem(token, room.playlist.id, song.uri);
  }
  if (room.mode === "demo" && room.status === "finished") {
    room.playlist = {
      id: "demo",
      name: `Family Christmas ${new Date().getFullYear()}`,
      url: null,
    };
  }
}

async function settleAutoKeep(room, session) {
  while (room.status === "playing") {
    const result = autoCompleteIfNoVoters(room);
    if (!result) return;
    await pauseCurrentSong(room, session);
    if (result.unanimous) await keepAcceptedSong(room, session, result.song);
    if (room.status === "finished") {
      emitCongratulations(room);
      return;
    }
    await ensureQueue(room, session);
    advanceSong(room);
    await playCurrentSong(room, session);
  }
}

app.get("/api/bootstrap", (req, res) => {
  const session = getSession(req);
  res.json({
    spotifyConfigured: spotifyConfigured(),
    connected: Boolean(session?.accessToken),
    displayName: session?.displayName || null,
    canReadPlaylists: Boolean(session?.scope?.split(" ").includes("playlist-read-private")),
    hostUrl: `http://127.0.0.1:${PORT}`,
    joinBase: `http://${lanAddress()}:${PORT}`,
    port: PORT,
  });
});

app.get("/auth/login", (req, res) => {
  if (!spotifyConfigured()) {
    res.status(400).send("Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to .env first.");
    return;
  }
  const state = crypto.randomBytes(16).toString("hex");
  oauthStates.set(state, Date.now());
  res.redirect(
    authorizeUrl({
      clientId: process.env.SPOTIFY_CLIENT_ID,
      redirect: redirectUri(PORT),
      state,
    }),
  );
});

app.get("/auth/callback", async (req, res) => {
  try {
    const { code, state, error } = req.query;
    if (error) throw new Error(String(error));
    if (!state || !oauthStates.has(String(state))) throw new Error("Invalid Spotify login state");
    oauthStates.delete(String(state));
    const tokens = await exchangeCode({
      code: String(code),
      redirect: redirectUri(PORT),
    });
    const profile = await getProfile(tokens.access_token);
    const sessionId = crypto.randomBytes(16).toString("hex");
    sessions.set(sessionId, {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + tokens.expires_in * 1000,
      displayName: profile.display_name || "Spotify host",
      scope: tokens.scope || "",
    });
    saveSessions();
    setSessionCookie(res, sessionId);
    res.redirect("/?hosted=1");
  } catch (error) {
    res.status(400).send(`Spotify login failed: ${error.message}`);
  }
});

app.get("/api/spotify/playlists", async (req, res) => {
  try {
    const session = hostPlaybackSession(req);
    const accessToken = await validAccessToken(session);
    if (session.scope && !session.scope.split(" ").includes("playlist-read-private")) {
      throw new Error("Reconnect Spotify to choose a master playlist.");
    }
    res.json({ playlists: await listUserPlaylists(accessToken) });
  } catch (error) {
    res.status(401).json({ error: error.message });
  }
});

app.get("/api/spotify/token", async (req, res) => {
  try {
    const session = hostPlaybackSession(req);
    const accessToken = await validAccessToken(session);
    if (session.scope && !session.scope.split(" ").includes("streaming")) {
      throw new Error("Spotify login is missing playback permission. Connect Spotify again.");
    }
    res.json({ accessToken });
  } catch (error) {
    console.error("Spotify token request failed:", error.message);
    res.status(401).json({ error: error.message });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

io.on("connection", (socket) => {
  socket.on("host:create", async (payload, ack) => {
    try {
      const session = getSession(socket.request);
      const mode = payload?.mode === "demo" || !session?.accessToken ? "demo" : "spotify";
      if (mode === "spotify" && !session?.accessToken) {
        throw new Error("Connect Spotify on the host laptop first");
      }
      const code = makeRoomCode(new Set(rooms.keys()));
      const room = createRoom({
        code,
        participantCount: payload.participantCount,
        targetLength: payload.targetLength,
        vetoCount: payload.vetoCount,
        vetoesPerBlock: payload.vetoesPerBlock,
        songsPerBlock: payload.songsPerBlock,
        hostId: socket.id,
        mode,
      });
      room.sessionId = getSessionId(socket.request);
      rooms.set(code, room);
      socket.data.roomCode = code;
      socket.data.role = "host";
      socket.join(code);
      if (mode === "demo") {
        setQueue(room, shuffleSongs(DEMO_SONGS));
      } else {
        const token = await validAccessToken(session);
        const masterPlaylist = String(payload?.masterPlaylist || "").trim();
        if (masterPlaylist) {
          if (session.scope && !session.scope.split(" ").includes("playlist-read-private")) {
            throw new Error("Reconnect Spotify to use a master playlist.");
          }
          const loaded = await loadPlaylistSongs(token, parsePlaylistId(masterPlaylist));
          if (loaded.songs.length < room.targetLength) {
            throw new Error(`That playlist only has ${loaded.songs.length} playable song(s). Choose a longer playlist or a shorter finished length.`);
          }
          room.sourcePlaylist = loaded.playlist;
          setQueue(room, shuffleSongs(loaded.songs));
        } else {
          setQueue(room, await loadChristmasSongs(token));
        }
        const playlist = await createPlaylist(token, {
          name: `Family Christmas ${new Date().getFullYear()}`,
          description: "Songs the family unanimously voted to keep.",
        });
        room.playlist = {
          id: playlist.id,
          name: playlist.name,
          url: playlist.external_urls?.spotify || `https://open.spotify.com/playlist/${playlist.id}`,
        };
      }
      const url = joinUrl(code);
      const qrDataUrl = await QRCode.toDataURL(url, { margin: 1, width: 280 });
      ack?.({ ok: true, code, joinUrl: url, qrDataUrl, state: publicState(room) });
      emitRoom(room);
    } catch (error) {
      const room = roomBySocket(socket);
      if (room && room.status === "lobby" && room.participants.length === 0) {
        rooms.delete(room.code);
        saveRooms();
      }
      ack?.({ ok: false, error: error.message });
    }
  });

  socket.on("host:resume", (payload, ack) => {
    const room = rooms.get(String(payload?.code || "").toUpperCase());
    if (!room) {
      ack?.({ ok: false, error: "Party not found" });
      return;
    }
    room.hostId = socket.id;
    socket.data.roomCode = room.code;
    socket.data.role = "host";
    socket.join(room.code);
    const url = joinUrl(room.code);
    QRCode.toDataURL(url, { margin: 1, width: 280 }).then((qrDataUrl) => {
      ack?.({
        ok: true,
        state: publicState(room, { revealVotes: true }),
        joinUrl: url,
        qrDataUrl,
        code: room.code,
      });
      emitRoom(room);
    }).catch((error) => {
      ack?.({ ok: false, error: error.message });
    });
  });

  socket.on("host:device", (payload) => {
    const room = roomBySocket(socket);
    if (!room || socket.data.role !== "host") return;
    room.deviceId = payload?.deviceId || null;
    saveRooms();
  });

  socket.on("host:remove", (payload, ack) => {
    try {
      const room = roomBySocket(socket);
      if (!room || socket.data.role !== "host") throw new Error("Only the host can do that");
      removeParticipant(room, payload.participantId);
      emitRoom(room);
      ack?.({ ok: true });
    } catch (error) {
      ack?.({ ok: false, error: error.message });
    }
  });

  socket.on("host:start", async (_payload, ack) => {
    try {
      const room = roomBySocket(socket);
      const session = roomSession(room, socket.request);
      if (!room || socket.data.role !== "host") throw new Error("Only the host can start");
      if (room.participants.length < room.participantCount) {
        throw new Error(`Waiting for ${room.participantCount - room.participants.length} more voter(s)`);
      }
      await ensureQueue(room, session);
      startParty(room);
      await playCurrentSong(room, session);
      await settleAutoKeep(room, session);
      emitRoom(room);
      ack?.({ ok: true });
    } catch (error) {
      ack?.({ ok: false, error: error.message });
    }
  });

  socket.on("host:seek", async (payload, ack) => {
    try {
      const room = roomBySocket(socket);
      const session = roomSession(room, socket.request);
      if (!room || socket.data.role !== "host") throw new Error("Only the host can seek");
      if (room.status !== "playing" || !room.currentSong) throw new Error("No song is playing");
      const positionMs = Number(payload?.positionMs);
      if (!Number.isFinite(positionMs) || positionMs < 0) throw new Error("Seek position is missing");
      const durationMs = Number(room.currentSong.durationMs) || 0;
      const target = durationMs > 0 ? Math.min(positionMs, Math.max(durationMs - 500, 0)) : positionMs;
      if (room.mode === "spotify") {
        const token = await validAccessToken(session);
        try {
          const playback = await getPlaybackState(token);
          if (playback?.item?.duration_ms) room.currentSong.durationMs = playback.item.duration_ms;
        } catch {
          // Duration is optional; seeking can still proceed.
        }
        try {
          await seekPlayback(token, room.deviceId, target);
        } catch {
          // The host player still applies the seek locally.
        }
      }
      io.to(room.hostId).emit("seek", { positionMs: target });
      ack?.({ ok: true, positionMs: target });
    } catch (error) {
      ack?.({ ok: false, error: error.message });
    }
  });

  socket.on("host:next", async (_payload, ack) => {
    try {
      const room = roomBySocket(socket);
      const session = roomSession(room, socket.request);
      if (!room || socket.data.role !== "host") throw new Error("Only the host can advance");
      if (room.status === "finished") throw new Error("The playlist is complete");
      if (room.status === "playing") throw new Error("Wait until every voter has voted");
      await ensureQueue(room, session);
      advanceSong(room);
      await playCurrentSong(room, session);
      await settleAutoKeep(room, session);
      emitRoom(room);
      ack?.({ ok: true });
    } catch (error) {
      ack?.({ ok: false, error: error.message });
    }
  });

  socket.on("participant:join", (payload, ack) => {
    try {
      const code = String(payload?.code || "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) throw new Error("No party found with that code");
      const participantId = payload?.participantId || crypto.randomBytes(8).toString("hex");
      const participant = addParticipant(room, {
        id: participantId,
        name: payload?.name,
        socketId: socket.id,
      });
      socket.data.roomCode = code;
      socket.data.role = "participant";
      socket.data.participantId = participant.id;
      socket.join(code);
      ack?.({
        ok: true,
        participantId: participant.id,
        name: participant.name,
        state: publicState(room, { revealVotes: true }),
      });
      emitRoom(room);
    } catch (error) {
      ack?.({ ok: false, error: error.message });
    }
  });

  socket.on("participant:vote", async (payload, ack) => {
    try {
      const room = roomBySocket(socket);
      const session = roomSession(room, socket.request);
      if (!room || socket.data.role !== "participant") throw new Error("Join the party first");
      const outcome = recordVote(room, socket.data.participantId, payload?.vote);
      if (outcome.complete) {
        await pauseCurrentSong(room, session);
        if (outcome.result.unanimous) await keepAcceptedSong(room, session, outcome.result.song);
        if (room.status === "finished") {
          emitCongratulations(room);
        } else {
          await ensureQueue(room, session);
          advanceSong(room);
          await playCurrentSong(room, session);
          await settleAutoKeep(room, session);
        }
      }
      emitRoom(room);
      ack?.({ ok: true, complete: outcome.complete });
    } catch (error) {
      ack?.({ ok: false, error: error.message });
    }
  });

  socket.on("disconnect", () => {
    const room = roomBySocket(socket);
    if (!room) return;
    if (socket.data.role === "participant") {
      markDisconnected(room, socket.id);
      emitRoom(room);
    }
  });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Family Christmas vote`);
  console.log(`Host laptop:  http://127.0.0.1:${PORT}`);
  console.log(`Phones:       http://${lanAddress()}:${PORT}`);
});
