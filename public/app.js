const app = document.querySelector("#app");
const toastEl = document.querySelector("#toast");
const socket = io();

const store = {
  bootstrap: null,
  role: null,
  state: null,
  joinUrl: "",
  qrDataUrl: "",
  participantId: localStorage.getItem("csv.participantId"),
  participantName: localStorage.getItem("csv.participantName") || "",
  roomCode: localStorage.getItem("csv.roomCode") || "",
  hostCode: localStorage.getItem("csv.hostCode") || "",
  congrats: null,
  playerReady: false,
  deviceId: null,
  playbackError: "",
  playbackStatus: "",
  playbackPositionMs: 0,
  playbackDurationMs: 0,
  playbackPaused: false,
};

let demoAudio = null;
let spotifyPlayer = null;
let playbackTicker = null;
let lastPlaybackCheck = 0;
const SEEK_STEP_MS = 15000;

function toast(message) {
  toastEl.hidden = false;
  toastEl.textContent = message;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2800);
}

function waitForSocket() {
  if (socket.connected) return Promise.resolve();
  return new Promise((resolve) => socket.once("connect", resolve));
}

function emit(event, payload = {}) {
  return waitForSocket().then(
    () => new Promise((resolve) => socket.emit(event, payload, resolve)),
  );
}

function songArt(song) {
  if (song?.image) return `<img class="art" src="${song.image}" alt="" />`;
  return `<div class="art">❄</div>`;
}

