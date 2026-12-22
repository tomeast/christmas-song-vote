const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeRoomCode(existing = new Set()) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = "";
    for (let i = 0; i < 4; i += 1) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  throw new Error("Could not allocate a room code");
}

function emptyStats() {
  return {
    vetoesUsed: 0,
    keeps: 0,
    skips: 0,
    rejections: [],
  };
}

export function hydrateRoom(room) {
  if (!room || typeof room !== "object") return room;
  if (!Number.isInteger(room.vetoCount)) room.vetoCount = null;
  if (!Number.isInteger(room.vetoesPerBlock)) room.vetoesPerBlock = null;
  if (!Number.isInteger(room.songsPerBlock)) room.songsPerBlock = null;
  if (!Number.isInteger(room.songsStarted)) {
    room.songsStarted = (room.accepted?.length || 0) + (room.rejected?.length || 0) + (room.currentSong ? 1 : 0);
  }
  if (!Array.isArray(room.rejectionLog)) room.rejectionLog = [];
  if (!Array.isArray(room.roundVoterIds)) room.roundVoterIds = [];
  if (!room.songStartedAt) room.songStartedAt = null;
  for (const person of room.participants || []) {
    if (!Number.isInteger(person.vetoesUsed)) person.vetoesUsed = 0;
    if (!Number.isInteger(person.keeps)) person.keeps = 0;
    if (!Number.isInteger(person.skips)) person.skips = 0;
    if (!Array.isArray(person.rejections)) person.rejections = [];
  }
  return room;
}

export function usesVetoRate(room) {
  return Number.isInteger(room?.songsPerBlock) && room.songsPerBlock > 0
    && Number.isInteger(room?.vetoesPerBlock) && room.vetoesPerBlock > 0;
}

export function vetoLimit(room) {
  return Number.isInteger(room?.vetoCount) ? room.vetoCount : null;
}

export function currentVetoAllowance(room) {
  hydrateRoom(room);
  if (usesVetoRate(room)) {
    const started = Math.max(room.songsStarted || 0, room.status === "lobby" ? 0 : 1);
    const blocks = started === 0 ? 1 : Math.ceil(started / room.songsPerBlock);
    return room.vetoesPerBlock * blocks;
  }
  return vetoLimit(room);
}

export function songsUntilNextVeto(room) {
  if (!usesVetoRate(room)) return null;
  const started = Math.max(room.songsStarted || 0, 1);
  const nextSong = Math.ceil(started / room.songsPerBlock) * room.songsPerBlock + 1;
  return Math.max(nextSong - started, 0);
}

export function canSkip(room, person) {
  if (!person) return false;
  if (isSpectator(room, person)) return false;
  const allowance = currentVetoAllowance(room);
  if (allowance == null) return true;
  return (person.vetoesUsed || 0) < allowance;
}

export function isSpectator(room, person) {
  if (!person || usesVetoRate(room)) return false;
  const limit = vetoLimit(room);
  if (limit == null) return false;
  return (person.vetoesUsed || 0) >= limit;
}

export function activeVoters(room) {
  return (room.participants || []).filter((person) => !isSpectator(room, person));
}

function roundVoters(room) {
  hydrateRoom(room);
  if (room.roundVoterIds.length) {
    return room.participants.filter((person) => room.roundVoterIds.includes(person.id));
  }
  return activeVoters(room);
}

function participantStats(room, person) {
  const times = (person.rejections || []).map((entry) => entry.timeMs).filter((value) => Number.isFinite(value));
  const fastestMs = times.length ? Math.min(...times) : null;
  const averageMs = times.length
    ? Math.round(times.reduce((sum, value) => sum + value, 0) / times.length)
    : null;
  const allowance = currentVetoAllowance(room);
  const vetoesUsed = person.vetoesUsed || 0;
  const vetoesLeft = allowance == null ? null : Math.max(allowance - vetoesUsed, 0);
  return {
    keeps: person.keeps || 0,
    skips: person.skips || 0,
    vetoesUsed,
    vetoesLeft,
    canSkip: canSkip(room, person),
    songsUntilVeto: vetoesLeft === 0 ? songsUntilNextVeto(room) : 0,
    spectator: isSpectator(room, person),
    fastestRejectMs: fastestMs,
    averageRejectMs: averageMs,
  };
}

export function rejectionLeaderboard(room) {
  hydrateRoom(room);
  return room.participants
    .map((person) => ({
      id: person.id,
      name: person.name,
      ...participantStats(room, person),
    }))
    .sort((left, right) => {
      if (left.fastestRejectMs == null && right.fastestRejectMs == null) {
        return right.skips - left.skips || left.name.localeCompare(right.name);
      }
      if (left.fastestRejectMs == null) return 1;
      if (right.fastestRejectMs == null) return -1;
      return left.fastestRejectMs - right.fastestRejectMs || left.averageRejectMs - right.averageRejectMs;
    });
}

