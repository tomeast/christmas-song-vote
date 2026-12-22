# Family Christmas Vote

A standalone family web app for building a Christmas playlist together. The host laptop plays each Spotify song, everyone votes from their phone, and a song is kept only when the vote is unanimous.

Each family self-hosts this on a laptop. Phones join over the same Wi-Fi. There is no shared public server.

## Screenshots

Host setup, including voter count, playlist length, and the veto rate:

![Host setup screen](docs/screenshots/host-setup.png)

Waiting room with the join QR code and voter list:

![Waiting room with QR code](docs/screenshots/host-lobby.png)

Host laptop while a song is playing. Names show keeps, skips, and vetos left. The skip-speed leaderboard sits along the bottom:

![Host now playing with leaderboard](docs/screenshots/host-round.png)

Phone vote screen with Keep and Skip:

![Phone Keep and Skip screen](docs/screenshots/phone-vote.png)

Congratulations screen after the playlist reaches the chosen length:

![Congratulations screen](docs/screenshots/congratulations.png)

## What you need

- A laptop on the same Wi-Fi as the phones
- Node.js 18 or newer
- For real playback: a Spotify Premium account and a Spotify developer app
- Chrome on the host laptop, with protected content allowed so Spotify can play audio

## Setup

```bash
git clone https://github.com/YOUR_GITHUB_USERNAME/christmas-song-vote.git
cd christmas-song-vote
npm install
cp .env.example .env
```

Create an app at the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and set:

- Redirect URI: `http://127.0.0.1:3847/auth/callback`
- Copy your own Client ID and Client Secret into `.env`

Do not commit `.env`. Each host uses their own Spotify app credentials.

If the Spotify app is still in development mode, add the host Spotify account under User Management. Development-mode apps can only log in accounts that have been allowlisted.

## Run

```bash
npm start
```

1. On the host laptop, open [http://127.0.0.1:3847](http://127.0.0.1:3847). Spotify login requires `127.0.0.1`, not `localhost`.
2. Connect Spotify, enter the number of voters, the finished playlist length, and how many vetos each person gets per group of songs. Optionally choose a master playlist, or paste a Spotify playlist link. Songs from that playlist are shuffled before voting starts. If you leave it blank, the app searches for Christmas songs and shuffles those too.
3. Phones join by scanning the QR code or opening the LAN address printed in the terminal. If a phone drops off, reopen the same join link or rejoin with the same name.
4. The host starts the first song. Playback stays on the host laptop. If Spotify jumps to a phone, the host page pulls it back. A Keep waits for every voter. Once the vote is unanimous, or as soon as anyone votes Skip, the next song starts automatically. Each Skip uses one veto. Each person gets the chosen number of vetos for each group of songs. When those are used, they can still Keep, and skips return when the next group starts. The host can rewind or fast-forward 15 seconds while a song is playing.
5. Unanimous Keep adds the song to a new private Spotify playlist. Any Skip leaves it off. Each name shows keeps, skips, vetos left, and fastest skip time. A time-to-rejection leaderboard sits along the bottom.
6. When the playlist reaches the chosen length, every phone and the host screen receive a congratulations message.

Use **Rehearse with demo songs** to try the voting flow without Spotify.

## Local files

These stay on the host computer and are gitignored:

- `.env` — Spotify client ID and secret
- `.spotify-sessions.json` — Spotify login tokens
- `.rooms.json` — in-progress party state

## Tests

```bash
npm test
```