function formatTime(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function formatRejectTime(ms) {
  if (!Number.isFinite(ms)) return "—";
  if (ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  return formatTime(ms);
}

function countLabel(count, singular, plural = `${singular}s`) {
  const value = count || 0;
  return `${value} ${value === 1 ? singular : plural}`;
}

function vetoRuleLabel(state) {
  if (state?.songsPerBlock) {
    return `${countLabel(state.vetoesPerBlock, "veto")} per ${countLabel(state.songsPerBlock, "song")}`;
  }
  if (state?.vetoCount == null) return "Unlimited vetos";
  return `${countLabel(state.vetoCount, "veto")} each`;
}

function vetoSummary(person, state) {
  const tally = `${countLabel(person.keeps, "keep")} · ${countLabel(person.skips, "skip")}`;
  if (person.spectator) return `${tally} · out of vetos`;
  if (person.vetoesLeft == null) return tally;
  if (person.vetoesLeft === 0 && person.songsUntilVeto) {
    return `${tally} · no skips · next veto in ${countLabel(person.songsUntilVeto, "song")}`;
  }
  return `${tally} · ${countLabel(person.vetoesLeft, "veto")} left`;
}

function personStatsLine(person, state) {
  const speed = person.fastestRejectMs == null
    ? "no skips yet"
    : `fastest skip ${formatRejectTime(person.fastestRejectMs)}`;
  return `${vetoSummary(person, state)} · ${speed}`;
}

function rejectionBoard(state) {
  const leaders = state.leaderboard || [];
  const recent = state.recentRejections || [];
  const timed = leaders.filter((person) => Number.isFinite(person.fastestRejectMs));
  const slowest = Math.max(...timed.map((person) => person.fastestRejectMs), 1);
  return `
    <article class="panel rejection-board">
      <div class="spread">
        <div>
          <p class="kicker">Time to rejection</p>
          <h2>Skip speed leaderboard</h2>
        </div>
        <p class="muted">${vetoRuleLabel(state)}</p>
      </div>
      <div class="reject-chart">
        ${leaders.map((person, index) => {
          const width = Number.isFinite(person.fastestRejectMs)
            ? Math.max(12, Math.round((1 - (person.fastestRejectMs / (slowest + 1500))) * 100))
            : 8;
          return `
            <div class="reject-row">
              <div class="reject-rank">${index + 1}</div>
              <div class="reject-meta">
                <strong>${person.name}</strong>
                <span class="muted">${person.skips || 0} skip${person.skips === 1 ? "" : "s"}${person.spectator ? " · watching" : person.canSkip === false ? " · no skips" : ""}</span>
              </div>
              <div class="reject-track" aria-hidden="true">
                <div class="reject-bar ${Number.isFinite(person.fastestRejectMs) ? "hot" : ""}" style="width:${width}%"></div>
              </div>
              <div class="reject-time">${formatRejectTime(person.fastestRejectMs)}</div>
            </div>
          `;
        }).join("") || `<p class="muted">No voters yet.</p>`}
      </div>
      <div class="reject-feed">
        ${recent.map((entry) => `
          <div class="song-row">${entry.name} skipped ${entry.songName} in ${formatRejectTime(entry.timeMs)}</div>
        `).join("") || `<p class="muted">No songs have been skipped yet. The first Skip starts the race.</p>`}
      </div>
    </article>
  `;
}

function currentSongDuration() {
  return store.playbackDurationMs || store.state?.currentSong?.durationMs || 0;
}

function demoPositionMs() {
  if (!demoAudio) return store.playbackPositionMs || 0;
  if (demoAudio.paused) return demoAudio.offsetMs;
  return Math.min(
    demoAudio.durationMs,
    demoAudio.offsetMs + (Date.now() - demoAudio.startedAt),
  );
}

function updateSeekUi() {
  const now = document.querySelector("#seek-now");
  const end = document.querySelector("#seek-end");
  const bar = document.querySelector("#seek-bar");
  if (!now || !end || !bar) return;
  now.textContent = formatTime(store.playbackPositionMs);
  end.textContent = formatTime(store.playbackDurationMs);
  bar.max = String(Math.max(store.playbackDurationMs, 1));
  if (document.activeElement !== bar) bar.value = String(store.playbackPositionMs);
}

async function refreshPlaybackClock() {
  if (store.role !== "host" || store.state?.status !== "playing") return;
  if (store.state.mode === "demo") {
    store.playbackDurationMs = store.state.currentSong?.durationMs || 30000;
    store.playbackPositionMs = demoPositionMs();
    if (store.playbackPositionMs >= store.playbackDurationMs && demoAudio) {
      demoAudio.offsetMs = 0;
      demoAudio.startedAt = Date.now();
      store.playbackPositionMs = 0;
    }
    updateSeekUi();
    return;
  }
  if (!spotifyPlayer) return;
  try {
    const playback = await spotifyPlayer.getCurrentState();
    if (playback) {
      store.playbackPositionMs = playback.position || 0;
      store.playbackDurationMs = playback.duration || currentSongDuration();
      store.playbackPaused = Boolean(playback.paused);
      updateSeekUi();
    }
    if (!store.deviceId || store.reclaimingPlayback) return;
    if (Date.now() - lastPlaybackCheck < 2500) return;
    lastPlaybackCheck = Date.now();
    const token = await getHostToken();
    const remote = await currentPlaybackDevice(token);
    if (remote?.is_playing && remote.device?.id && remote.device.id !== store.deviceId) {
      store.reclaimingPlayback = true;
      store.playbackStatus = `Audio moved to ${remote.device.name}. Bringing it back to this laptop…`;
      try {
        await reclaimHostPlayback(token, store.state.currentSong, remote.progress_ms || store.playbackPositionMs);
      } finally {
        store.reclaimingPlayback = false;
      }
      if (store.role === "host") render();
    }
  } catch {
    // The seek bar can wait for the next tick.
  }
}

function startPlaybackTicker() {
  if (playbackTicker) return;
  playbackTicker = setInterval(() => {
    refreshPlaybackClock();
  }, 500);
}

async function applyLocalSeek(positionMs) {
  const duration = currentSongDuration();
  const target = Math.max(0, duration > 0 ? Math.min(positionMs, Math.max(duration - 500, 0)) : positionMs);
  store.playbackPositionMs = target;
  if (store.state?.mode === "demo") {
    if (demoAudio) {
      demoAudio.offsetMs = target;
      demoAudio.startedAt = Date.now();
    }
    updateSeekUi();
    return target;
  }
  if (spotifyPlayer) {
    try {
      await spotifyPlayer.seek(target);
    } catch {
      // Connect devices are seeked by the server.
    }
  }
  updateSeekUi();
  return target;
}

async function seekTo(positionMs) {
  if (store.role !== "host" || store.state?.status !== "playing") return;
  try {
    await unlockHostAudio();
    const target = await applyLocalSeek(positionMs);
    const result = await emit("host:seek", { positionMs: target });
    if (!result?.ok) toast(result?.error || "Could not seek");
    else if (Number.isFinite(result.positionMs)) await applyLocalSeek(result.positionMs);
  } catch (error) {
    toast(error.message);
  }
}

async function seekBy(deltaMs) {
  await refreshPlaybackClock();
  await seekTo((store.playbackPositionMs || 0) + deltaMs);
}

function renderJoin() {
  const params = new URLSearchParams(location.search);
  const joinCode = (params.get("join") || store.roomCode || "").toUpperCase();
  app.innerHTML = `
    <section class="hero stack">
      <p class="kicker">Phone voter</p>
      <h1>Join the family vote</h1>
      <p class="lede">Enter the party code from the host laptop, then vote Keep or Skip for each song. If you dropped off, rejoin with the same name.</p>
      <article class="panel stack">
        <label>Party code
          <input id="join-code" maxlength="4" value="${joinCode}" placeholder="ABCD" />
        </label>
        <label>Your name
          <input id="join-name" maxlength="24" value="${store.participantName}" placeholder="Alex" />
        </label>
        <button class="primary" id="go-join">Join or rejoin</button>
        <button class="ghost" id="go-host">Hosting on this laptop?</button>
      </article>
    </section>
  `;
  document.querySelector("#go-join").onclick = joinParty;
  document.querySelector("#go-host").onclick = renderHostSetup;
}

function renderHome() {
  const params = new URLSearchParams(location.search);
  if (params.get("join")) {
    renderJoin();
    return;
  }
  renderHostSetup();
}

function renderHostSetup() {
  const connected = store.bootstrap?.connected;
  const configured = store.bootstrap?.spotifyConfigured;
  app.innerHTML = `
    <section class="panel stack">
      <p class="kicker">Host laptop</p>
      <h1>Set up tonight’s vote</h1>
      <p class="lede">Connect Spotify on this computer, then choose how many people are voting, the finished playlist length, how many vetos each person gets per group of songs, and optionally a master playlist to vote from.</p>
      ${configured ? `
        <div class="banner">${connected ? `Spotify connected as ${store.bootstrap.displayName}.` : "Spotify is not connected yet."}</div>
        ${connected ? "" : `<a class="primary" href="/auth/login" style="text-align:center;text-decoration:none;">Connect Spotify</a>`}
        ${connected && !store.bootstrap.canReadPlaylists ? `<div class="banner">Reconnect Spotify to choose one of your playlists as the master list.</div><a class="primary" href="/auth/login" style="text-align:center;text-decoration:none;">Reconnect Spotify</a>` : ""}
      ` : `
        <div class="banner">Spotify keys are not in .env yet. You can still rehearse with demo songs.</div>
      `}
      <label>People voting
        <input id="participant-count" type="number" min="1" max="20" value="4" />
      </label>
      <label>Finished playlist length
        <input id="target-length" type="number" min="1" max="50" value="8" />
      </label>
      <label>Vetos allowed
        <input id="vetoes-per-block" type="number" min="1" max="20" value="1" />
      </label>
      <label>Per this many songs
        <input id="songs-per-block" type="number" min="1" max="50" value="5" />
      </label>
      <p class="muted">Each person can skip this many times in each group of songs. After that they can still Keep, and skips return when the next group starts.</p>
      <label>Master playlist
        <select id="master-playlist" ${connected && store.bootstrap.canReadPlaylists ? "" : "disabled"}>
          <option value="">Christmas search (default)</option>
        </select>
      </label>
      <label>Or paste a Spotify playlist link
        <input id="master-playlist-url" placeholder="https://open.spotify.com/playlist/..." ${connected && store.bootstrap.canReadPlaylists ? "" : "disabled"} />
      </label>
      <p class="muted">Whichever playlist you choose is shuffled before the first song.</p>
      <div class="row">
        <button class="primary" id="create-spotify" ${connected ? "" : "disabled"}>Start with Spotify</button>
        <button class="secondary" id="create-demo">Rehearse with demo songs</button>
        <button class="ghost" id="back-home">Joining from a phone?</button>
      </div>
    </section>
  `;
  document.querySelector("#back-home").onclick = renderJoin;
  document.querySelector("#create-demo").onclick = () => createParty("demo");
  document.querySelector("#create-spotify").onclick = () => createParty("spotify");
  if (connected && store.bootstrap.canReadPlaylists) loadMasterPlaylists();
}

async function loadMasterPlaylists() {
  const select = document.querySelector("#master-playlist");
  if (!select) return;
  try {
    const response = await fetch("/api/spotify/playlists", { credentials: "same-origin" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load playlists");
    for (const playlist of data.playlists || []) {
      const option = document.createElement("option");
      option.value = playlist.id;
      option.textContent = `${playlist.name} (${playlist.trackCount})`;
      select.appendChild(option);
    }
  } catch (error) {
    toast(error.message);
  }
}

async function createParty(mode) {
  const participantCount = Number(document.querySelector("#participant-count").value);
  const targetLength = Number(document.querySelector("#target-length").value);
  const vetoesPerBlock = Number(document.querySelector("#vetoes-per-block").value);
  const songsPerBlock = Number(document.querySelector("#songs-per-block").value);
  const pasted = document.querySelector("#master-playlist-url")?.value.trim() || "";
  const selected = document.querySelector("#master-playlist")?.value || "";
  const result = await emit("host:create", {
    participantCount,
    targetLength,
    vetoesPerBlock,
    songsPerBlock,
    mode,
    masterPlaylist: mode === "spotify" ? (pasted || selected) : "",
  });
  if (!result?.ok) {
    toast(result?.error || "Could not create the party");
    return;
  }
  store.role = "host";
  store.state = result.state;
  store.joinUrl = result.joinUrl;
  store.qrDataUrl = result.qrDataUrl;
  store.hostCode = result.code;
  localStorage.setItem("csv.hostCode", result.code);
  render();
  if (mode === "spotify") {
    try {
      await ensureSpotifyPlayer();
    } catch (error) {
      store.playbackError = error.message;
      toast(error.message);
    }
  }
}

async function joinParty() {
  const code = document.querySelector("#join-code").value.trim().toUpperCase();
  const name = document.querySelector("#join-name").value.trim();
  const result = await emit("participant:join", {
    code,
    name,
    participantId: store.participantId,
  });
  if (!result?.ok) {
    toast(result?.error || "Could not join");
    return;
  }
  store.role = "participant";
  store.state = result.state;
  store.participantId = result.participantId;
  store.participantName = result.name;
  store.roomCode = code;
  localStorage.setItem("csv.participantId", result.participantId);
  localStorage.setItem("csv.participantName", result.name);
  localStorage.setItem("csv.roomCode", code);
  render();
}

function renderHost() {
  const state = store.state;
  if (!state) return renderHostSetup();
  if (state.status === "lobby") return renderLobby(state);
  if (state.status === "finished") return renderFinished(state, true);
  return renderHostRound(state);
}

function renderLobby(state) {
  const ready = state.participants.length >= state.participantCount;
  app.innerHTML = `
    <section class="host-layout">
      <article class="panel stack">
        <p class="kicker">Waiting room</p>
        <h1>Have everyone join</h1>
        <p class="lede">Scan the code or open <strong>${store.joinUrl}</strong> on each phone.</p>
        ${store.qrDataUrl ? `<img class="qr" src="${store.qrDataUrl}" alt="Join QR code" />` : ""}
        <div class="code">${state.code}</div>
        <div class="stats">
          <div class="stat"><span class="muted">Joined</span><strong>${state.participants.length}/${state.participantCount}</strong></div>
          <div class="stat"><span class="muted">Playlist goal</span><strong>${state.targetLength}</strong></div>
          <div class="stat"><span class="muted">Veto rule</span><strong>${vetoRuleLabel(state)}</strong></div>
          <div class="stat"><span class="muted">Mode</span><strong>${state.mode}</strong></div>
          <div class="stat"><span class="muted">Master playlist</span><strong>${state.sourcePlaylist?.name || (state.mode === "demo" ? "Demo songs" : "Christmas search")}</strong></div>
        </div>
        <button class="primary" id="start-party" ${ready ? "" : "disabled"}>Start playing songs</button>
      </article>
      <article class="panel stack">
        <h2>Voters</h2>
        <div class="people">
          ${state.participants.map((person) => `
            <div class="person">
              <div class="person-main">
                <span>${person.name}${person.connected ? "" : " · away"}</span>
                <button class="ghost" data-remove="${person.id}">Remove</button>
              </div>
              <p class="person-stats">${personStatsLine(person, state)}</p>
            </div>
          `).join("") || `<p class="muted">No one has joined yet.</p>`}
        </div>
      </article>
      ${rejectionBoard(state)}
    </section>
  `;
  document.querySelector("#start-party").onclick = async () => {
    try {
      await unlockHostAudio();
    } catch (error) {
      toast(error.message);
    }
    const result = await emit("host:start");
    if (!result?.ok) toast(result?.error || "Could not start");
  };
  document.querySelectorAll("[data-remove]").forEach((button) => {
    button.onclick = async () => {
      const result = await emit("host:remove", { participantId: button.dataset.remove });
      if (!result?.ok) toast(result?.error || "Could not remove voter");
    };
  });
}

function voteList(state) {
  return state.participants.map((person) => {
    const vote = state.lastResult?.votes?.find((entry) => entry.id === person.id)?.vote;
    const watching = person.spectator && !vote;
    const label = watching
      ? "Watching"
      : !person.connected ? "Away" : vote ? (vote === "yes" ? "Keep" : "Skip") : person.voted ? "Voted" : person.canSkip === false ? "Keep only" : "Listening";
    const kind = watching ? "wait" : !person.connected ? "wait" : vote === "yes" ? "ok" : vote === "no" ? "no" : person.voted ? "ok" : "wait";
    return `
      <div class="person">
        <div class="person-main">
          <span>${person.name}</span>
          <span class="badge ${kind}">${label}</span>
        </div>
        <p class="person-stats">${personStatsLine(person, state)}</p>
      </div>
    `;
  }).join("");
}

function renderHostRound(state) {
  const song = state.currentSong;
  const waiting = state.status === "playing";
  const result = state.lastResult;
  app.innerHTML = `
    <section class="host-layout">
      <article class="panel stack">
        <p class="kicker">${waiting ? "Now playing" : result?.unanimous ? "Unanimous keep" : "Someone skipped"}</p>
        <div class="now-playing">
          ${songArt(song)}
          <div>
            <div class="song-title">${song?.name || ""}</div>
            <p class="song-meta">${song?.artists || ""}</p>
            <p class="muted">${waiting ? `A Skip moves on immediately and uses one veto. ${vetoRuleLabel(state)}. When someone is out of skips, they can still Keep until the next group of songs. A unanimous Keep adds the song.` : result?.unanimous ? (result.autoKeep ? "Everyone is out of vetos, so this song was kept automatically." : "Added to the family playlist.") : `${result?.rejectedBy?.name || "Someone"} skipped in ${formatRejectTime(result?.rejectedBy?.timeMs)}. Moving on.`}</p>
            ${store.playbackError ? `<div class="banner">${store.playbackError}</div><a class="primary" href="/auth/login" style="text-align:center;text-decoration:none;">Reconnect Spotify</a>` : `<p class="muted">${store.playbackStatus || ""}</p>`}
          </div>
        </div>
        <div class="stats">
          <div class="stat"><span class="muted">Votes</span><strong>${state.votesIn}/${state.votesNeeded}</strong></div>
          <div class="stat"><span class="muted">Kept</span><strong>${state.accepted.length}/${state.targetLength}</strong></div>
          <div class="stat"><span class="muted">Still needed</span><strong>${state.remainingNeeded}</strong></div>
        </div>
        <div class="transport">
          <button class="secondary" id="rewind-song" ${waiting ? "" : "disabled"}>Rewind 15s</button>
          <button class="secondary" id="forward-song" ${waiting ? "" : "disabled"}>Fast forward 15s</button>
        </div>
        <div class="seek-row">
          <span class="muted" id="seek-now">${formatTime(store.playbackPositionMs)}</span>
          <input id="seek-bar" type="range" min="0" max="${Math.max(store.playbackDurationMs, 1)}" value="${store.playbackPositionMs}" ${waiting ? "" : "disabled"} />
          <span class="muted" id="seek-end">${formatTime(store.playbackDurationMs)}</span>
        </div>
        <button class="secondary" id="play-current" ${waiting ? "" : "disabled"}>Play this song</button>
        <button class="primary" id="next-song" ${waiting ? "disabled" : ""}>Play next song</button>
      </article>
      <article class="panel stack">
        <h2>Voters</h2>
        <div class="people">${voteList(state)}</div>
        <h2>Kept so far</h2>
        <div class="playlist">
          ${state.accepted.map((kept) => `<div class="song-row">${kept.name} · ${kept.artists}</div>`).join("") || `<p class="muted">No songs kept yet.</p>`}
        </div>
      </article>
      ${rejectionBoard(state)}
    </section>
  `;
  document.querySelector("#rewind-song").onclick = () => seekBy(-SEEK_STEP_MS);
  document.querySelector("#forward-song").onclick = () => seekBy(SEEK_STEP_MS);
  document.querySelector("#seek-bar").onchange = (event) => seekTo(Number(event.target.value));
  document.querySelector("#play-current").onclick = async () => {
    try {
      await unlockHostAudio();
      await playCurrentHostSong();
    } catch (error) {
      store.playbackError = error.message;
      toast(error.message);
      render();
    }
  };
  document.querySelector("#next-song").onclick = async () => {
    try {
      await unlockHostAudio();
    } catch (error) {
      toast(error.message);
    }
    const resultAck = await emit("host:next");
    if (!resultAck?.ok) toast(resultAck?.error || "Could not play the next song");
  };
}

function renderParticipant() {
  const state = store.state;
  if (!state) return renderHome();
  if (state.status === "lobby") {
    app.innerHTML = `
      <section class="panel stack">
        <p class="kicker">You’re in</p>
        <h1>Hi ${store.participantName}</h1>
        <p class="lede">Keep this page open. When the host starts a song, big Keep and Skip buttons will appear here.</p>
        <div class="stats">
          <div class="stat"><span class="muted">Party</span><strong>${state.code}</strong></div>
          <div class="stat"><span class="muted">Joined</span><strong>${state.participants.length}/${state.participantCount}</strong></div>
          <div class="stat"><span class="muted">Veto rule</span><strong>${vetoRuleLabel(state)}</strong></div>
        </div>
        ${rejectionBoard(state)}
      </section>
    `;
    return;
  }
  if (state.status === "finished") return renderFinished(state, false);
  const me = state.participants.find((person) => person.id === store.participantId);
  const song = state.currentSong;
  const voted = Boolean(me?.voted);
  const watching = Boolean(me?.spectator);
  const skipLocked = me?.canSkip === false;
  app.innerHTML = `
    <section class="stack">
      <section class="vote-card panel stack">
        <p class="kicker">${watching ? "Watching" : state.status === "playing" ? "Listen, then vote" : "Round over"}</p>
        ${songArt(song)}
        <div class="song-title">${song?.name || ""}</div>
        <p class="song-meta">${song?.artists || ""}</p>
        ${me ? `<p class="person-stats">${personStatsLine(me, state)}</p>` : ""}
        ${watching ? `
          <div class="banner">You have used all of your vetos. You can keep listening, but the remaining voters decide from here.</div>
        ` : state.status === "playing" ? `
          <p class="muted">${voted ? "Keep saved. Waiting for the other voters. A Skip ends the song immediately." : skipLocked ? `You can still Keep. Skips return in ${countLabel(me?.songsUntilVeto, "song")}.` : `Keep only if the remaining voters agree. One Skip uses a veto and moves on. ${vetoRuleLabel(state)}.`}</p>
          <div class="vote-actions">
            <button class="keep" id="vote-yes" ${voted ? "disabled" : ""}>Keep</button>
            <button class="skip" id="vote-no" ${voted || skipLocked ? "disabled" : ""}>Skip</button>
          </div>
        ` : `
          <div class="banner">${state.lastResult?.unanimous ? "Unanimous! This song is on the playlist." : `${state.lastResult?.rejectedBy?.name || "Someone"} skipped in ${formatRejectTime(state.lastResult?.rejectedBy?.timeMs)}.`}</div>
          <p class="muted">Playing the next song.</p>
        `}
        <p class="muted">${state.votesIn} of ${state.votesNeeded} votes in · ${state.accepted.length}/${state.targetLength} kept</p>
      </section>
      ${rejectionBoard(state)}
    </section>
  `;
  const yes = document.querySelector("#vote-yes");
  const no = document.querySelector("#vote-no");
  if (yes) yes.onclick = () => vote("yes");
  if (no) no.onclick = () => vote("no");
}

async function vote(choice) {
  let result = await emit("participant:vote", { vote: choice });
  if (!result?.ok && /Join the party first/i.test(result?.error || "")) {
    const rejoined = await resumeParticipant();
    if (rejoined) result = await emit("participant:vote", { vote: choice });
  }
  if (!result?.ok) toast(result?.error || "Could not save vote");
}

function renderFinished(state, isHost) {
  const playlist = store.congrats?.playlist || state.playlist;
  const songs = store.congrats?.songs || state.accepted;
  app.innerHTML = `
    <section class="done-card stack">
      <p class="kicker">Congratulations</p>
      <h1>The family playlist is ready.</h1>
      <p class="lede">${store.congrats?.message || "Congratulations! The family playlist is complete."}</p>
      ${playlist?.url ? `<p><a class="primary" href="${playlist.url}" target="_blank" rel="noreferrer" style="display:inline-block;text-decoration:none;">Open in Spotify</a></p>` : `<p class="muted">Demo rehearsal complete. Connect Spotify next time to save a real playlist.</p>`}
      <div class="playlist">
        ${songs.map((song, index) => `<div class="song-row">${index + 1}. ${song.name} · ${song.artists}</div>`).join("")}
      </div>
      ${rejectionBoard(state)}
      ${isHost ? `<button class="secondary" id="new-party">Host another party</button>` : ""}
    </section>
  `;
  const again = document.querySelector("#new-party");
  if (again) {
    again.onclick = () => {
      localStorage.removeItem("csv.hostCode");
      store.hostCode = "";
      store.state = null;
      store.congrats = null;
      renderHostSetup();
    };
  }
}

function render() {
  if (store.role === "host") return renderHost();
  if (store.role === "participant") return renderParticipant();
  renderHome();
}

let playerReadyWaiters = [];

function waitForPlayerReady() {
  if (store.deviceId) return Promise.resolve(store.deviceId);
  if (store.playbackError) return Promise.reject(new Error(store.playbackError));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(store.playbackError || "Spotify player did not become ready. Open the Spotify app on this laptop, then click Play this song."));
    }, 12000);
    playerReadyWaiters.push({
      resolve: (deviceId) => {
        clearTimeout(timer);
        resolve(deviceId);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
  });
}

function settlePlayerWaiters(deviceId, error) {
  const waiters = playerReadyWaiters.splice(0);
  for (const waiter of waiters) {
    if (error) waiter.reject(error);
    else waiter.resolve(deviceId);
  }
}

async function browserCanPlaySpotify() {
  if (!navigator.requestMediaKeySystemAccess) return false;
  try {
    await navigator.requestMediaKeySystemAccess("com.widevine.alpha", [{
      initDataTypes: ["cenc"],
      audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
    }]);
    return true;
  } catch {
    return false;
  }
}

async function getHostToken() {
  if (!window.isSecureContext && location.hostname !== "127.0.0.1" && location.hostname !== "localhost") {
    throw new Error("Open the host page at http://127.0.0.1:3847 so Spotify can play audio.");
  }
  const response = await fetch("/api/spotify/token", { credentials: "same-origin" });
  const data = await response.json();
  if (!response.ok || !data.accessToken) {
    throw new Error(data.error || "Connect Spotify on the host laptop first");
  }
  return data.accessToken;
}

async function unlockHostAudio() {
  if (store.state?.mode === "demo" || store.bootstrap && !store.state) return;
  await ensureSpotifyPlayer();
  if (spotifyPlayer?.activateElement) {
    await spotifyPlayer.activateElement();
  }
}

async function ensureSpotifyPlayer() {
  if (store.role !== "host") return;
  if (!spotifyPlayer) {
    await getHostToken();
    await loadSpotifySdk();
    spotifyPlayer = new Spotify.Player({
      name: "Family Christmas Vote",
      getOAuthToken: (cb) => {
        getHostToken()
          .then(cb)
          .catch((error) => {
            store.playbackError = error.message;
            toast(error.message);
            if (store.role === "host") render();
          });
      },
      volume: 0.9,
    });
    spotifyPlayer.addListener("ready", ({ device_id }) => {
      store.deviceId = device_id;
      store.playerReady = true;
      store.playbackError = "";
      socket.emit("host:device", { deviceId: device_id });
      spotifyPlayer.setVolume(0.9).catch(() => {});
      settlePlayerWaiters(device_id);
    });
    spotifyPlayer.addListener("not_ready", () => {
      store.playerReady = false;
      store.playbackStatus = "Spotify player went offline. Click Play this song.";
    });
    for (const eventName of ["initialization_error", "authentication_error", "account_error", "playback_error"]) {
      spotifyPlayer.addListener(eventName, ({ message }) => {
        const detail = message || `Spotify ${eventName.replace("_", " ")}`;
        store.playbackError = eventName === "initialization_error"
          ? "This browser cannot start Spotify playback. Allow protected content in Chrome, or open the Spotify app on this laptop."
          : detail;
        settlePlayerWaiters(null, new Error(store.playbackError));
        toast(store.playbackError);
        if (store.role === "host") render();
      });
    }
    spotifyPlayer.addListener("player_state_changed", (playback) => {
      if (!playback) return;
      store.playbackStatus = playback.paused ? "Paused" : "Playing on this laptop";
      store.playbackPositionMs = playback.position || 0;
      store.playbackDurationMs = playback.duration || currentSongDuration();
      store.playbackPaused = Boolean(playback.paused);
      updateSeekUi();
      const ended = playback.duration > 0 && playback.position >= playback.duration - 800;
      if (ended && store.state?.status === "playing") {
        spotifyPlayer.seek(0).then(() => spotifyPlayer.resume());
      }
    });
    const connected = await Promise.race([
      spotifyPlayer.connect(),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("Spotify player connection timed out")), 8000);
      }),
    ]);
    if (!connected) {
      throw new Error("Could not connect the Spotify player in this browser");
    }
  }
  await waitForPlayerReady();
}