export function createRoom({
  code,
  participantCount,
  targetLength,
  vetoCount = 3,
  vetoesPerBlock = 1,
  songsPerBlock = 5,
  hostId,
  mode,
}) {
  const count = Number(participantCount);
  const length = Number(targetLength);
  const rateMode = songsPerBlock != null && songsPerBlock !== "";
  const vetos = vetoCount == null || vetoCount === "" ? 3 : Number(vetoCount);
  const blockVetos = vetoesPerBlock == null || vetoesPerBlock === "" ? 1 : Number(vetoesPerBlock);
  const blockSongs = songsPerBlock == null || songsPerBlock === "" ? 5 : Number(songsPerBlock);
  if (!Number.isInteger(count) || count < 1 || count > 20) {
    throw new Error("Participant count must be between 1 and 20");
  }
  if (!Number.isInteger(length) || length < 1 || length > 50) {
    throw new Error("Playlist length must be between 1 and 50");
  }
  if (rateMode) {
    if (!Number.isInteger(blockVetos) || blockVetos < 1 || blockVetos > 20) {
      throw new Error("Vetos allowed must be between 1 and 20");
    }
    if (!Number.isInteger(blockSongs) || blockSongs < 1 || blockSongs > 50) {
      throw new Error("Songs per veto group must be between 1 and 50");
    }
  } else if (!Number.isInteger(vetos) || vetos < 1 || vetos > 50) {
    throw new Error("Veto count must be between 1 and 50");
  }
  return {
    code,
    participantCount: count,
    targetLength: length,
    vetoCount: rateMode ? null : vetos,
    vetoesPerBlock: rateMode ? blockVetos : null,
    songsPerBlock: rateMode ? blockSongs : null,
    songsStarted: 0,
    hostId,
    mode: mode === "demo" ? "demo" : "spotify",
    participants: [],
    queue: [],
    currentSong: null,
    votes: {},
    accepted: [],
    rejected: [],
    playlist: null,
    sourcePlaylist: null,
    status: "lobby",
    lastResult: null,
    songStartedAt: null,
    roundVoterIds: [],
    rejectionLog: [],
    createdAt: Date.now(),
  };
}

export function addParticipant(room, { id, name, socketId }) {
  hydrateRoom(room);
  const trimmed = String(name || "").trim().slice(0, 24);
  if (!trimmed) throw new Error("Please enter a name");
  const existingById = id ? room.participants.find((person) => person.id === id) : null;
  if (existingById) {
    existingById.socketId = socketId;
    existingById.connected = true;
    existingById.name = trimmed;
    return existingById;
  }
  const existingByName = room.participants.find(
    (person) => person.name.toLowerCase() === trimmed.toLowerCase(),
  );
  if (existingByName) {
    if (existingByName.connected && existingByName.socketId && existingByName.socketId !== socketId) {
      throw new Error("That voter is already connected. Rejoin from the same phone, or wait a moment and try again.");
    }
    existingByName.socketId = socketId;
    existingByName.connected = true;
    return existingByName;
  }
  if (room.status !== "lobby") {
    throw new Error("This party has already started. Rejoin with the same name you used before.");
  }
  if (room.participants.length >= room.participantCount) {
    throw new Error("This party already has enough voters");
  }
  const participant = {
    id,
    name: trimmed,
    socketId,
    connected: true,
    ...emptyStats(),
  };
  room.participants.push(participant);
  return participant;
}

export function markDisconnected(room, socketId) {
  const participant = room.participants.find((person) => person.socketId === socketId);
  if (participant) {
    participant.connected = false;
    participant.socketId = null;
  }
}

export function removeParticipant(room, participantId) {
  if (room.status !== "lobby") {
    throw new Error("Voters can only be removed before the party starts");
  }
  room.participants = room.participants.filter((person) => person.id !== participantId);
}

export function setQueue(room, songs) {
  room.queue = songs.slice();
}

function beginRound(room, song) {
  room.currentSong = song;
  room.votes = {};
  room.lastResult = null;
  room.status = "playing";
  room.songStartedAt = Date.now();
  room.songsStarted = (room.songsStarted || 0) + 1;
  room.roundVoterIds = activeVoters(room).map((person) => person.id);
  return song;
}

export function startParty(room) {
  hydrateRoom(room);
  if (room.status !== "lobby") throw new Error("The party has already started");
  if (room.participants.length < 1) {
    throw new Error("Wait for at least one voter to join");
  }
  if (room.queue.length < 1) throw new Error("No songs are ready yet");
  room.status = "playing";
  return advanceSong(room);
}

export function currentVotesComplete(room) {
  const voters = roundVoters(room);
  if (!voters.length) return true;
  return voters.every((person) => room.votes[person.id]);
}

