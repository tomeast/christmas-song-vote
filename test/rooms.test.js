import test from "node:test";
import assert from "node:assert/strict";
import {
  addParticipant,
  advanceSong,
  createRoom,
  publicState,
  recordVote,
  setQueue,
  startParty,
} from "../lib/rooms.js";

function song(id) {
  return { id, uri: `spotify:track:${id}`, name: `Song ${id}`, artists: "Artist", album: "Album", image: "" };
}

function readyRoom() {
  const room = createRoom({
    code: "TEST",
    participantCount: 2,
    targetLength: 2,
    hostId: "host",
    mode: "demo",
  });
  addParticipant(room, { id: "a", name: "Ada", socketId: "s1" });
  addParticipant(room, { id: "b", name: "Bea", socketId: "s2" });
  setQueue(room, [song("1"), song("2"), song("3"), song("4")]);
  startParty(room);
  return room;
}

test("unanimous yes adds the song and can advance immediately", () => {
  const room = readyRoom();
  recordVote(room, "a", "yes");
  const pending = recordVote(room, "b", "yes");
  assert.equal(pending.complete, true);
  assert.equal(pending.result.unanimous, true);
  assert.equal(room.accepted.length, 1);
  assert.equal(room.status, "result");
  advanceSong(room);
  assert.equal(room.currentSong.id, "2");
  assert.equal(room.status, "playing");
});

test("any dissent skips the song", () => {
  const room = readyRoom();
  recordVote(room, "a", "yes");
  const done = recordVote(room, "b", "no");
  assert.equal(done.result.unanimous, false);
  assert.equal(room.accepted.length, 0);
  assert.equal(room.rejected.length, 1);
});

test("a skip ends the round immediately without waiting for the other votes", () => {
  const room = readyRoom();
  const done = recordVote(room, "a", "no");
  assert.equal(done.complete, true);
  assert.equal(done.result.unanimous, false);
  assert.equal(room.status, "result");
  assert.equal(room.rejected.length, 1);
  advanceSong(room);
  assert.equal(room.currentSong.id, "2");
  assert.equal(room.status, "playing");
});

test("party finishes when the playlist reaches the requested length", () => {
  const room = readyRoom();
  recordVote(room, "a", "yes");
  recordVote(room, "b", "yes");
  advanceSong(room);
  recordVote(room, "a", "yes");
  recordVote(room, "b", "yes");
  assert.equal(room.status, "finished");
  assert.equal(room.accepted.length, 2);
  assert.throws(() => advanceSong(room), /already complete/);
});

test("a voter can rejoin after the party has started", () => {
  const room = readyRoom();
  room.participants[0].connected = false;
  room.participants[0].socketId = null;
  const rejoined = addParticipant(room, { id: "a", name: "Ada", socketId: "s9" });
  assert.equal(rejoined.id, "a");
  assert.equal(rejoined.connected, true);
  room.participants[1].connected = false;
  room.participants[1].socketId = null;
  const byName = addParticipant(room, { id: "new-phone", name: "Bea", socketId: "s8" });
  assert.equal(byName.id, "b");
  assert.throws(
    () => addParticipant(room, { id: "stranger", name: "Cara", socketId: "s7" }),
    /already started/,
  );
});

test("votes stay hidden from public state while a round is open", () => {
  const room = readyRoom();
  recordVote(room, "a", "yes");
  const state = publicState(room);
  assert.equal(state.votesIn, 1);
  assert.equal(state.lastResult, null);
  assert.equal(state.participants[0].voted, true);
  assert.equal("vote" in state.participants[0], false);
});

test("vetos refresh after each group of songs", () => {
  const room = createRoom({
    code: "VETO",
    participantCount: 2,
    targetLength: 3,
    vetoesPerBlock: 1,
    songsPerBlock: 2,
    hostId: "host",
    mode: "demo",
  });
  addParticipant(room, { id: "a", name: "Ada", socketId: "s1" });
  addParticipant(room, { id: "b", name: "Bea", socketId: "s2" });
  setQueue(room, [song("1"), song("2"), song("3"), song("4")]);
  startParty(room);
  const skipped = recordVote(room, "a", "no");
  assert.equal(skipped.complete, true);
  assert.equal(room.participants[0].vetoesUsed, 1);
  advanceSong(room);
  assert.equal(publicState(room).participants[0].canSkip, false);
  assert.equal(publicState(room).participants[0].songsUntilVeto, 1);
  assert.throws(() => recordVote(room, "a", "no"), /no skips left/);
  recordVote(room, "a", "yes");
  recordVote(room, "b", "yes");
  advanceSong(room);
  assert.equal(room.songsStarted, 3);
  assert.equal(publicState(room).participants[0].canSkip, true);
  assert.equal(publicState(room).vetoAllowance, 2);
  const again = recordVote(room, "a", "no");
  assert.equal(again.complete, true);
  assert.equal(room.participants[0].vetoesUsed, 2);
});

test("skip times feed the rejection leaderboard", () => {
  const room = readyRoom();
  room.songStartedAt = Date.now() - 4200;
  recordVote(room, "b", "no");
  const state = publicState(room, { revealVotes: true });
  assert.equal(state.recentRejections[0].name, "Bea");
  assert.ok(state.recentRejections[0].timeMs >= 4200);
  assert.equal(state.leaderboard[0].name, "Bea");
  assert.equal(state.participants[1].skips, 1);
  assert.equal(state.lastResult.rejectedBy.name, "Bea");
});