async function listSpotifyDevices(token) {
  const response = await fetch("https://api.spotify.com/v1/me/player/devices", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Could not list Spotify devices");
  return data.devices || [];
}

async function currentPlaybackDevice(token) {
  const response = await fetch("https://api.spotify.com/v1/me/player", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) return null;
  return data;
}

async function reclaimHostPlayback(token, song, positionMs = 0) {
  if (!store.deviceId) return false;
  await fetch("https://api.spotify.com/v1/me/player", {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ device_ids: [store.deviceId], play: true }),
  });
  await fetch(`https://api.spotify.com/v1/me/player/volume?volume_percent=90&device_id=${encodeURIComponent(store.deviceId)}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (song?.uri) {
    await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(store.deviceId)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ uris: [song.uri], position_ms: Math.max(0, Math.round(positionMs)) }),
    });
  }
  if (spotifyPlayer?.setVolume) await spotifyPlayer.setVolume(0.9);
  store.playbackStatus = "Playing on this laptop";
  return true;
}

async function playOnSpotifyDevice(song, token) {
  const devices = await listSpotifyDevices(token);
  const device = devices.find((entry) => entry.id === store.deviceId)
    || devices.find((entry) => entry.name === "Family Christmas Vote")
    || devices.find((entry) => entry.type === "Computer" && entry.name !== "Web Player (Chrome)");
  if (!device) return false;
  const response = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(device.id)}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ uris: [song.uri], position_ms: 0 }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `Spotify could not play on ${device.name}`);
  }
  store.playbackStatus = `Playing on ${device.name}`;
  store.playbackError = "";
  return true;
}

async function playCurrentHostSong(song = store.state?.currentSong, accessToken = null) {
  if (!song) return;
  if (store.state?.mode === "demo") {
    startDemoAudio(song);
    store.playbackStatus = "Playing demo audio";
    store.playbackPositionMs = 0;
    store.playbackDurationMs = song.durationMs || 30000;
    startPlaybackTicker();
    updateSeekUi();
    return;
  }
  store.playbackStatus = "Starting Spotify playback…";
  store.playbackError = "";
  if (store.role === "host") render();
  const token = accessToken || await getHostToken();
  try {
    if (!(await browserCanPlaySpotify())) {
      throw new Error("This browser cannot start Spotify playback. Allow protected content in Chrome, or open the Spotify app on this laptop.");
    }
    await unlockHostAudio();
    const transfer = await fetch("https://api.spotify.com/v1/me/player", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ device_ids: [store.deviceId], play: false }),
    });
    if (!transfer.ok && transfer.status !== 404) {
      const detail = await transfer.text();
      throw new Error(detail || "Could not move Spotify playback to this laptop");
    }
    const response = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(store.deviceId)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ uris: [song.uri], position_ms: 0 }),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(detail || `Spotify could not play this song (${response.status})`);
    }
    store.playbackStatus = "Playing on this laptop";
    store.playbackError = "";
    store.playbackPositionMs = 0;
    store.playbackDurationMs = song.durationMs || 0;
    startPlaybackTicker();
    const playback = await currentPlaybackDevice(token);
    if (playback?.device?.id && playback.device.id !== store.deviceId) {
      await reclaimHostPlayback(token, song, 0);
    }
  } catch (error) {
    const played = await playOnSpotifyDevice(song, token);
    if (!played) {
      throw new Error(`${error.message} Open the Spotify app on this laptop, then click Play this song.`);
    }
  }
  if (store.role === "host") render();
}

function loadSpotifySdk() {
  if (window.Spotify) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Spotify player script did not load")), 8000);
    window.onSpotifyWebPlaybackSDKReady = () => {
      clearTimeout(timer);
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://sdk.scdn.co/spotify-player.js";
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Spotify player script did not load"));
    };
    document.body.appendChild(script);
  });
}

function startDemoAudio(song = store.state?.currentSong) {
  stopDemoAudio();
  const context = new AudioContext();
  const gain = context.createGain();
  gain.gain.value = 0.04;
  gain.connect(context.destination);
  const notes = [392, 440, 494, 523, 494, 440];
  let step = 0;
  const timer = setInterval(() => {
    const osc = context.createOscillator();
    const noteGain = context.createGain();
    osc.frequency.value = notes[step % notes.length];
    noteGain.gain.value = 0.0001;
    osc.connect(noteGain);
    noteGain.connect(gain);
    const now = context.currentTime;
    noteGain.gain.exponentialRampToValueAtTime(0.8, now + 0.03);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    osc.start(now);
    osc.stop(now + 0.4);
    step += 1;
  }, 420);
  demoAudio = {
    context,
    timer,
    startedAt: Date.now(),
    offsetMs: 0,
    durationMs: song?.durationMs || 30000,
    paused: false,
  };
}

function stopDemoAudio() {
  if (!demoAudio) return;
  clearInterval(demoAudio.timer);
  demoAudio.context.close();
  demoAudio = null;
}

socket.on("state", (state) => {
  store.state = state;
  if (store.role) render();
});

socket.on("congratulations", (payload) => {
  store.congrats = payload;
  stopDemoAudio();
  if (spotifyPlayer) spotifyPlayer.pause();
  render();
  if (navigator.vibrate) navigator.vibrate([80, 40, 80]);
});

socket.on("play", async (payload) => {
  if (store.role !== "host") return;
  try {
    await playCurrentHostSong(payload.song, payload.accessToken);
  } catch (error) {
    store.playbackError = error.message;
    toast(error.message);
    render();
  }
});

socket.on("seek", async (payload) => {
  if (store.role !== "host") return;
  if (Number.isFinite(payload?.positionMs)) await applyLocalSeek(payload.positionMs);
});

socket.on("pause", () => {
  stopDemoAudio();
  if (spotifyPlayer) spotifyPlayer.pause();
});

async function resumeHost() {
  if (!store.hostCode) return false;
  const resumed = await emit("host:resume", { code: store.hostCode });
  if (!resumed?.ok) return false;
  store.role = "host";
  store.state = resumed.state;
  store.joinUrl = resumed.joinUrl;
  store.qrDataUrl = resumed.qrDataUrl;
  if (store.state.status === "playing") startPlaybackTicker();
  if (store.state.mode === "spotify") {
    try {
      await ensureSpotifyPlayer();
      if (store.state.status === "playing") await playCurrentHostSong();
    } catch (error) {
      store.playbackError = error.message;
    }
  } else if (store.state.status === "playing") {
    startDemoAudio(store.state.currentSong);
    store.playbackStatus = "Playing demo audio";
    store.playbackPositionMs = 0;
    store.playbackDurationMs = store.state.currentSong?.durationMs || 30000;
    startPlaybackTicker();
  }
  return true;
}

async function resumeParticipant({ code, name, participantId } = {}) {
  const joinCode = String(code || store.roomCode || "").trim().toUpperCase();
  const joinName = String(name || store.participantName || "").trim();
  const joinId = participantId || store.participantId;
  if (!joinCode || (!joinName && !joinId)) return false;
  const rejoined = await emit("participant:join", {
    code: joinCode,
    name: joinName || "Voter",
    participantId: joinId,
  });
  if (!rejoined?.ok) return false;
  store.role = "participant";
  store.state = rejoined.state;
  store.participantId = rejoined.participantId;
  store.participantName = rejoined.name;
  store.roomCode = joinCode;
  localStorage.setItem("csv.participantId", rejoined.participantId);
  localStorage.setItem("csv.participantName", rejoined.name);
  localStorage.setItem("csv.roomCode", joinCode);
  return true;
}

socket.on("connect", async () => {
  if (!store.bootstrap || !store.role) return;
  if (store.role === "host") await resumeHost();
  else if (store.role === "participant") await resumeParticipant();
  render();
});

async function boot() {
  store.bootstrap = await fetch("/api/bootstrap", { credentials: "same-origin" }).then((response) => response.json());
  const params = new URLSearchParams(location.search);
  if (params.get("join")) {
    const joinCode = String(params.get("join") || "").trim().toUpperCase();
    if (store.participantName && (!store.roomCode || store.roomCode === joinCode)) {
      if (await resumeParticipant({ code: joinCode })) {
        render();
        return;
      }
    }
    renderJoin();
    return;
  }
  if (params.get("hosted") === "1" || store.hostCode) {
    if (await resumeHost()) {
      render();
      return;
    }
    renderHostSetup();
    return;
  }
  if (store.roomCode && store.participantName && !store.hostCode) {
    if (await resumeParticipant()) {
      render();
      return;
    }
    renderJoin();
    return;
  }
  renderHome();
}

boot();