export function recordVote(room, participantId, vote) {
  hydrateRoom(room);
  if (room.status !== "playing") throw new Error("Voting is not open");
  const person = room.participants.find((entry) => entry.id === participantId);
  if (!person) throw new Error("You are not in this party");
  if (isSpectator(room, person) || (room.roundVoterIds.length && !room.roundVoterIds.includes(person.id))) {
    throw new Error("You have used all your vetos and can only watch now");
  }
  if (vote !== "yes" && vote !== "no") throw new Error("Vote must be yes or no");
  if (vote === "no" && !canSkip(room, person)) {
    const wait = songsUntilNextVeto(room);
    throw new Error(wait ? `You have no skips left for this group of songs. Next veto in ${wait} song${wait === 1 ? "" : "s"}.` : "You have no skips left for this group of songs.");
  }
  if (room.votes[participantId]) throw new Error("You already voted");
  room.votes[participantId] = vote;
  if (vote === "yes") {
    person.keeps = (person.keeps || 0) + 1;
  } else {
    const timeMs = Math.max(0, Date.now() - (room.songStartedAt || Date.now()));
    const rejection = {
      participantId: person.id,
      name: person.name,
      songId: room.currentSong?.id || null,
      songName: room.currentSong?.name || "Unknown song",
      artists: room.currentSong?.artists || "",
      timeMs,
      at: Date.now(),
    };
    person.skips = (person.skips || 0) + 1;
    person.vetoesUsed = (person.vetoesUsed || 0) + 1;
    person.rejections = person.rejections || [];
    person.rejections.push(rejection);
    room.rejectionLog.push(rejection);
  }
  if (vote === "no" || currentVotesComplete(room)) {
    return { complete: true, result: tallyRound(room) };
  }
  return { complete: false };
}

export function tallyRound(room) {
  hydrateRoom(room);
  const voters = roundVoters(room);
  const votes = voters.map((person) => ({
    id: person.id,
    name: person.name,
    vote: room.votes[person.id],
  }));
  const yes = votes.filter((entry) => entry.vote === "yes").length;
  const no = votes.filter((entry) => entry.vote === "no").length;
  const unanimous = voters.length > 0 && no === 0 && yes === voters.length;
  const autoKeep = voters.length === 0;
  const kept = unanimous || autoKeep;
  const skip = room.rejectionLog.filter((entry) => entry.songId === room.currentSong?.id).at(-1) || null;
  const result = {
    song: room.currentSong,
    unanimous: kept,
    yes,
    no,
    votes,
    autoKeep,
    rejectedBy: skip ? { id: skip.participantId, name: skip.name, timeMs: skip.timeMs } : null,
  };
  room.lastResult = result;
  if (kept) {
    room.accepted.push(room.currentSong);
  } else {
    room.rejected.push(room.currentSong);
  }
  room.status = room.accepted.length >= room.targetLength ? "finished" : "result";
  return result;
}

export function autoCompleteIfNoVoters(room) {
  hydrateRoom(room);
  if (room.status !== "playing" || !room.currentSong) return null;
  if (roundVoters(room).length > 0) return null;
  return tallyRound(room);
}

export function advanceSong(room) {
  hydrateRoom(room);
  if (room.status === "finished") throw new Error("The playlist is already complete");
  if (room.status === "lobby") throw new Error("The party has not started");
  if (room.status === "playing" && !currentVotesComplete(room) && room.currentSong) {
    throw new Error("Wait until every voter has voted");
  }
  const next = room.queue.shift();
  if (!next) throw new Error("No more songs left to play");
  return beginRound(room, next);
}

export function publicState(room, { revealVotes = false } = {}) {
  hydrateRoom(room);
  const votedIds = Object.keys(room.votes);
  const voters = roundVoters(room);
  return {
    code: room.code,
    participantCount: room.participantCount,
    targetLength: room.targetLength,
    vetoCount: vetoLimit(room),
    vetoesPerBlock: usesVetoRate(room) ? room.vetoesPerBlock : null,
    songsPerBlock: usesVetoRate(room) ? room.songsPerBlock : null,
    songsStarted: room.songsStarted || 0,
    vetoAllowance: currentVetoAllowance(room),
    mode: room.mode,
    status: room.status,
    participants: room.participants.map((person) => ({
      id: person.id,
      name: person.name,
      connected: person.connected,
      voted: Boolean(room.votes[person.id]),
      ...participantStats(room, person),
    })),
    currentSong: room.currentSong,
    songStartedAt: room.songStartedAt,
    votesIn: voters.filter((person) => room.votes[person.id]).length,
    votesNeeded: voters.length,
    accepted: room.accepted,
    rejectedCount: room.rejected.length,
    playlist: room.playlist,
    sourcePlaylist: room.sourcePlaylist,
    leaderboard: rejectionLeaderboard(room),
    recentRejections: room.rejectionLog.slice(-8).reverse(),
    lastResult:
      room.lastResult && (revealVotes || room.status !== "playing")
        ? room.lastResult
        : room.lastResult
          ? {
              unanimous: room.lastResult.unanimous,
              yes: room.lastResult.yes,
              no: room.lastResult.no,
              song: room.lastResult.song,
              autoKeep: room.lastResult.autoKeep,
              rejectedBy: room.lastResult.rejectedBy,
            }
          : null,
    remainingNeeded: Math.max(room.targetLength - room.accepted.length, 0),
  };
}
